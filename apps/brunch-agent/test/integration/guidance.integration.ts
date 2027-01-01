/**
 * Exercises the Petrinaut agent's guidance and Ledger tools through the built
 * app's Petrinaut route: each of its three skills activates with its
 * instructions and resource names, and one shared and one Petrinaut-only
 * resource of each skill that has resources reads back whole.
 */
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  getCurrentTools,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import { agentOwnershipHeaders } from "@hashintel/brunch-agent";
import {
  activateHashSkill,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const directory = mkdtempSync(join(tmpdir(), "brunch-guidance-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

/** One file of the skills only the Petrinaut agent reads. */
const ownFile = (path: string) =>
  readFileSync(
    new URL(`../../src/agents/petrinaut/skills/${path}`, import.meta.url),
    "utf8",
  );
const skills = [
  {
    name: "eliciting",
    instructions: activateHashSkill("eliciting")?.instructions,
    resources: [],
  },
  {
    name: "modelling",
    instructions: ownFile("modelling/instructions.md"),
    resources: [
      "references/checks.md",
      "references/experiment-configuration.md",
      "references/mapping.md",
    ],
  },
  {
    name: "petrinaut",
    instructions: ownFile("petrinaut/instructions.md"),
    resources: [
      "references/docs.md",
      "references/examples.md",
      "references/experiments.md",
      "references/expressions.md",
    ],
  },
];
/** A shared resource, then a Petrinaut-only one, of each skill that has them. */
const resources = [
  {
    skill: "modelling",
    name: "references/mapping.md",
    text: readHashSkillResource("modelling", "references/mapping.md"),
  },
  {
    skill: "modelling",
    name: "references/experiment-configuration.md",
    text: ownFile("modelling/references/experiment-configuration.md"),
  },
  {
    skill: "petrinaut",
    name: "references/expressions.md",
    text: readHashSkillResource("petrinaut", "references/expressions.md"),
  },
  {
    skill: "petrinaut",
    name: "references/experiments.md",
    text: ownFile("petrinaut/references/experiments.md"),
  },
];

const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
const toolResult = (context: TranscriptContext, id: string) => {
  const result = context.messages.find(
    (message) => message.role === "toolResult" && message.toolCallId === id,
  );
  assert(result?.role === "toolResult", `Missing ${id}`);
  assert(!result.isError, JSON.stringify(result));
  return result.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n");
};
let completed = false;
faux.setResponses([
  (context) => {
    const system = getCurrentSystemPrompt(context.messages);
    for (const { name } of skills)
      assert(
        system.includes(name),
        `The ${name} skill must be discoverable before activation`,
      );
    return fauxAssistantMessage(
      skills.map(({ name }) =>
        fauxToolCall("activate_skill", { name }, { id: `activate-${name}` }),
      ),
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    const advertised = new Map<string, string>();
    for (const { name, instructions, resources: expected } of skills) {
      const activation = toolResult(context, `activate-${name}`);
      assert(
        instructions && activation.includes(instructions.trim()),
        `Activating ${name} must give its instructions: ${activation}`,
      );
      const listed = [
        ...activation.matchAll(
          /^- (?<resource>\S+) → read_skill_resource (?<path>\/\.flue\/packaged-skills\/[^\s"<>]+)/gmu,
        ),
      ].map(({ groups }) => ({
        resource: groups?.resource ?? "",
        path: groups?.path ?? "",
      }));
      assert.deepEqual(
        listed.map(({ resource }) => resource).toSorted(),
        expected,
        `Activating ${name} must name its resources: ${activation}`,
      );
      for (const { resource, path } of listed)
        advertised.set(`${name}/${resource}`, path);
    }
    return fauxAssistantMessage(
      resources.map(({ skill, name }) =>
        fauxToolCall(
          "read_skill_resource",
          { path: advertised.get(`${skill}/${name}`) ?? "" },
          { id: `read-${skill}/${name}` },
        ),
      ),
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    for (const { skill, name, text } of resources)
      assert(
        text &&
          toolResult(context, `read-${skill}/${name}`).includes(text.trim()),
        `${skill}/${name} must read back whole`,
      );
    const commitTool = getCurrentTools(context.messages).find(
      ({ name }) => name === "ledger_commit",
    );
    assert(JSON.stringify(commitTool?.parameters).includes('"entity/create"'));
    return fauxAssistantMessage(
      [
        fauxToolCall(
          "ledger_commit",
          {
            entries: [
              [
                "entity/create",
                {
                  name: "Cleaning crew",
                  kind: "resource",
                  origin: "stated",
                  status: "confirmed",
                },
              ],
            ],
          },
          { id: "commit" },
        ),
      ],
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    const receipt = toolResult(context, "commit");
    assert(receipt.includes('"recorded"') && receipt.includes('"e1"'));
    return fauxAssistantMessage(
      [fauxToolCall("ledger_compile", {}, { id: "map" })],
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    assert(
      toolResult(context, "map").includes(
        "**Cleaning crew** — stated · confirmed `e1`",
      ),
    );
    completed = true;
    return fauxAssistantMessage("Ledger recorded and mapped.");
  },
]);

const application = await loadBuiltBrunchApplication();
try {
  const identity = {
    actorKey: "guidance-test",
    conversationId: crypto.randomUUID(),
  };
  const client = createFlueClient({
    url: `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`,
    headers: agentOwnershipHeaders(identity),
    fetch: async (input, init) =>
      application.fetch(
        input instanceof Request ? input : new Request(input, init),
      ),
  });
  await client.wait(
    await client.send({
      message: { kind: "user", body: "Inspect the construction guidance." },
    }),
  );
  assert(
    completed,
    "The production entrypoint must complete every scripted step",
  );
  process.stdout.write("GUIDANCE_PASS\n");
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
