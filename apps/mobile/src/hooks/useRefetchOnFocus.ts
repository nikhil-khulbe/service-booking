import { useFocusEffect } from 'expo-router';
import { useCallback, useRef } from 'react';

/** Reloads a list when its tab comes back into view (react-query only does this on the web by itself). */
export function useRefetchOnFocus(refetch: () => unknown) {
  const ref = useRef(refetch);
  ref.current = refetch;
  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false; // the screen just mounted and already fetched
        return;
      }
      void ref.current();
    }, []),
  );
}
