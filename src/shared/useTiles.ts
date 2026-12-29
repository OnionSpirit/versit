import { useRef, useLayoutEffect, useState } from "react";

// A mounted tile owns its temporary React state. Only closing removes it.
export function useTiles<K extends string>() {
  const [state, setState] = useState<{ mounted: K[]; active: K | null }>({
    mounted: [],
    active: null,
  });
  const trigger = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    // A refresh may have temporarily disabled the source before showModal.
    if (!state.active && trigger.current) {
      if (
        trigger.current.isConnected &&
        !document.querySelector("dialog[open]")
      )
        trigger.current.focus({ preventScroll: true });
      trigger.current = null;
    }
  }, [state.active]);
  return {
    active: state.active,
    mounted: state.mounted,
    open(key: K, source?: HTMLElement) {
      trigger.current = source ?? null;
      setState((old) => ({
        active: key,
        mounted: old.mounted.includes(key)
          ? old.mounted
          : [...old.mounted, key],
      }));
    },
    minimize() {
      setState((old) => ({ ...old, active: null }));
    },
    close(key: K) {
      setState((old) => ({
        active: old.active === key ? null : old.active,
        mounted: old.mounted.filter((item) => item !== key),
      }));
    },
  };
}
