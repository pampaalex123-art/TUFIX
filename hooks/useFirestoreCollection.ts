import { useState, useEffect, useCallback } from 'react';
import { db, auth } from '../firebase';
import { collection, onSnapshot, doc, setDoc, deleteDoc, writeBatch, query, where, or } from 'firebase/firestore';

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

export function useFirestoreCollection<T extends { id: string }>(
  collectionName: string, 
  initialValue: T[],
  filterField?: string | string[],
  filterValue?: any,
  queryType: 'and' | 'or' | 'single' = 'single'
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

  useEffect(() => {
    // 1. Listener Protection: Ensure auth is valid before starting
    if (!isAuthReady || !user) {
      setData(initialValue);
      return;
    }

    console.log(`Starting listener for ${collectionName} (User: ${user.uid})`);
    
    let q: any = collection(db, collectionName);
    // If a filter is provided, use it to avoid permission errors on broad queries
    if (filterField && filterValue) {
      if (Array.isArray(filterField)) {
        if (queryType === 'or') {
          console.log(`Applying OR filter on ${collectionName}`);
          const wheres = filterField.map((field, idx) => {
            const val = Array.isArray(filterValue) ? filterValue[idx] : filterValue;
            return where(field, '==', val);
          });
          q = query(q, or(...wheres));
        } else {
          console.log(`Applying AND filter on ${collectionName}`);
          const wheres = filterField.map((field, idx) => {
            const val = Array.isArray(filterValue) ? filterValue[idx] : filterValue;
            return where(field, '==', val);
          });
          q = query(q, ...wheres);
        }
      } else {
        console.log(`Applying filter: ${filterField} == ${filterValue}`);
        q = query(q, where(filterField, '==', filterValue));
      }
    }

    const unsubscribe = onSnapshot(q, (snapshot) => {
      const items = snapshot.docs.map(doc => ({ ...doc.data() as T, id: doc.id }));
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
  }, [collectionName, isAuthReady, user, filterFieldSerialized, filterValueSerialized, queryType]);

  const setValue = useCallback((value: T[] | ((val: T[]) => T[])) => {
    if (!auth.currentUser) {
      console.warn('Cannot write to Firestore: User not authenticated.');
      return;
    }

    setData(prevData => {
      const newData = typeof value === 'function' ? (value as any)(prevData) : value;
      
      // Fire and forget the Firestore updates
      (async () => {
        try {
          const batch = writeBatch(db);
          const currentUser = auth.currentUser;
          const isAdmin = currentUser?.email === 'alejandro.finochietti@yahoo.com.ar';
          
          const newIds = new Set(newData.map((item: T) => item.id));
          prevData.forEach(item => {
            if (!newIds.has(item.id)) {
              // Only delete if we are the owner or admin
              // We also allow deleting 'admin-1' which is a legacy ID
              const itemData = item as any;
              const isOwner = item.id === currentUser?.uid || 
                              item.id === 'admin-1' ||
                              itemData.userId === currentUser?.uid ||
                              itemData.workerId === currentUser?.uid ||
                              itemData.senderId === currentUser?.uid ||
                              itemData.receiverId === currentUser?.uid ||
                              itemData.user?.id === currentUser?.uid ||
                              itemData.raisedById === currentUser?.uid;
              if (isAdmin || isOwner) {
                batch.delete(doc(db, collectionName, item.id));
              }
            }
          });

          newData.forEach((item: T) => {
            const prevItem = prevData.find(p => p.id === item.id);
            if (!prevItem || JSON.stringify(prevItem) !== JSON.stringify(item)) {
              // Only write if:
              // 1. It's a new item
              // 2. It's the current user's own item
              // 3. The current user is the admin
              const itemData = item as any;
              const isOwner = item.id === currentUser?.uid || 
                              item.id === 'admin-1' ||
                              itemData.userId === currentUser?.uid ||
                              itemData.workerId === currentUser?.uid ||
                              itemData.senderId === currentUser?.uid ||
                              itemData.receiverId === currentUser?.uid ||
                              itemData.user?.id === currentUser?.uid ||
                              itemData.raisedById === currentUser?.uid;
              
              if (!prevItem || isOwner || isAdmin) {
                batch.set(doc(db, collectionName, item.id), item);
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
  }, [collectionName]);

  return [data, setValue];
}
