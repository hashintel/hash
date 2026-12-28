import { Children } from "react";

import type { ReactElement, ReactNode } from "react";

/**
 * Server-rendered MDX can pass a deferred element. React resolves it during
 * traversal, while `Children.only` checks the value it receives directly.
 */
export const getDemoChild = (children: ReactNode) => {
  const resolved = Children.toArray(children);
  return Children.only(
    resolved.length === 1 ? resolved[0] : null,
  ) as ReactElement<Record<string, unknown>>;
};
