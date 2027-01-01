import * as v from "valibot";

/**
 * The HASH agent server's use of `@hashintel/brunch-agent`, as this app's own
 * NodeNext compiler (no DOM) and plain Node see the built package: the root
 * entry's Ledger and submission context contracts, and the two Node entries
 * the app imports. `brunch-agent-package.test.ts` runs it with Node and lists
 * the declarations `tsc` read for it; `lint:tsc` checks it with the rest of
 * the app.
 */
import {
  foldCommits,
  hashEvidencedDescription,
  type LedgerAppend,
  ledgerAppendSchemaWith,
  type LedgerComment,
  type LedgerHistory,
  type LedgerHistoryMessage,
  originSchemaWith,
  type PetrinautSubmissionContext,
  prepareAppend,
  type VersionLoad,
} from "@hashintel/brunch-agent";
import {
  activateHashSkill,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";
import {
  conversationInstanceId,
  type SessionCheckWarning,
  type TurnAdmission,
} from "@hashintel/brunch-agent/server/http";

type IsAny<Type> = 0 extends 1 & Type ? true : false;
/** Compiles only when every result is `false`, so when no type below is `any`. */
type AssertNoneAny<Results extends readonly false[]> = Results;

// Fails to compile if a declaration collapses to `any`, as it does when the
// package's types or one of theirs cannot be resolved.
export type Typed = AssertNoneAny<
  [
    IsAny<LedgerAppend>,
    IsAny<LedgerComment>,
    IsAny<LedgerHistoryMessage["role"]>,
    IsAny<ReturnType<typeof foldCommits>["state"]>,
    IsAny<PetrinautSubmissionContext["interviewBudget"]>,
    IsAny<PetrinautSubmissionContext["selection"]>,
    IsAny<VersionLoad>,
    IsAny<(typeof hashSkills)[number]>,
    IsAny<ReturnType<typeof activateHashSkill>>,
    IsAny<ReturnType<typeof conversationInstanceId>>,
    IsAny<SessionCheckWarning>,
    IsAny<TurnAdmission>,
  ]
>;

// @ts-expect-error A batch is a list of entries, not one entry.
const notABatch: LedgerAppend = { entries: {} };
void notABatch;

// One Ledger batch, as the HASH agent describes `evidenced`, prepared and folded.
const { entries } = v.parse(
  ledgerAppendSchemaWith({
    origin: originSchemaWith({
      evidencedDescription: hashEvidencedDescription,
    }),
  }),
  {
    entries: [
      [
        "entity/create",
        {
          name: "Desk",
          kind: "location",
          origin: "evidenced",
          status: "confirmed",
        },
      ],
    ],
  },
);
const history = (output?: unknown): LedgerHistory => ({
  messages: [
    {
      id: "user-1",
      role: "user",
      parts: [{ type: "text", text: "One desk." }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "ledger_commit",
          toolCallId: "ledger-1",
          state: output === undefined ? "input-available" : "output-available",
          input: { entries },
          output,
        },
      ],
    },
  ],
});
const receipt = prepareAppend({
  history: history(),
  toolCallId: "ledger-1",
  entries,
});
const folded = foldCommits(history(receipt));

const skills = hashSkills.map(({ name }) => {
  const activation = activateHashSkill(name);
  return {
    name,
    instructions: activation?.instructions ?? "",
    resources: Object.fromEntries(
      (activation?.resources ?? []).map((resource) => [
        resource,
        readHashSkillResource(name, resource),
      ]),
    ),
  };
});

process.stdout.write(
  JSON.stringify({
    resolved: [
      import.meta.resolve("@hashintel/brunch-agent"),
      import.meta.resolve("@hashintel/brunch-agent/agent/hash-guidance"),
      import.meta.resolve("@hashintel/brunch-agent/server/http"),
    ],
    ledger: {
      status: receipt.status,
      revision: folded.revision,
      entities: folded.state.entities.map(({ address, name }) => ({
        address,
        name,
      })),
    },
    systemPrompt: hashSystemPrompt,
    skills,
    refusals: [
      activateHashSkill("brunch"),
      readHashSkillResource("modelling", "references/docs.md"),
      readHashSkillResource("modelling", "../../prompts/system.md"),
    ],
  }),
);
