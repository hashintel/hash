import * as v from "valibot";

import {
  foldCommits,
  type FoldedLedger,
  type HashEntityReadInput,
  type HashSaveForModel,
  hashEvidencedDescription,
  hashPetrinautPrimaryOperation,
  hashPetrinautTools,
  hashProcessEditorId,
  hashSaveDescription,
  hashSaveForModel,
  type HashPetrinautToolName,
  type LedgerAppend,
  ledgerAppendSchemaWith,
  type LedgerHistory,
  type LedgerHistoryMessage,
  originSchemaWith,
  parseHashEntityReadInput,
  parseHashSaveInput,
  prepareAppend,
} from "@hashintel/brunch-agent";
import {
  netResultView,
  type NetResultView,
} from "@hashintel/brunch-agent/agent/basis";
/**
 * The HASH agent server's use of `@hashintel/brunch-agent`, as this app's own
 * NodeNext compiler (no DOM) and plain Node see the built package: the root
 * entry's Ledger, Save, Petrinaut tool and HASH graph read contracts, and the
 * three Node entries the server composes. `brunch-agent-package.test.ts` runs
 * it with Node and lists the declarations `tsc` read for it; `lint:tsc` checks
 * it with the rest of the app.
 */
import {
  activateHashSkill,
  type HashSkill,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";
import {
  conversationInstanceId,
  type ConversationIdentity,
} from "@hashintel/brunch-agent/server/http";

import type { PetrinautAiToolName } from "@hashintel/petrinaut-core/ai";

type IsAny<Type> = 0 extends 1 & Type ? true : false;
/** Compiles only when every result is `false`, so when no type below is `any`. */
type AssertNoneAny<Results extends readonly false[]> = Results;

// Fails to compile if a declaration collapses to `any`, as it does when the
// package's types or one of theirs cannot be resolved.
export type Typed = AssertNoneAny<
  [
    IsAny<LedgerAppend>,
    IsAny<LedgerHistoryMessage["role"]>,
    IsAny<FoldedLedger["state"]>,
    IsAny<HashSaveForModel>,
    IsAny<HashEntityReadInput>,
    IsAny<HashPetrinautToolName>,
    IsAny<ReturnType<typeof parseHashSaveInput>>,
    IsAny<HashSkill>,
    IsAny<NetResultView>,
    IsAny<ConversationIdentity>,
  ]
>;

// @ts-expect-error A batch is a list of entries, not one entry.
const notABatch: LedgerAppend = { entries: {} };
void notABatch;

// Typed uses of the Save, Petrinaut tool, graph read, HTTP and basis contracts.
const save = parseHashSaveInput({ documentId: "net-1" });
const saveText: string = hashSaveDescription(save.documentId);
const saved: HashSaveForModel = hashSaveForModel({
  status: "not-started",
  reason: "declined",
});
const operation: PetrinautAiToolName | undefined =
  hashPetrinautPrimaryOperation("petrinaut_create_place");
const placeCalls = hashPetrinautTools.petrinaut_create_place.parseCall({
  editor_id: hashProcessEditorId,
  id: "place__queue",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
}).calls;
const entityRead: HashEntityReadInput = parseHashEntityReadInput({
  entityTypes: ["Organization"],
});
const instanceId: string = conversationInstanceId({
  actorKey: "actor-1",
  conversationId: "conversation-1",
});
const view: NetResultView | undefined = netResultView("readNetStructure", {
  documentRevision: { before: "revision-1" },
});
void [saveText, saved, operation, placeCalls, entityRead, instanceId, view];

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
      import.meta.resolve("@hashintel/brunch-agent/agent/basis"),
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
