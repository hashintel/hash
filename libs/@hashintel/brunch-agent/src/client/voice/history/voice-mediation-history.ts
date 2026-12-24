import { z } from "zod";

import type {
  VoiceBriefFields,
  VoiceLine,
} from "../../../contracts/voice/voice-mediation";
import type { PetrinautAiMessage } from "../../hosts/petrinaut/chat-message";
import type {
  CommittedMessage,
  RecordedSettlement,
} from "../../session/server-record";

const lineSchema = z.object({
  text: z.string().max(32_000),
  state: z.enum(["streaming", "done"]),
});
const turnSchema = z.object({
  id: z.string(),
  text: z.string().max(32_000),
  submissionId: z.string().optional(),
  canonicalId: z.string().optional(),
  responseIds: z.array(z.string()),
  fields: z.record(z.string(), z.string()).optional(),
  preparationFailed: z.boolean().optional(),
  reply: lineSchema.optional(),
  wrapUp: lineSchema.optional(),
});
type Turn = z.infer<typeof turnSchema>;

/** Browser-local presentation only. Never a source of admission, tools or speech replay. */
export class VoiceMediationHistory {
  readonly #key: string;
  readonly #storage?: Pick<Storage, "getItem" | "setItem">;
  readonly #turns = new Map<string, Turn>();
  readonly #pending = new Set<string>();
  /**
   * Unsent turn id → the entry it was spoken after, or undefined for the start
   * of the transcript. A turn whose entry has left the transcript is hidden.
   */
  readonly #unsent = new Map<string, string | undefined>();
  readonly #streamingInputs = new Set<string>();
  readonly #listeners = new Set<() => void>();
  #projection = (messages: PetrinautAiMessage[]) => this.project(messages);
  /**
   * What `project` made since the last change to the turns, so an unchanged
   * message keeps one reference across projections and the transcript's
   * per-message caches hold for it. Every change publishes, which empties
   * them. A voiced message is keyed by the message it was projected from,
   * a line Voice adds by its kind and id.
   */
  #voiced = new WeakMap<PetrinautAiMessage, PetrinautAiMessage>();
  // Correct only while every change to the turns that a projection reads goes
  // through `#publish`, which empties these caches.
  #lines = new Map<string, PetrinautAiMessage>();

  public constructor(
    conversationId: string,
    storage?: Pick<Storage, "getItem" | "setItem">,
  ) {
    this.#key = `petrinaut:voice-mediation:v1:${conversationId}`;
    this.#storage = storage;
    try {
      const saved = z
        .array(turnSchema)
        .max(100)
        .parse(JSON.parse(storage?.getItem(this.#key) ?? "[]"));
      for (const turn of saved) {
        if (!turn.submissionId) continue;
        if (turn.reply) turn.reply.state = "done";
        if (turn.wrapUp) turn.wrapUp.state = "done";
        this.#turns.set(turn.id, turn);
      }
    } catch {
      /* Corrupt or unavailable browser storage never blocks canonical history. */
    }
  }

  public subscribe = (listener: () => void): (() => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };
  public getSnapshot = (): typeof this.project => this.#projection;

  #publish(): void {
    this.#projection = (messages) => this.project(messages);
    this.#voiced = new WeakMap();
    this.#lines = new Map();
    try {
      this.#storage?.setItem(
        this.#key,
        JSON.stringify(
          [...this.#turns.values()]
            .filter((turn) => turn.submissionId)
            .slice(-100),
        ),
      );
    } catch {
      /* Quota or disabled storage leaves this session usable. */
    }
    for (const listener of this.#listeners) listener();
  }

  /** Live's approximate transcript stays local and never starts brief preparation. */
  public input(id: string, text: string): void {
    this.#turns.set(id, { id, text, responseIds: [] });
    this.#streamingInputs.add(id);
    this.#pending.add(id);
    this.#publish();
  }
  /**
   * Keeps words Brunch did not receive visible, so they can be sent from the
   * composer. They stay where they were spoken, after `after` (a turn or
   * message id), rather than trailing later turns.
   */
  public unsent(id: string, text: string, after: string | undefined): void {
    this.#turns.set(id, { id, text, responseIds: [] });
    this.#unsent.set(id, after);
    this.#publish();
  }
  /** Unsent words that a later input carries to Brunch are no longer shown on their own. */
  public withdrawUnsent(id: string): void {
    if (!this.#unsent.delete(id)) return;
    this.#turns.delete(id);
    this.#publish();
  }
  public begin(input: { id: string; text: string }): void {
    this.#turns.set(input.id, { ...input, responseIds: [], fields: {} });
    this.#pending.add(input.id);
    this.#publish();
  }
  public prepared(id: string, fields: VoiceBriefFields): void {
    const turn = this.#turns.get(id);
    if (turn) {
      turn.fields = fields;
      this.#publish();
    }
  }
  public preparationFailed(id: string): void {
    const turn = this.#turns.get(id);
    if (turn) {
      turn.fields = {};
      turn.preparationFailed = true;
      this.#publish();
    }
  }
  /** Admission creates the host message with this id, so no placeholder is needed. */
  public admitted(id: string, submissionId: string): void {
    const turn = this.#turns.get(id);
    this.#pending.delete(id);
    if (turn) {
      turn.submissionId = submissionId;
      this.#publish();
    }
  }
  public failed(id: string): void {
    this.#pending.delete(id);
    if (this.#streamingInputs.delete(id)) this.#turns.delete(id);
    this.#publish();
  }
  public settled(id: string, responseIds: string[]): void {
    const turn = this.#turns.get(id);
    if (turn) {
      turn.responseIds = responseIds;
      this.#publish();
    }
  }
  public caption = (
    id: string,
    kind: "reply" | "wrapUp",
    line: VoiceLine,
  ): void => {
    const turn = this.#turns.get(id);
    if (
      !turn ||
      (turn[kind]?.text === line.text && turn[kind].state === line.state)
    )
      return;
    turn[kind] = line;
    this.#publish();
  };

  public sync(
    snapshot:
      | {
          readonly messages: readonly CommittedMessage[];
          readonly settlements?: readonly RecordedSettlement[];
        }
      | undefined,
  ): void {
    if (!snapshot) return;
    let changed = false;
    for (const turn of this.#turns.values()) {
      if (!turn.submissionId) continue;
      const user = snapshot.messages.find(
        (message) =>
          message.role === "user" && message.submissionId === turn.submissionId,
      );
      if (user && turn.canonicalId !== user.id) {
        turn.canonicalId = user.id;
        changed = true;
      }
      const responseSubmissionId =
        (snapshot.settlements ?? []).find(
          (settlement) => settlement.submissionId === turn.submissionId,
        )?.answeredBySubmissionId ?? turn.submissionId;
      const responseIds = snapshot.messages
        .filter(
          (message) =>
            message.role === "assistant" &&
            message.submissionId === responseSubmissionId,
        )
        .map((message) => message.id);
      for (const id of responseIds) {
        if (!turn.responseIds.includes(id)) {
          turn.responseIds.push(id);
          changed = true;
        }
      }
    }
    if (changed) this.#publish();
  }

  #line(key: string, build: () => PetrinautAiMessage): PetrinautAiMessage {
    const cached = this.#lines.get(key);
    if (cached !== undefined) return cached;
    const line = build();
    this.#lines.set(key, line);
    return line;
  }

  /** A user message spoken in Voice, shown with the words spoken and its brief. */
  #voice(message: PetrinautAiMessage, turn: Turn): PetrinautAiMessage {
    const cached = this.#voiced.get(message);
    if (cached !== undefined) return cached;
    const voiced: PetrinautAiMessage = {
      ...message,
      metadata: { ...message.metadata, source: "voice" },
      parts: [
        {
          type: "text",
          text: turn.text,
          ...(this.#streamingInputs.has(turn.id)
            ? { state: "streaming" as const }
            : {}),
        },
        ...(turn.fields && (this.#pending.has(turn.id) || turn.submissionId)
          ? [
              {
                type: "data-brief" as const,
                data: {
                  fields: turn.fields,
                  state: turn.submissionId ? "done" : "streaming",
                  ...(turn.preparationFailed
                    ? { preparationFailed: true }
                    : {}),
                },
              },
            ]
          : []),
      ],
    };
    this.#voiced.set(message, voiced);
    return voiced;
  }

  public project = (messages: PetrinautAiMessage[]): PetrinautAiMessage[] => {
    const turns = [...this.#turns.values()];
    const inputIds = new Set(messages.map((message) => message.id));
    const pending: PetrinautAiMessage[] = turns
      .filter(
        (turn) =>
          this.#pending.has(turn.id) &&
          !inputIds.has(turn.id) &&
          !(turn.canonicalId && inputIds.has(turn.canonicalId)),
      )
      .map((turn) =>
        this.#line(`pending:${turn.id}`, () => ({
          id: turn.id,
          role: "user",
          parts: [{ type: "text", text: turn.text }],
        })),
      );
    const canonical = [...messages, ...pending];
    const result: PetrinautAiMessage[] = [];
    const spoken = (turn: Turn, kind: "reply" | "wrapUp"): PetrinautAiMessage =>
      this.#line(`${kind}:${turn.id}`, () => ({
        id: `voice-${kind === "reply" ? "reply" : "wrap-up"}:${turn.id}`,
        role: "assistant",
        metadata: { source: "voice" },
        parts: [
          {
            type:
              kind === "reply"
                ? "data-voiceAgentReply"
                : "data-voiceAgentWrapUp",
            data: turn[kind],
          },
        ],
      }));
    const pushUnsentAfter = (anchor: string | undefined) => {
      for (const [id, after] of this.#unsent) {
        const turn = this.#turns.get(id);
        if (!turn) continue;
        const anchored =
          anchor === undefined
            ? after === undefined
            : after !== undefined &&
              (after === anchor ||
                this.#turns.get(after)?.canonicalId === anchor);
        if (anchored)
          result.push(
            this.#line(`unsent:${turn.id}`, () => ({
              id: turn.id,
              role: "user",
              metadata: { source: "voice" },
              parts: [{ type: "text", text: turn.text }],
            })),
          );
      }
    };
    pushUnsentAfter(undefined);
    for (const message of canonical) {
      const turn =
        message.role === "user"
          ? turns.find(
              (candidate) =>
                candidate.id === message.id ||
                candidate.canonicalId === message.id,
            )
          : undefined;
      if (turn) {
        result.push(this.#voice(message, turn));
        if (turn.reply?.text) result.push(spoken(turn, "reply"));
      } else result.push(message);
      for (const candidate of turns) {
        if (!candidate.wrapUp?.text) continue;
        const lastResponse = canonical.findLast((entry) =>
          candidate.responseIds.includes(entry.id),
        );
        if (lastResponse?.id === message.id)
          result.push(spoken(candidate, "wrapUp"));
      }
      pushUnsentAfter(message.id);
    }
    return result;
  };
}
