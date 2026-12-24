import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
  issuedCanonicalCallsFromHistory,
  type CanonicalPetrinautHostToolsInput,
  type CanonicalPetrinautReplay,
} from "../../../hosts/petrinaut/brunch-petrinaut-tools";

import type { CommittedConversation } from "../../../session/server-record";

type CanonicalHostTools = ReturnType<typeof createCanonicalPetrinautHostTools>;

/**
 * Brunch's canonical host tools for one page session, whose replay is the
 * session's first authoritative committed history: an absent conversation
 * replays nothing, and an observed one replays the calls it holds. Until
 * that history is read and verified the tools fail closed, as they do while
 * their replay is pending. `current` reads the tools in force when called.
 */
export const createSessionHostTools = ({
  handle,
  readTitle,
  committed,
}: Pick<CanonicalPetrinautHostToolsInput, "handle" | "readTitle"> & {
  readonly committed: CommittedConversation;
}) => {
  let tools: CanonicalHostTools = createCanonicalPetrinautHostTools({
    handle,
    readTitle,
    replayReadiness: { status: "pending" },
  });
  let disposed = false;
  let captured = false;

  const ready = (replay: CanonicalPetrinautReplay) => {
    if (disposed) return;
    tools.dispose();
    tools = createCanonicalPetrinautHostTools({
      handle,
      readTitle,
      replayReadiness: { status: "ready", replay },
    });
  };

  let unsubscribe = () => {};
  const capture = () => {
    if (captured || disposed) return;
    const snapshot = committed.getSnapshot();
    if (snapshot.phase === "absent") {
      captured = true;
      ready(EMPTY_CANONICAL_PETRINAUT_REPLAY);
    } else if (snapshot.messages !== undefined) {
      captured = true;
      void issuedCanonicalCallsFromHistory({
        snapshot: { messages: snapshot.messages },
      }).then(ready);
    }
    if (captured) unsubscribe();
  };
  unsubscribe = committed.subscribe(capture);
  capture();

  return {
    current: (): CanonicalHostTools => tools,
    dispose: () => {
      disposed = true;
      unsubscribe();
      tools.dispose();
    },
  };
};
