import { useEffect, useRef } from "react";

import { listHref } from "./list-query";

import type { NextRouter } from "next/router";

export const useListQuery = ({
  router,
  incoming,
  desired,
  onNavigate,
}: {
  router: NextRouter;
  incoming: URLSearchParams;
  desired: URLSearchParams | undefined;
  onNavigate: (query: URLSearchParams) => void;
}) => {
  const current = incoming.toString();
  const lastSeen = useRef(current);
  const pending = useRef(new Set<string>());

  useEffect(() => {
    if (!router.isReady || !desired) {
      return;
    }
    // Back/Forward and pasted links replace local state. A shallow update we
    // initiated must not reset the open filter editor or an in-flight change.
    if (lastSeen.current !== current) {
      lastSeen.current = current;
      if (!pending.current.delete(current)) {
        pending.current.clear();
        onNavigate(incoming);
        return;
      }
    }
    const next = desired.toString();
    if (current === next || pending.current.has(next)) {
      return;
    }
    pending.current.add(next);
    void router
      .replace(listHref(router.asPath, desired), undefined, {
        shallow: true,
        scroll: false,
      })
      .then((completed) => {
        if (!completed) {
          pending.current.delete(next);
        }
      });
  }, [router, incoming, current, desired, onNavigate]);
};
