/**
 * Counts the components React ran in each commit, by the message they draw,
 * for tests that check what a change renders. It reads each commit's fibers
 * through the hook React DevTools installs, and walks them as DevTools does:
 * a component ran if it mounted or did work, and a subtree React reused
 * whole is skipped. Install it before `react-dom` loads, from `vi.hoisted`.
 *
 * A message's components are those under the fiber keyed by its id, as
 * assistant-ui keys each message of `ThreadPrimitive.Messages`. A component
 * outside every message counts under no id.
 *
 * It counts work React kept: a component that runs and then bails out is not
 * counted, as in React DevTools.
 */

/** The fields of React's fiber this walk reads. */
type Fiber = {
  readonly key: string | null;
  readonly type: unknown;
  readonly flags: number;
  readonly alternate: Fiber | null;
  readonly child: Fiber | null;
  readonly sibling: Fiber | null;
};

/** React's flag for a component that ran in the commit's render. */
const performedWork = 1;

const nameOf = (type: unknown) =>
  typeof type === "function"
    ? ((type as { displayName?: string }).displayName ?? type.name)
    : undefined;

const keyOf = (component: string, messageId: string | undefined) =>
  `${component}@${messageId ?? ""}`;

export type RenderCounter = ReturnType<typeof installRenderCounter>;

export const installRenderCounter = () => {
  const counts = new Map<string, number>();
  let components = new Set<string>();
  let messageIds = new Set<string>();

  const visit = (fiber: Fiber, outerMessageId: string | undefined) => {
    const messageId =
      fiber.key !== null && messageIds.has(fiber.key)
        ? fiber.key
        : outerMessageId;
    const name = nameOf(fiber.type);
    if (
      name !== undefined &&
      components.has(name) &&
      // eslint-disable-next-line no-bitwise -- React keeps a fiber's flags as bits
      (fiber.alternate === null || (fiber.flags & performedWork) !== 0)
    ) {
      const key = keyOf(name, messageId);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    // React reused this subtree from the last commit without visiting it.
    if (fiber.alternate !== null && fiber.child === fiber.alternate.child) {
      return;
    }
    for (let child = fiber.child; child !== null; child = child.sibling) {
      visit(child, messageId);
    }
  };

  Object.assign(globalThis, {
    __REACT_DEVTOOLS_GLOBAL_HOOK__: {
      supportsFiber: true,
      renderers: new Map(),
      inject: () => 1,
      checkDCE: () => {},
      onCommitFiberRoot: (_rendererId: number, root: { current: Fiber }) => {
        if (components.size > 0) visit(root.current, undefined);
      },
      onCommitFiberUnmount: () => {},
      onPostCommitFiberRoot: () => {},
    },
  });

  return {
    /** Counts these components from now on, by these messages. */
    watch: (names: Iterable<string>, ids: Iterable<string>) => {
      components = new Set(names);
      messageIds = new Set(ids);
      counts.clear();
    },
    reset: () => counts.clear(),
    /** Renders of `component` since the last reset, under `messageId` or none. */
    rendersOf: (component: string, messageId?: string) =>
      counts.get(keyOf(component, messageId)) ?? 0,
  };
};
