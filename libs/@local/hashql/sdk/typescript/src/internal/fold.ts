/**
 * Folds a tree from its leaves up through an explicit stack, so a fold handles any nesting depth that fits in memory.
 *
 * @internal
 */

interface Frame<N, A> {
  readonly node: N;
  readonly children: Iterator<N>;
  readonly results: A[];
}

/** The operations of a {@link fold} over nodes `N` with results `A`. */
export interface Operations<N, A> {
  /** The nodes to fold before `node`, in the order `combine` receives their results. */
  readonly children: (node: N) => readonly N[];

  readonly combine: (node: N, results: readonly A[]) => A;

  /**
   * The result of a child that is also one of its own ancestors.
   *
   * A value built by host code can contain itself, and folding it would never return. With `cyclic`, the fold does not enter such a child. A node that two parents share is not its own ancestor and folds once for each parent.
   */
  readonly cyclic?: (node: N) => A;
}

/**
 * Combines each node with the results of its children, in the order `children` returns them, and returns the root's result.
 *
 * A node waiting for the results of its children waits on an array instead of the call stack, so memory rather than the stack limits how deep the tree can nest.
 */
// oxlint-disable-next-line effecttsgo/missing-pipeable-signature -- folds one tree with its operations
export const fold = <N, A>(
  root: N,
  { children, combine, cyclic }: Operations<N, A>,
): A => {
  // The nodes of `pending` and `frame`, kept only for `cyclic`, so that finding an ancestor does not scan the stack.
  const path = new Set<N>();

  const enter = (node: N): Frame<N, A> => {
    if (cyclic !== undefined) {
      path.add(node);
    }

    return {
      node,
      children: children(node)[Symbol.iterator](),
      results: [],
    };
  };

  const pending: Frame<N, A>[] = [];
  let frame = enter(root);

  for (;;) {
    const child = frame.children.next();

    if (child.done === true) {
      const result = combine(frame.node, frame.results);
      path.delete(frame.node);
      const parent = pending.pop();

      if (parent === undefined) {
        return result;
      }

      parent.results.push(result);
      frame = parent;
    } else if (cyclic !== undefined && path.has(child.value)) {
      frame.results.push(cyclic(child.value));
    } else {
      pending.push(frame);
      frame = enter(child.value);
    }
  }
};
