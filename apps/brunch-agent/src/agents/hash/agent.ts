"use agent";
/**
 * Brunch for HASH: the Petrinaut agent's guidance (prompt and skills, copied
 * to `@hashintel/brunch-agent/agent/hash-guidance` so they can diverge and
 * other HASH hosts can read them), the Ledger and basis-query tools both agents
 * mount from `../shared/` (under HASH's names: `ledger_query`,
 * `ledger_query_basis`), HASH's own Petrinaut tools over the shared browser
 * calls, net freshness and transport, plus reads of the HASH graph and Save
 * that HASH's process page executes. HASH's process page talks to it.
 */

import {
  useContextProjection,
  useDelivery,
  useInitialData,
  useTool,
  type AgentProps,
} from "@flue/runtime";
import { resolveModel } from "@flue/runtime/internal";
import { createAgentRouter } from "@flue/runtime/routing";
import { createFlueClient } from "@flue/sdk";

import {
  browserToolFacts,
  brunchSignals,
  canonicalContent,
  hashNoNetViewRefusal,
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
import {
  BrowserCallNotStartedError,
  issueBrowserCall,
} from "../../shared/conversation/browser-call-rendezvous.ts";
import {
  expectedNetRevision,
  netViews,
} from "../../shared/conversation/net-freshness.ts";
import { loadTestCompactionConfig } from "../../shared/test-compaction-config.ts";
import { useWords } from "../../shared/words.ts";
import { useTurnEndCheck } from "../shared/turn-end-check.ts";
import { useTurnSubmissionContext } from "../shared/turn-submission-context.ts";
import { useGuidance } from "./guidance.ts";
import { createHashPetrinautSaveTool } from "./petrinaut/save-net.ts";
import { withPetrinautVersionLoadNotes } from "./petrinaut/version-load-note.ts";
import { createHashGraphReadTools } from "./tools/hash-graph-reads.ts";
import { createHashPetrinautTools } from "./tools/hash-petrinaut-tools.ts";

import type { BrowserToolExecutor } from "../../shared/conversation/browser-tool-executor.ts";

const chatModelSpecifier = selectChatModelSpecifier();
const chatThinkingLevel = selectChatThinking();

// The commit check isn't mounted here, so only the end-of-turn signal
// continues the person's turn.
const continuingSignalTypes = new Set<string>([
  brunchSignals.unexplainedChanges,
]);

const testCompactionConfig = loadTestCompactionConfig();
const chatModelOptions = {
  ...(chatThinkingLevel === undefined
    ? {}
    : { thinkingLevel: chatThinkingLevel }),
  ...(testCompactionConfig === undefined
    ? {}
    : { compaction: testCompactionConfig }),
};

export const HashAgent = ({ id }: AgentProps): string => {
  const initialData = useInitialData<SdcpnInitialData>();
  // Initial data is fixed when the conversation is created; the person's
  // message carries the changing host context, kept for the signal that
  // continues its turn. An absent or malformed allowance means Off, and absent
  // or malformed words an empty snapshot. Another signal delivery, such as a
  // turn of Ledger comments, carries neither: it sits outside the interview,
  // and the kept words still apply.
  const delivery = useDelivery();
  const submitted = useTurnSubmissionContext({
    delivery,
    incoming:
      delivery.kind === "user"
        ? readPetrinautSubmissionContext(
            parsePetrinautUserMessageBody(delivery.body),
          )
        : undefined,
    continuingSignalTypes,
  });
  const words = useWords(submitted?.words);
  // A turn sent after the user loaded another saved version tells the model
  // which one, once, where it happened.
  useContextProjection(
    withPetrinautVersionLoadNotes(
      createBrunchContextProjection({
        chatModel: () => resolveModel(chatModelSpecifier),
        observe: (_entries, net) =>
          netViews.observe(
            { agentName: HashAgent.agentName, instanceId: id },
            net,
          ),
      }),
    ),
  );
  // Agent-local acquisition of this already-authorized instance's public history.
  // Reuse the existing router and storage; no listener, companion log or private records.
  const history = () => {
    const router = createAgentRouter(HashAgent);
    return createFlueClient({
      url: `http://brunch.local/${id}`,
      fetch: async (input, init) =>
        router.fetch(
          input instanceof Request ? input : new Request(input, init),
        ),
    }).history();
  };
  const { system, createQueryBasisTool } = useGuidance(
    chatModelSpecifier,
    chatModelOptions,
    history,
    { interviewBudget: submitted?.interviewBudget, words },
  );
  if (initialData) {
    const executeBrowserTool: BrowserToolExecutor = async ({
      toolName,
      input,
      toolCallId,
      signal,
    }) => {
      const expected = browserToolFacts(toolName).requiresFreshView
        ? expectedNetRevision(
            netViews.view({ agentName: HashAgent.agentName, instanceId: id }),
          )
        : undefined;
      // HASH's own read is the one to make; the refusal is otherwise the same.
      if (expected && "refusal" in expected)
        throw new BrowserCallNotStartedError(hashNoNetViewRefusal);
      return issueBrowserCall({
        agentName: HashAgent.agentName,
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
    };
    // HASH's own tools read, change and run the net and read the user guide;
    // none of Petrinaut's own is mounted.
    for (const tool of createHashPetrinautTools(executeBrowserTool))
      useTool(tool);
    useTool(createQueryBasisTool({ browser: initialData, history }));
    useTurnEndCheck({ instanceId: id, history });
    // HASH's page runs them as the signed-in user, like net reads.
    for (const read of createHashGraphReadTools(executeBrowserTool))
      useTool(read);
    // A document change: issued against the model's last view of the net.
    useTool(
      createHashPetrinautSaveTool(
        executeBrowserTool,
        initialData.binding.documentId,
      ),
    );
  }
  // `ping` serves diagnostics runs only; the HASH agent's model doesn't get it.

  return system;
};

/**
 * Conversation storage keys on this literal, and Flue requires it to be a
 * literal here. Changing it starts every conversation fresh. It differs from
 * the Petrinaut agent's, so the two never share a conversation.
 */
HashAgent.agentName = "brunch-hash-agent";
HashAgent.initialData = sdcpnInitialDataSchema;
