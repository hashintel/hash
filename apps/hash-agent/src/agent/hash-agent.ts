import {
  type ConversationId,
  defineExtension,
  defineTool,
  type EntryId,
  type EntryRecord,
  GenerationTask,
  hook,
  type JsonObject,
  LiveDoc,
  type PromptInput,
  section,
  UserEntry,
} from "@earendil-works/pi-durable";

/**
 * The HASH agent: the extension a HASH conversation selects, providing HASH's shared system prompt, skill catalogue,
 * per-round host-context sections (`allowance`, `words`, `selection`), first-seen `versionLoadNote` projection on
 * placed entries (`beforeRequest`), skill tools (`activate_skill`, `read_skill_resource`), and Ledger tools
 * (`./hash-agent/ledger.ts`).
 */
import {
  brunchTools,
  type PetrinautSubmissionContext,
  type VersionLoad,
  versionLoadNote,
} from "@hashintel/brunch-agent";
import {
  activateHashSkill,
  hashSkills,
  hashSystemPrompt,
  interviewBudgetInstruction,
  readHashSkillResource,
  selectionInstruction,
  wordsInstruction,
} from "@hashintel/brunch-agent/agent/hash-guidance";

import { userInputEntryKind } from "../server/stored-sends.ts";
import {
  ledgerCommit,
  ledgerQuery,
  ledgerSnapshotReaderOf,
  preparePlainToolArguments,
} from "./hash-agent/ledger.ts";

import type { PostgresSnapshot } from "../storage/postgres/postgres-storage.ts";
import type { Context } from "@earendil-works/chord/context";
import type { Message } from "@earendil-works/pi-ai";

/** The agent's extension name, stored by name in every conversation that selects it. */
export const hashAgentName = "hash-agent/hash";

/** The tools the agent offers, by their shared names. */
export const hashToolNames = [
  brunchTools.activateSkill,
  brunchTools.readSkillResource,
  brunchTools.ledgerCommit,
  brunchTools.ledgerQuery,
] as const;

const text = (value: string) => [{ type: "text" as const, text: value }];

/** A resource's advertised path: its skill's name, then its path relative to the skill. */
const resourcePath = (skillName: string, resource: string) =>
  `${skillName}/${resource}`;

const activateSkill = defineTool({
  name: brunchTools.activateSkill,
  description:
    "Load the full instructions for one available skill before performing work that matches its description. Supporting resources remain lazy until explicitly read.",
  parameters: {
    type: "object",
    properties: {
      name: { type: "string", description: "Name of the skill to activate" },
    },
    required: ["name"],
    additionalProperties: false,
  } as const,
  replay: "safe",
  prepareArguments: preparePlainToolArguments,
  execute: async (args: { name: string }) => {
    const details = { name: args.name };
    const skill = activateHashSkill(args.name);
    if (skill === undefined) {
      return {
        output: text(
          `No skill is named ${JSON.stringify(args.name)}. Available skills: ${hashSkills.map(({ name }) => name).join(", ")}.`,
        ),
        isError: true,
        details,
      };
    }
    const parts = [
      `Run the skill named "${skill.name}".`,
      "",
      "<skill_instructions>",
      skill.instructions,
      "</skill_instructions>",
    ];
    if (skill.resources.length > 0) {
      parts.push(
        "",
        "Supporting skill resources are available but are not loaded into context unless needed:",
        "<skill_resources>",
        ...skill.resources.map(
          (resource) =>
            `- ${resource} → ${brunchTools.readSkillResource} ${resourcePath(skill.name, resource)}`,
        ),
        "</skill_resources>",
      );
    }
    return { output: text(parts.join("\n")), details };
  },
});

const readSkillResource = defineTool({
  name: brunchTools.readSkillResource,
  description:
    "Read a skill's supporting resource by the path its activation advertised.",
  parameters: {
    type: "object",
    properties: {
      path: {
        type: "string",
        description:
          "The resource's advertised path: the skill's name, a slash, and the resource",
      },
    },
    required: ["path"],
    additionalProperties: false,
  } as const,
  replay: "safe",
  prepareArguments: preparePlainToolArguments,
  execute: async (args: { path: string }) => {
    const details = { path: args.path };
    const separator = args.path.indexOf("/");
    const content =
      separator <= 0
        ? undefined
        : readHashSkillResource(
            args.path.slice(0, separator),
            args.path.slice(separator + 1),
          );
    if (content === undefined) {
      return {
        output: text(
          `No skill resource is at ${JSON.stringify(args.path)}. Read a resource by the path its skill's activation lists.`,
        ),
        isError: true,
        details,
      };
    }
    return { output: text(content), details };
  },
});

const skillCatalogue = [
  "Skills hold instructions for particular kinds of work. Before doing work that matches a skill's description, load its instructions with the activate_skill tool.",
  "",
  ...hashSkills.map(({ name, description }) => `- ${name}: ${description}`),
].join("\n");

const isObject = (value: unknown): value is JsonObject =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const isCommentEntry = (entry: EntryRecord): boolean =>
  isObject(entry.data) && Array.isArray(entry.data.comments);

const entryContextOf = (
  entry: EntryRecord,
): PetrinautSubmissionContext | undefined =>
  isObject(entry.data) && isObject(entry.data.context)
    ? (entry.data.context as unknown as PetrinautSubmissionContext)
    : undefined;

/** The latest placed `versionLoad` in `conversationId` (strictly before `before` when given). */
export const currentPlacedVersionLoad = async (
  snapshot: Pick<PostgresSnapshot, "entriesByKinds">,
  conversationId: ConversationId,
  before?: EntryId,
): Promise<VersionLoad | undefined> => {
  const entries = await snapshot.entriesByKinds(
    conversationId,
    [userInputEntryKind],
    before,
  );
  for (let i = entries.length - 1; i >= 0; i--) {
    const load = entryContextOf(entries[i]!)?.versionLoad;
    if (load !== undefined) {
      return load;
    }
  }
  return undefined;
};

type TurnContext = {
  readonly allowance?: PetrinautSubmissionContext["interviewBudget"];
  readonly words: readonly string[];
  readonly selection: NonNullable<PetrinautSubmissionContext["selection"]>;
};

const turnContextCache = new WeakMap<PromptInput, Promise<TurnContext>>();

const readTurnContext = (
  input: PromptInput,
  context: Context,
): Promise<TurnContext> => {
  const cached = turnContextCache.get(input);
  if (cached !== undefined) {
    return cached;
  }
  const pending = (async () => {
    const live = await input.read.snapshot(
      LiveDoc,
      input.conversationId,
      context,
    );
    const runInputs = live?.run?.inputs ?? [];
    return ledgerSnapshotReaderOf(context).readSnapshot(async (reads) => {
      let cutoff: EntryId | undefined;
      if (runInputs.length > 0) {
        const placed = await reads.submissionsByIds(runInputs);
        for (const submission of placed.values()) {
          if (
            submission.entry !== undefined &&
            (cutoff === undefined || submission.entry > cutoff)
          ) {
            cutoff = submission.entry;
          }
        }
      }
      const entries = await reads.entriesByKinds(
        input.conversationId,
        [userInputEntryKind],
        cutoff === undefined ? undefined : ((cutoff + 1) as EntryId),
      );
      const latest = entries.at(-1);
      const latestSpoken = entries.findLast((entry) => !isCommentEntry(entry));
      const latestContext =
        latest !== undefined && !isCommentEntry(latest)
          ? entryContextOf(latest)
          : undefined;
      return {
        allowance: latestContext?.interviewBudget,
        words:
          latestSpoken === undefined
            ? []
            : (entryContextOf(latestSpoken)?.words ?? []),
        selection: latestContext?.selection ?? [],
      };
    }, context);
  })();
  turnContextCache.set(input, pending);
  return pending;
};

const prependNote = (message: Message, note: string): Message => {
  if (message.role !== "user") {
    return message;
  }
  if (typeof message.content === "string") {
    return { ...message, content: `${note}\n\n${message.content}` };
  }
  const firstText = message.content.findIndex((part) => part.type === "text");
  return {
    ...message,
    content:
      firstText === -1
        ? [{ type: "text", text: note }, ...message.content]
        : message.content.map((part, index) =>
            index === firstText && part.type === "text"
              ? { ...part, text: `${note}\n\n${part.text}` }
              : part,
          ),
  };
};

const versionLoadNotesHook = hook(GenerationTask, {
  beforeRequest: async ({ messages }, api, context) => {
    const state = await ledgerSnapshotReaderOf(context).readSnapshot(
      async (reads) => {
        const task = (await reads.tasks([api.taskId])).get(api.taskId);
        const checkpoint =
          task?.state.status === "running" ? task.state.checkpoint : undefined;
        const cutoff =
          isObject(checkpoint) && typeof checkpoint.cutoff === "number"
            ? (checkpoint.cutoff as EntryId)
            : undefined;
        if (cutoff === undefined) {
          return undefined;
        }
        const head = await reads.latestHeadMarker(api.conversationId, cutoff);
        const start = head?.head;
        const userEntries = await reads.entriesByKinds(
          api.conversationId,
          [userInputEntryKind, UserEntry.kind],
          (cutoff + 1) as EntryId,
        );
        let priorAnnounced: string | undefined;
        const contributors: (VersionLoad | undefined)[] = Array.from(
          {
            length:
              head?.model?.filter((message) => message.role === "user")
                .length ?? 0,
          },
          () => undefined,
        );
        for (const entry of userEntries) {
          if (entry.head !== undefined) {
            continue;
          }
          const load =
            entry.kind === userInputEntryKind
              ? entryContextOf(entry)?.versionLoad
              : undefined;
          if (start !== undefined && entry.id < start) {
            if (load !== undefined && load.id !== priorAnnounced) {
              priorAnnounced = load.id;
            }
            continue;
          }
          contributors.push(load);
        }
        return { priorAnnounced, contributors };
      },
      context,
    );
    if (state === undefined) {
      return undefined;
    }
    const { contributors } = state;
    const userIndices = messages.flatMap((message, index) =>
      message.role === "user" ? [index] : [],
    );
    if (userIndices.length !== contributors.length) {
      throw new Error(
        `Request user message count (${userIndices.length}) does not match active placed user entries (${contributors.length}).`,
      );
    }
    let announced = state.priorAnnounced;
    let rewritten: Message[] | undefined;
    for (let i = 0; i < contributors.length; i++) {
      const load = contributors[i];
      if (load === undefined || load.id === announced) {
        continue;
      }
      announced = load.id;
      const messageIndex = userIndices[i];
      if (messageIndex === undefined) {
        continue;
      }
      rewritten ??= [...messages];
      const target = rewritten[messageIndex];
      if (target !== undefined) {
        rewritten[messageIndex] = prependNote(target, versionLoadNote(load));
      }
    }
    return rewritten === undefined ? undefined : { messages: rewritten };
  },
});

export const hashAgent = defineExtension({
  name: hashAgentName,
  tools: [activateSkill, readSkillResource, ledgerCommit, ledgerQuery],
  sections: [
    section("system", () => hashSystemPrompt, { tag: false }),
    section("skills", () => skillCatalogue),
    section("allowance", async (input, context) =>
      interviewBudgetInstruction(
        (await readTurnContext(input, context)).allowance,
      ),
    ),
    section("words", async (input, context) =>
      wordsInstruction((await readTurnContext(input, context)).words),
    ),
    section("selection", async (input, context) =>
      selectionInstruction((await readTurnContext(input, context)).selection),
    ),
  ],
  hooks: [versionLoadNotesHook],
});
