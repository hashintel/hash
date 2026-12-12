import { instrument } from "@flue/runtime";

import { createTrailingNetBlock } from "./trailing-net-block.ts";

import type { createNetViewTracker } from "../shared/conversation/net-freshness.ts";
import type { Provider } from "@earendil-works/pi-ai";

/**
 * For tests: installs the provider wrapper's instrument over `tracker` and
 * wraps `provider`, as the server does. An agent mounted without it records no view
 * of the net, so every change it proposes is refused.
 */
export const installTrailingNetBlock = ({
  agentNames,
  tracker,
  provider,
}: {
  agentNames: ReadonlySet<string>;
  tracker: ReturnType<typeof createNetViewTracker>;
  provider: Provider;
}) => {
  const trailingNetBlock = createTrailingNetBlock({
    agentNames,
    blockFor: (conversation) => tracker.view(conversation)?.block,
    open: tracker.open,
    forget: tracker.forget,
  });
  const stop = instrument({
    key: Symbol.for("brunch.test.trailing-net-block"),
    observe: trailingNetBlock.observe,
    interceptor: trailingNetBlock.interceptor,
    dispose() {},
  });
  return { provider: trailingNetBlock.wrap(provider), stop };
};
