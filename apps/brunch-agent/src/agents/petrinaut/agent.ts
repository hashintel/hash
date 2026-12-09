"use agent";
/**
 * Brunch for Petrinaut: its guidance (prompt, skills, Ledger tools and
 * `query_basis`) over the shared Petrinaut browser tools, net freshness and
 * transport. Everything the model reads and every Ledger tool lives in this
 * directory; a candidate agent is a copy of it with its own `agentName`,
 * registered in `../index.ts`.
 */

import {
  useAgentFinish,
  useAgentStart,
  useContextProjection,
  useDelivery,
  useInitialData,
  useTool,
  type AgentProps,
} from "@flue/runtime";
import { createAgentRouter } from "@flue/runtime/routing";
import { createFlueClient } from "@flue/sdk";

import {
  browserToolFacts,
  canonicalContent,
  parsePetrinautUserMessageBody,
  readPetrinautSubmissionContext,
  type SdcpnInitialData,
  sdcpnInitialDataSchema,
} from "@hashintel/brunch-agent";

import {
  selectChatModelSpecifier,
  selectChatThinking,
} from "../../shared/chat-model.ts";
import { createBrunchContextProjection } from "../../shared/context-projection.ts";
import { issueBrowserCall } from "../../shared/conversation/browser-call-rendezvous.ts";
import { createHostContextTracker } from "../../shared/conversation/host-context.ts";
import { latestCanonicalNetReadBefore } from "../../shared/conversation/net-changes.ts";
import {
  createNetViewTracker,
  expectedNetRevision,
} from "../../shared/conversation/net-freshness.ts";
import { usePetrinautTools } from "../../shared/petrinaut-tools.ts";
import { ping } from "../../shared/ping.ts";
import { loadTestCompactionConfig } from "../../shared/test-compaction-config.ts";
import { selectTurnShape } from "../../shared/turn-shape.ts";
import { useWords } from "../../shared/words.ts";
import { useGuidance } from "./guidance.ts";
import { buildThreeMoveTexts } from "./three-move-text.ts";

const CHAT_MODEL_SPECIFIER = selectChatModelSpecifier();
const chatThinkingLevel = selectChatThinking();
const turnShape = selectTurnShape();
// Built once at start-up, and only with the setting on, so a changed source
// passage stops a three-move server from starting and never touches one
// with the setting off.
const threeMoveTexts =
  turnShape === "three-move" ? buildThreeMoveTexts() : undefined;

const testCompactionConfig = loadTestCompactionConfig();
const chatModelOptions = {
  ...(chatThinkingLevel === undefined
    ? {}
    : { thinkingLevel: chatThinkingLevel }),
  ...(testCompactionConfig === undefined
    ? {}
    : { compaction: testCompactionConfig }),
};

/** Instance IDs are unique only within an agent name, so each copy keeps its own. */
const netViewTracker = createNetViewTracker();
const hostContextTracker = createHostContextTracker();

export function PetrinautAgent({ id }: AgentProps) {
  const initialData = useInitialData<SdcpnInitialData>();
  // Initial data is fixed when the conversation is created; the current user
  // delivery carries the changing host context. An absent or malformed
  // allowance means Off, and absent or malformed words an empty snapshot. A
  // signal delivery, such as a turn of Ledger comments, carries neither: it
  // sits outside the interview, and the kept words still apply.
  const delivery = useDelivery();
  const submitted =
    delivery.kind === "user"
      ? readPetrinautSubmissionContext(
          parsePetrinautUserMessageBody(delivery.body),
        )
      : undefined;
  const words = useWords(submitted?.words);
  // Agent-local acquisition of this already-authorized instance's public history.
  // Reuse the existing router and storage; no listener, companion log or private records.
  const history = () => {
    const router = createAgentRouter(PetrinautAgent);
    return createFlueClient({
      url: `http://brunch.local/${id}`,
      fetch: async (input, init) =>
        router.fetch(
          input instanceof Request ? input : new Request(input, init),
        ),
    }).history();
  };
  // A three-move turn commits the account first, so the model reads the
  // Ledger as it stood before each of the user's messages beside it, with
  // the IDs a correction or a partial answer refers to.
  const withLedgerView = turnShape === "three-move";
  if (withLedgerView) {
    useAgentStart(async () => {
      hostContextTracker.fill(id, await history());
    });
    useAgentFinish(async () => {
      hostContextTracker.refresh(id, await history());
    });
  }
  useContextProjection(
    createBrunchContextProjection({
      observe: (entries) => netViewTracker.observe(id, entries),
      ...(withLedgerView
        ? {
            hostContext: (messageId: string, position: { newest: boolean }) =>
              hostContextTracker.blocks(id, messageId, position),
          }
        : {}),
    }),
  );
  const { system, createQueryBasisTool } = useGuidance(
    CHAT_MODEL_SPECIFIER,
    chatModelOptions,
    history,
    {
      interviewBudget: submitted?.interviewBudget,
      words,
      selection: submitted?.selection,
    },
    threeMoveTexts,
  );
  usePetrinautTools(
    initialData
      ? {
          netChange: { turnShape, readHistory: history },
          authorizeDraft: async (draftCallId: string) => {
            if (!latestCanonicalNetReadBefore(await history(), draftCallId))
              throw new Error(
                "Experiment draft requires a prior canonical net read.",
              );
          },
          executeBrowserTool: async ({
            toolName,
            input,
            toolCallId,
            signal,
          }) => {
            const expected = browserToolFacts(toolName).requiresFreshView
              ? expectedNetRevision(
                  await history(),
                  toolCallId,
                  netViewTracker.view(id),
                )
              : undefined;
            if (expected && "refusal" in expected)
              throw new Error(expected.refusal);
            return issueBrowserCall({
              agentName: PetrinautAgent.agentName,
              instanceId: id,
              toolCallId,
              toolName,
              canonicalInput: input,
              binding: canonicalContent(initialData.binding),
              ...(expected === undefined
                ? {}
                : { expectedRevision: expected.revision }),
              signal,
            });
          },
        }
      : {},
  );
  if (initialData)
    useTool(createQueryBasisTool({ browser: initialData, history }));
  useTool(ping);

  return system;
}

/**
 * Conversation storage keys on this literal, and Flue requires it to be a
 * literal here. Changing it starts every conversation fresh; a candidate copy
 * of this agent takes its own.
 */
PetrinautAgent.agentName = "brunch-chat-agent";
PetrinautAgent.initialData = sdcpnInitialDataSchema;
