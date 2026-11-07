import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { api } from './client';
import { getDb, getVersion, onPersistError, subscribe } from './db';
import { actorOf } from './server/util';
import { useFeedback } from '../components/feedback';

// Data hooks. They behave like React Query: a query shows `loading` only until it has data,
// refetches in the background when the realtime channel reports a change, and keeps showing the
// last good data if a refetch fails.

const useVersion = () => useSyncExternalStore(subscribe, getVersion);

// The session is known synchronously (a cookie in real life), so route guards never flash.
export function useSession() {
  const version = useVersion();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => actorOf(getDb()), [version]);
}

export function useQuery(name, args, { enabled = true } = {}) {
  const version = useVersion();
  const key = JSON.stringify([name, args]);
  const [state, setState] = useState({ key, data: undefined, error: null, loading: enabled });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    if (!enabled) return undefined;
    let cancelled = false;
    api[name](args).then((result) => {
      if (cancelled) return;
      setState((prev) => ({
        key,
        loading: false,
        data: result.ok ? result : prev.key === key ? prev.data : undefined,
        error: result.ok ? null : result,
      }));
    });
    return () => {
      cancelled = true;
    };
    // `args` is captured through `key`; refetch whenever the data changes underneath us.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, key, version, enabled, nonce]);

  const current = state.key === key;
  return {
    data: current ? state.data : undefined,
    error: current ? state.error : null,
    loading: enabled && (!current || (state.loading && state.data === undefined)),
    refetch: () => setNonce((n) => n + 1),
  };
}

// Runs a write. Shows a toast for failures unless the caller handles them (`silent`).
export function useMutation(name, { silent = false } = {}) {
  const { toast } = useFeedback();
  const [pending, setPending] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const mutate = useCallback(async (args) => {
    setPending(true);
    const result = await api[name](args);
    if (mounted.current) setPending(false);
    if (!result.ok && !silent) toast.error(result.error);
    return result;
  }, [name, silent, toast]);

  return [mutate, { pending }];
}

// Tells the user when the browser could not save (usually: too many large photos).
export function usePersistErrors() {
  const { toast } = useFeedback();
  useEffect(
    () => onPersistError(() => toast.error('Your browser is out of storage space. Remove large photos to keep saving changes.')),
    [toast],
  );
}
