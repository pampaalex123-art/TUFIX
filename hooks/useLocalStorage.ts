import { useState, useEffect, useCallback, useRef } from 'react';
import { sanitizeSessionCache } from '../utils/privacy';

// A helper function to safely parse JSON
const safelyParseJSON = <T,>(json: string | null): T | null => {
  if (!json) return null;
  try {
    return JSON.parse(json) as T;
  } catch (error) {
    console.error('Failed to parse JSON from localStorage:', error);
    return null;
  }
};

export function useLocalStorage<T>(key: string, initialValue: T): [T, (value: T | ((val: T) => T)) => void] {
  const readValue = useCallback((): T => {
    if (typeof window === 'undefined') {
      return initialValue;
    }

    try {
      const item = window.localStorage.getItem(key);
      const parsed = item ? (safelyParseJSON(item) as T) : initialValue;
      if (key === 'currentUser_v5' && parsed && typeof parsed === 'object') {
        return sanitizeSessionCache(parsed) as T;
      }
      return parsed;
    } catch (error) {
      console.warn(`Error reading localStorage key “${key}”:`, error);
      return initialValue;
    }
  }, [initialValue, key]);

  const [storedValue, setStoredValue] = useState<T>(readValue);
  const storedValueRef = useRef(storedValue);
  storedValueRef.current = storedValue;

  const setValue = (value: T | ((val: T) => T)) => {
    if (typeof window === 'undefined') {
      console.warn(
        `Tried setting localStorage key “${key}” even though environment is not a client`,
      );
    }

    try {
      const valueToStore = value instanceof Function ? value(storedValueRef.current) : value;
      const persisted = key === 'currentUser_v5' && valueToStore && typeof valueToStore === 'object'
        ? sanitizeSessionCache(valueToStore)
        : valueToStore;
      storedValueRef.current = valueToStore;
      setStoredValue(valueToStore);
      window.localStorage.setItem(key, JSON.stringify(persisted));
    } catch (error) {
      console.warn(`Error setting localStorage key “${key}”:`, error);
    }
  };
  
  useEffect(() => {
    const handleStorageChange = (event: StorageEvent) => {
      if (event.key === key) {
        setStoredValue(readValue());
      }
    };

    window.addEventListener('storage', handleStorageChange);

    return () => {
      window.removeEventListener('storage', handleStorageChange);
    };
  }, [key, readValue]);


  return [storedValue, setValue];
}
