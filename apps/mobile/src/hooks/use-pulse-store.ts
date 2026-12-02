import { useCallback, useRef, useSyncExternalStore } from 'react';
import { useDataSource } from '@/services/data-provider';
import type { PulseSnapshot } from '@/services/data-source';

/**
 * Subscribes to a slice of the data source. The selector result is cached per
 * snapshot, and `isEqual` lets callers skip re-renders when their slice did
 * not change (e.g. a detail screen ignoring other monitors' ticks).
 */
export function usePulseStore<T>(
  selector: (snapshot: PulseSnapshot) => T,
  isEqual: (a: T, b: T) => boolean = Object.is,
): T {
  const source = useDataSource();
  // Keyed on snapshot *and* selector: a selector closing over new arguments (another
  // monitor id) must not be served the previous selector's value for the same snapshot.
  const cache = useRef<{ snapshot: PulseSnapshot; selector: (s: PulseSnapshot) => T; value: T } | null>(null);

  const getSelection = useCallback((): T => {
    const snapshot = source.getSnapshot();
    const cached = cache.current;
    if (cached !== null && cached.snapshot === snapshot && cached.selector === selector) return cached.value;
    const next = selector(snapshot);
    if (cached !== null && isEqual(cached.value, next)) {
      cache.current = { snapshot, selector, value: cached.value };
      return cached.value;
    }
    cache.current = { snapshot, selector, value: next };
    return next;
  }, [source, selector, isEqual]);

  return useSyncExternalStore(source.subscribe, getSelection, getSelection);
}

export function shallowArrayEqual<T>(a: readonly T[], b: readonly T[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
