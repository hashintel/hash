/**
 * Exercises the HASH agent's guidance through the built app's HASH route: the
 * prompt and skills it offers are the ones `@hashintel/brunch-agent` packages,
 * activating a skill gives its HASH instructions and resource names, and a
 * packaged resource reads back. A local stand-in for hash-api signs the
 * request's session in, as the route requires.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import { agentOwnershipHeaders, brunchRoutes } from "@hashintel/brunch-agent";
import {
  activateHashSkill,
  hashSkills,
  hashSystemPrompt,
  readHashSkillResource,
} from "@hashintel/brunch-agent/agent/hash-guidance";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { hashSessionCookie } from "../../src/server/http/hash-session-actor.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const session = `${hashSessionCookie}=guidance-session`;
const webId = "guidance-web";

// hash-api's `sessionAccount` answer for the one session this test signs in.
const hashApi = createServer((request, response) => {
  request.resume().on("end", () => {
    const signedIn = request.headers.cookie === session;
    response.writeHead(200, { "content-type": "application/json" }).end(
      JSON.stringify(
        signedIn
          ? {
              data: {
                sessionAccount: { webId, accountSignupComplete: true },
              },
            }
          : { errors: [{ extensions: { code: "FORBIDDEN" } }] },
      ),
    );
  });
});
hashApi.listen(0, "127.0.0.1");
await once(hashApi, "listening");
const hashApiAddress = hashApi.address();
assert(hashApiAddress !== null && typeof hashApiAddress === "object");

const directory = mkdtempSync(join(tmpdir(), "brunch-hash-guidance-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.API_ORIGIN = `http://127.0.0.1:${hashApiAddress.port}`;
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

const skillName = "modelling";
const resourceName = "references/mapping.md";
const activation = activateHashSkill(skillName);
const resource = readHashSkillResource(skillName, resourceName);
assert(activation && resource, "The package must ship the modelling skill");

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
    assert(
      system.startsWith(hashSystemPrompt),
      "The HASH route must send the packaged HASH system prompt",
    );
    // Only the HASH agent mounts `hash-graph`; each skill is offered with the
    // description the package reads from its frontmatter.
    for (const { name, description } of hashSkills) {
      assert(system.includes(name), `The ${name} skill must be offered`);
      assert(
        system.includes(description),
        `The ${name} skill must carry its packaged description`,
      );
    }
    return fauxAssistantMessage(
      [
        fauxToolCall("activate_skill", { name: "eliciting" }, { id: "elicit" }),
        fauxToolCall("activate_skill", { name: skillName }, { id: "activate" }),
      ],
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    // Both agents advertise identical eliciting frontmatter, but only HASH gives this instruction.
    const elicited = toolResult(context, "elicit");
    assert(
      elicited.includes("For the USER's HASH records, load `hash-graph`."),
      `Activation must give HASH's eliciting instructions: ${elicited}`,
    );
    const activated = toolResult(context, "activate");
    assert(
      activated.includes(activation.instructions),
      `Activation must give the packaged HASH instructions: ${activated}`,
    );
    for (const name of activation.resources)
      assert(
        activated.includes(`- ${name} → `),
        `Activation must advertise ${name}: ${activated}`,
      );
    const path = activated.match(
      /\/\.flue\/packaged-skills\/[^\s"<>]+\/references\/mapping\.md/u,
    )?.[0];
    assert(
      path,
      `Activation must advertise a native resource path: ${activated}`,
    );
    return fauxAssistantMessage(
      [fauxToolCall("read_skill_resource", { path }, { id: "resource" })],
      { stopReason: "toolUse" },
    );
  },
  (context) => {
    assert(
      toolResult(context, "resource").includes(resource.trim()),
      "The packaged HASH resource must read back whole",
    );
    completed = true;
    return fauxAssistantMessage("Read the HASH mapping guidance.");
  },
]);

const application = await loadBuiltBrunchApplication();
try {
  const identity = {
    actorKey: `hash:${webId}`,
    conversationId: crypto.randomUUID(),
  };
  const client = createFlueClient({
    url: `http://brunch.local${brunchRoutes.agents}/${brunchRoutes.hashAgent}/${flueConversationId(identity)}`,
    headers: { ...agentOwnershipHeaders(identity), cookie: session },
    fetch: async (input, init) =>
      application.fetch(
        input instanceof Request ? input : new Request(input, init),
      ),
  });
  await client.wait(
    await client.send({
      message: { kind: "user", body: "Inspect the mapping guidance." },
    }),
  );
  assert(
    completed,
    "The production entrypoint must complete every scripted step",
  );
  process.stdout.write("HASH_GUIDANCE_PASS\n");
} finally {
  await application.stop();
  hashApi.close();
  rmSync(directory, { recursive: true, force: true });
}
