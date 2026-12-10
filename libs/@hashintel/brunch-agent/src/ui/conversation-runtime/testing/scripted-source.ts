import type {
  ConversationActions,
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";

/** One view to publish, `after` milliseconds once the step before it shows. */
export type ScriptedStep = {
  readonly after: number;
  readonly view: ConversationView;
};

/** What a branch reads: the view on screen and the steps still to play. */
export type ScriptedMoment = {
  readonly view: ConversationView;
  readonly pending: readonly ScriptedStep[];
};

/**
 * Returns the steps that replace those still pending, or `undefined` to
 * leave the play as it is.
 */
type Branch<Payload extends unknown[]> = (
  ...args: [...Payload, moment: ScriptedMoment]
) => readonly ScriptedStep[] | undefined;

/** The actions a script answers; any other is only logged. */
export type ScriptedBranches = {
  readonly send?: Branch<Parameters<ConversationActions["send"]>>;
  readonly stop?: Branch<[]>;
  readonly respondToApproval?: Branch<
    Parameters<ConversationActions["respondToApproval"]>
  >;
};

export type ScriptedConversation = {
  readonly initial: ConversationView;
  readonly steps?: readonly ScriptedStep[];
  readonly on?: ScriptedBranches;
  /** Told of every action asked for, answered or not. */
  readonly log?: ConversationActions;
};

/** The same plain data: what a view holds is strings, numbers, arrays and objects. */
const sameValue = (left: unknown, right: unknown): boolean => {
  if (Object.is(left, right)) return true;
  if (
    typeof left !== "object" ||
    typeof right !== "object" ||
    left === null ||
    right === null ||
    Array.isArray(left) !== Array.isArray(right)
  ) {
    return false;
  }
  const leftEntries = Object.entries(left);
  const rightEntries = new Map(Object.entries(right));
  return (
    leftEntries.length === rightEntries.size &&
    leftEntries.every(
      ([key, value]) =>
        rightEntries.has(key) && sameValue(value, rightEntries.get(key)),
    )
  );
};

/**
 * `next`, keeping the earlier object for every message (by id) and call entry
 * (by `toolCallId`) that has not changed, so a script can be written as whole
 * views and the source still keeps the contract's identities.
 */
const keepUnchanged = (
  previous: ConversationView,
  next: ConversationView,
): ConversationView => {
  const earlier = new Map(
    previous.messages.map((message) => [message.id, message]),
  );
  const messages = next.messages.map((message) => {
    const kept = earlier.get(message.id);
    return kept !== undefined && sameValue(kept, message) ? kept : message;
  });
  const calls = Object.fromEntries(
    Object.entries(next.calls).map(([toolCallId, call]) => {
      const kept = previous.calls[toolCallId];
      return [
        toolCallId,
        kept !== undefined && sameValue(kept, call) ? kept : call,
      ];
    }),
  );
  return {
    ...next,
    messages:
      messages.length === previous.messages.length &&
      messages.every((message, index) => message === previous.messages[index])
        ? previous.messages
        : messages,
    calls: sameValue(previous.calls, calls) ? previous.calls : calls,
    notice: sameValue(previous.notice, next.notice)
      ? previous.notice
      : next.notice,
  };
};

/**
 * A source that plays a conversation: it shows `initial`, then each of
 * `steps` in turn, and answers the actions `on` names with steps that replace
 * whatever was still to play. A send while the view runs is refused, as the
 * source contract asks, and reaches no branch.
 *
 * It plays only while observed: the first subscriber starts the next step's
 * delay, and the last one leaving cancels it, so a remount resumes the same
 * play and nothing runs once its story is gone. Make one per mount (for
 * example in `useState`'s initializer), so each visit starts afresh.
 */
export const createScriptedSource = ({
  initial,
  steps = [],
  on = {},
  log,
}: ScriptedConversation): ConversationSource => {
  let view = initial;
  let pending = steps;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const listeners = new Set<() => void>();

  const publish = (next: ConversationView) => {
    const kept = keepUnchanged(view, next);
    if (sameValue(kept, view)) return;
    view = kept;
    for (const listener of listeners) {
      listener();
    }
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = undefined;
    const [next, ...rest] = pending;
    if (next === undefined || listeners.size === 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      pending = rest;
      publish(next.view);
      schedule();
    }, next.after);
  };

  /** Plays `replacement` in place of what was pending; its first step may show at once. */
  const replace = (replacement: readonly ScriptedStep[] | undefined) => {
    if (replacement === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    pending = replacement;
    while (pending[0] !== undefined && pending[0].after <= 0) {
      const [next, ...rest] = pending;
      pending = rest;
      publish(next.view);
    }
    schedule();
  };

  const moment = (): ScriptedMoment => ({ view, pending });

  return {
    subscribe: (listener) => {
      listeners.add(listener);
      if (listeners.size === 1) schedule();
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) {
          clearTimeout(timer);
          timer = undefined;
        }
      };
    },
    getView: () => view,
    actions: {
      send: (message) => {
        log?.send(message);
        if (view.isRunning) return;
        replace(on.send?.(message, moment()));
      },
      stop: () => {
        log?.stop();
        replace(on.stop?.(moment()));
      },
      respondToApproval: (response) => {
        log?.respondToApproval(response);
        replace(on.respondToApproval?.(response, moment()));
      },
      retrySend: (messageId) => log?.retrySend(messageId),
      dismissNotice: () => log?.dismissNotice(),
    },
  };
};

/**
 * Steps that write `text` a word at a time (`words` at a time if given), one
 * every `every` milliseconds, each the view `frame` draws for the text so
 * far, trailing space trimmed. `from` skips the words already shown, so the
 * first step adds the next ones.
 */
export const typeOut = (
  text: string,
  frame: (soFar: string) => ConversationView,
  {
    every = 120,
    words = 1,
    from = 0,
  }: { every?: number; words?: number; from?: number } = {},
): ScriptedStep[] => {
  const all = text.match(/\S+\s*/g) ?? [];
  const steps: ScriptedStep[] = [];
  for (let shown = from + words; shown < all.length + words; shown += words) {
    steps.push({
      after: every,
      view: frame(all.slice(0, shown).join("").trimEnd()),
    });
  }
  return steps;
};
