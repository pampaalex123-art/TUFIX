import { useState, useEffect, useCallback } from 'react';
import { db, auth } from '../firebase';
import { collection, onSnapshot, doc, writeBatch } from 'firebase/firestore';
import { buildFilteredQuery, documentIdOrNull } from '../utils/firestoreSafe';
import { profileWritePlan, publicProfileToUser, publicProfileToWorker } from '../lib/security/publicProfile';

enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}
// ... (rest of the interface and handleFirestoreError)

interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  }
}

function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo: auth.currentUser?.providerData.map(provider => ({
        providerId: provider.providerId,
        displayName: provider.displayName,
        email: provider.email,
        photoUrl: provider.photoURL
      })) || []
    },
    operationType,
    path
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export interface FirestoreCollectionOptions {
  /** When false, do not subscribe and do not write. */
  enabled?: boolean;
  /** When false, the setter updates local state only. */
  persist?: boolean;
  /** When false, omitting an item does not delete its document. */
  allowDelete?: boolean;
  /** Map a publicProfiles document into the view model the dashboards already render. */
  project?: 'worker' | 'user';
}

export function useFirestoreCollection<T extends { id: string }>(
  collectionName: string, 
  initialValue: T[],
  filterField?: string | string[],
  filterValue?: any,
  queryType: 'and' | 'or' | 'single' = 'single',
  options?: FirestoreCollectionOptions,
): [T[], (value: T[] | ((val: T[]) => T[])) => void] {
  const [data, setData] = useState<T[]>(initialValue);
  const [isAuthReady, setIsAuthReady] = useState(false);
  const [user, setUser] = useState(auth.currentUser);

  useEffect(() => {
    const unsubscribeAuth = auth.onAuthStateChanged((u) => {
      setUser(u);
      setIsAuthReady(true);
    });
    return () => unsubscribeAuth();
  }, []);

  const filterFieldSerialized = JSON.stringify(filterField);
  const filterValueSerialized = JSON.stringify(filterValue);
  const enabled = options?.enabled !== false;
  const project = options?.project;

  useEffect(() => {
    // 1. Listener Protection: Ensure auth is valid before starting
    if (!enabled || !isAuthReady || !user) {
      setData(initialValue);
      return;
    }

    // A filter whose value is not ready (undefined id, empty `in` list, etc.)
    // returns null. Do not fall through to an unfiltered query, and never call where() with undefined.
    const q = buildFilteredQuery(collection(db, collectionName), filterField, filterValue, queryType);
    if (!q) {
      console.warn(`Skipping listener for ${collectionName}: filter value is not ready`);
      setData(initialValue);
      return;
    }

    console.log(`Starting listener for ${collectionName} (User: ${user.uid})`);

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map((snap) => {
        const raw = { ...(snap.data() as Record<string, unknown>), id: snap.id };
        if (project === 'worker') return publicProfileToWorker(raw) as unknown as T;
        if (project === 'user') return publicProfileToUser(raw) as unknown as T;
        return raw as T;
      });
      setData(items);
    }, (error) => {
      // 2. Graceful Detach: Log and handle permission errors
      console.error(`onSnapshot error for ${collectionName}:`, error.message);
      
      if (error.message.includes('permission') || error.message.includes('7')) {
        console.warn(`Permission denied for ${collectionName}. Detaching listener to prevent loop.`);
        // The listener is automatically detached by Firestore on permanent errors,
        // but we ensure we don't try to use stale data.
        setData([]); 
      }
      
      // We don't throw here to avoid crashing the component tree
      // handleFirestoreError(error, OperationType.LIST, collectionName);
    });

    return () => {
      console.log(`Unsubscribing from ${collectionName}`);
      unsubscribe();
    };
  }, [collectionName, isAuthReady, user, filterFieldSerialized, filterValueSerialized, queryType, enabled, project]);

  const persist = options?.persist !== false;
  const allowDelete = options?.allowDelete !== false;

  const setValue = useCallback((value: T[] | ((val: T[]) => T[])) => {
    if (!auth.currentUser && persist) {
      console.warn('Cannot write to Firestore: User not authenticated.');
      return;
    }

    setData(prevData => {
      const newData = typeof value === 'function' ? (value as any)(prevData) : value;
      if (!persist || !auth.currentUser) return newData;
      
      // Fire and forget the Firestore updates
      (async () => {
        try {
          const batch = writeBatch(db);
          const currentUser = auth.currentUser;
          const isAdmin = currentUser?.email === 'alejandro.finochietti@yahoo.com.ar';
          
          const newIds = new Set(
            newData
              .map((item: T) => documentIdOrNull(item.id))
              .filter((id): id is string => !!id),
          );
          prevData.forEach(item => {
            const itemId = documentIdOrNull(item.id);
            if (!itemId || newIds.has(itemId)) return;
            // Only delete if we are the owner or admin
            // We also allow deleting 'admin-1' which is a legacy ID
            const itemData = item as any;
            const isOwner = itemId === currentUser?.uid ||
                            itemId === 'admin-1' ||
                            itemData.userId === currentUser?.uid ||
                            itemData.workerId === currentUser?.uid ||
                            itemData.senderId === currentUser?.uid ||
                            itemData.receiverId === currentUser?.uid ||
                            itemData.user?.id === currentUser?.uid ||
                            itemData.raisedById === currentUser?.uid;
            if (allowDelete && (isAdmin || isOwner)) {
              batch.delete(doc(db, collectionName, itemId));
              if (collectionName === 'users' || collectionName === 'workers') {
                batch.delete(doc(db, 'publicProfiles', itemId));
              }
            }
          });

          newData.forEach((item: T) => {
            const itemId = documentIdOrNull(item.id);
            if (!itemId) return;
            const prevItem = prevData.find(p => p.id === itemId);
            if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
              // Only write if:
              // 1. It's a new item
              // 2. It's the current user's own item
              // 3. The current user is the admin
              const itemData = item as any;
              const isOwner = itemId === currentUser?.uid ||
                              itemId === 'admin-1' ||
                              itemData.userId === currentUser?.uid ||
                              itemData.workerId === currentUser?.uid ||
                              itemData.senderId === currentUser?.uid ||
                              itemData.receiverId === currentUser?.uid ||
                              itemData.user?.id === currentUser?.uid ||
                              itemData.raisedById === currentUser?.uid;

              if (!prevItem || isOwner || isAdmin) {
                if (collectionName === 'users' || collectionName === 'workers') {
                  const plan = profileWritePlan(collectionName, itemId, item as unknown as Record<string, unknown>);
                  // Merge so omitted secret fields are not rewritten and existing KYC bytes
                  // stay put until the migration copies them to Storage.
                  batch.set(doc(db, collectionName, itemId), plan.privateDoc, { merge: true });
                  batch.set(doc(db, 'publicProfiles', itemId), plan.publicDoc);
                } else {
                  batch.set(doc(db, collectionName, itemId), item);
                }
              }
            }
          });

          console.log(`Committing batch for ${collectionName}`);
          await batch.commit();
          console.log(`Batch committed for ${collectionName}`);
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, collectionName);
        }
      })();

      return newData;
    });
  }, [collectionName, persist, allowDelete]);

  return [data, setValue];
}
