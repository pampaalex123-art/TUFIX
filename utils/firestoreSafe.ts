import { or, query, where, type QueryConstraint, type WhereFilterOp } from 'firebase/firestore';

/**
 * Firestore throws synchronously from where()/doc() when a value is undefined:
 * "Function where() called with invalid data. Unsupported field value: undefined".
 * That exception is what the root ErrorBoundary shows right after open/login.
 * These helpers refuse to build a query until every value is usable.
 */

export type EqualityQueryType = 'and' | 'or' | 'single';

export type PlannedEqualityQuery =
  | { action: 'none' }
  | { action: 'skip' }
  | {
      action: 'apply';
      mode: 'and' | 'or' | 'single';
      clauses: { field: string; value: unknown }[];
    };

export interface SessionCollectionFilter {
  field?: string | string[];
  value?: unknown;
  queryType: EqualityQueryType;
}

function containsUndefined(value: unknown): boolean {
  if (value === undefined) return true;
  if (Array.isArray(value)) return value.some(containsUndefined);
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.values(value as Record<string, unknown>).some(containsUndefined);
  }
  return false;
}

/** `in` / `not-in` / `array-contains-any` reject empty arrays and any undefined element. */
export function isUsableWhereValue(op: string, value: unknown): boolean {
  if (containsUndefined(value)) return false;
  if (op === 'in' || op === 'not-in' || op === 'array-contains-any') {
    return Array.isArray(value) && value.length > 0;
  }
  return true;
}

export function documentIdOrNull(id: unknown): string | null {
  if (typeof id !== 'string') return null;
  const trimmed = id.trim();
  if (!trimmed || trimmed.includes('/')) return null;
  return trimmed;
}

/** Prefer the Firestore document id, then a string id already stored on the record. */
export function withDocumentId<T extends Record<string, any>>(
  data: T | null | undefined,
  docId?: unknown,
): (T & { id: string }) | null {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return null;
  const id = documentIdOrNull(docId) ?? documentIdOrNull(data.id);
  if (!id) return null;
  return { ...data, id };
}

export function safeWhere(field: string, op: WhereFilterOp, value: unknown): QueryConstraint | null {
  if (typeof field !== 'string' || field.trim() === '') return null;
  if (!isUsableWhereValue(op, value)) return null;
  return where(field, op, value as never);
}

export function planEqualityQuery(
  filterField?: string | string[] | null,
  filterValue?: unknown,
  queryType: EqualityQueryType = 'single',
): PlannedEqualityQuery {
  if (filterField == null || filterField === '') return { action: 'none' };

  if (Array.isArray(filterField)) {
    if (filterField.length === 0) return { action: 'skip' };
    if (filterField.some((field) => typeof field !== 'string' || field.trim() === '')) {
      return { action: 'skip' };
    }
    if (filterValue === undefined) return { action: 'skip' };

    const values = Array.isArray(filterValue)
      ? filterValue
      : filterField.map(() => filterValue);

    if (values.length < filterField.length) return { action: 'skip' };

    const clauses = filterField.map((field, index) => ({ field, value: values[index] }));
    if (clauses.some((clause) => !isUsableWhereValue('==', clause.value))) {
      return { action: 'skip' };
    }

    return {
      action: 'apply',
      mode: queryType === 'or' ? 'or' : 'and',
      clauses,
    };
  }

  if (!isUsableWhereValue('==', filterValue)) return { action: 'skip' };
  return {
    action: 'apply',
    mode: 'single',
    clauses: [{ field: filterField, value: filterValue }],
  };
}

/** Returns the collection unchanged, a constrained query, or null when the filter is not ready. */
export function buildFilteredQuery(
  base: any,
  filterField?: string | string[] | null,
  filterValue?: unknown,
  queryType: EqualityQueryType = 'single',
): any | null {
  const plan = planEqualityQuery(filterField, filterValue, queryType);
  if (plan.action === 'skip') return null;
  if (plan.action === 'none') return base;
  const constraints = materializeEqualityConstraints(plan);
  if (!constraints || constraints.length === 0) return null;
  return query(base, constraints[0], ...constraints.slice(1));
}

export function materializeEqualityConstraints(plan: PlannedEqualityQuery): any[] | null {
  if (plan.action === 'none') return [];
  if (plan.action === 'skip') return null;
  if (plan.clauses.some((clause) => !isUsableWhereValue('==', clause.value))) return null;

  const clauses = plan.clauses.map((clause) => where(clause.field, '==', clause.value as never));
  if (plan.mode === 'or') {
    if (clauses.length < 2) return clauses;
    return [or(clauses[0], clauses[1], ...clauses.slice(2))];
  }
  return clauses;
}

/** Same filters App.tsx subscribes to before the user, worker, and admin dashboards render. */
export function filtersForSession(
  userType: string | null | undefined,
  userId: unknown,
): {
  jobRequests: SessionCollectionFilter;
  notifications: SessionCollectionFilter;
  messages: SessionCollectionFilter;
  invoices: SessionCollectionFilter;
  transactions: SessionCollectionFilter;
  disputes: SessionCollectionFilter;
  disputeSettlements: SessionCollectionFilter;
} {
  if (userType === 'admin') {
    const open: SessionCollectionFilter = { queryType: 'single' };
    return {
      jobRequests: open,
      notifications: open,
      messages: open,
      invoices: open,
      transactions: open,
      disputes: open,
      disputeSettlements: open,
    };
  }

  const id = documentIdOrNull(userId) ?? undefined;
  const repeated = (count: number) => (id === undefined ? undefined : Array.from({ length: count }, () => id));

  return {
    // Clients are stored on `user.id`. Workers are stored on `workerId`.
    jobRequests: {
      field: userType === 'worker' ? 'workerId' : 'user.id',
      value: id,
      queryType: 'single',
    },
    notifications: { field: 'userId', value: id, queryType: 'single' },
    messages: {
      field: ['senderId', 'receiverId', 'callerId'],
      value: repeated(3),
      queryType: 'or',
    },
    invoices: {
      field: userType === 'worker' ? 'workerId' : 'userId',
      value: id,
      queryType: 'single',
    },
    transactions: {
      field: ['clientId', 'workerId'],
      value: repeated(2),
      queryType: 'or',
    },
    disputes: {
      field: ['clientId', 'workerId', 'raisedById'],
      value: repeated(3),
      queryType: 'or',
    },
    disputeSettlements: {
      field: userType === 'worker' ? 'workerId' : 'clientId',
      value: id,
      queryType: 'single',
    },
  };
}

export function incomingCallConstraints(userId: unknown): QueryConstraint[] | null {
  const id = documentIdOrNull(userId);
  if (!id) return null;
  return [
    where('receiverId', '==', id),
    where('status', '==', 'ringing'),
  ];
}

export function incomingCallQuery(base: any, userId: unknown): any | null {
  const id = documentIdOrNull(userId);
  if (!id) return null;
  return query(
    base,
    where('receiverId', '==', id),
    where('status', '==', 'ringing'),
  );
}

/**
 * Runs the same query builder the dashboard data effects use.
 * `collectionFor` is required when the caller wants Firestore to validate the
 * built query (query() is what throws on where(undefined)).
 */
export function runSessionDataEffects(
  userType: string | null | undefined,
  userId: unknown,
  collectionFor?: (collectionName: string) => any,
): Record<string, 'none' | 'skip' | 'apply'> {
  const filters = filtersForSession(userType, userId);
  const outcome: Record<string, 'none' | 'skip' | 'apply'> = {};
  const names: Record<string, string> = {
    notifications: 'notifications',
    messages: 'messages',
    invoices: 'invoices',
    transactions: 'transactions',
    disputes: 'disputes',
    disputeSettlements: 'disputeSettlements',
  };

  for (const [name, filter] of Object.entries(filters)) {
    const plan = planEqualityQuery(filter.field, filter.value, filter.queryType);
    if (!collectionFor) {
      outcome[name] = plan.action === 'apply' ? 'apply' : plan.action;
      continue;
    }
    const built = buildFilteredQuery(
      collectionFor(names[name] || name),
      filter.field,
      filter.value,
      filter.queryType,
    );
    if (built === null) outcome[name] = 'skip';
    else outcome[name] = plan.action === 'apply' ? 'apply' : 'none';
  }

  if (collectionFor) {
    outcome.incomingCall = incomingCallQuery(collectionFor('messages'), userId) ? 'apply' : 'skip';
  } else {
    outcome.incomingCall = incomingCallConstraints(userId) ? 'apply' : 'skip';
  }
  return outcome;
}
