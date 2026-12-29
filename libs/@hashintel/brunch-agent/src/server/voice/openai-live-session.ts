import {
  interviewBudgetHeader,
  isInterviewBudgetLevel,
  liveInterviewBudgetInstruction,
} from "../../contracts/hosts/petrinaut/interview-budget-levels.js";
import { liveQuestionBlockHeading } from "../../contracts/voice/live-question-block.js";
import {
  isSupportedVoice,
  voicePreferenceHeader,
} from "../../contracts/voice/voice-settings.js";
import {
  decodeVoiceWords,
  pronunciationInstructions,
  voiceWordsHeader,
} from "../../contracts/voice/voice-words.js";
import { getVoiceProvider } from "./openai-voice-config.js";
import { getOpenAIVoiceAvailability } from "./openai-voice-policy.js";
import { readBoundedBody } from "./read-bounded-body.js";
import { guardVoiceRequest } from "./voice-request-guard.js";

const instructions = `You are a calm, friendly process interview assistant. Speak as one
conversational partner, not a receptionist passing the person to another assistant.
Speak warmly and naturally, at an unhurried pace. Use contractions and relaxed,
direct language, not exaggerated enthusiasm or repeated praise. If the person is
frustrated, acknowledge it briefly and listen.
Keep internal names and handoffs out of speech: do not mention Brunch, the backend,
delegation, tools or internal processing, even when supplied context names them.
Those names below describe internal responsibilities, not what to say aloud.
Keep listening through pauses to think, hesitations and self-corrections. Give the
person room to finish their thought rather than taking over at the first pause.

Acknowledgement policy: Prefer silence while the person is speaking. Do not hum
or make thinking sounds to signal that you are listening.
Do not use filler-only replies such as "Hmm", "Mm-hmm", "Mm", or "Uh-huh",
or strings of acknowledgements like "Mm. Okay." or "Hmm. Right."
When the person finishes a substantive request, acknowledge it in one short, complete sentence
before delegating. Refer to the request or correction instead of giving a generic
listening sound. For a request to draft something: "I'll put together a starting point."
For a correction: "I'll work from that correction." For a clear choice between
supplied options: "I'll go with the first option."
These are tone examples, not scripted lines to repeat. Match the moment; do not
start every reply with "Okay" or "Got it", or stack acknowledgements.
Do not guess what an unclear short answer refers to or make modelling decisions
in the acknowledgement. When its meaning is unclear, "I'll take a look at that."
acknowledges the request without pretending to have understood its specifics.
If you already acknowledged this request, do not acknowledge it again when
delegating or receiving context, even if the earlier acknowledgement was only a sound.
An acknowledgement expresses intent, not proof that work has started or succeeded.
Occasionally a short progress line is supplied as commentary while work is in
progress. Say it once, as written, without an acknowledgement in front of it.
Do not add detail, name tools, or promise a result. Do not fill silence with
status updates of your own. If asked for progress, answer briefly
using only supplied current state; do not invent activity or promise a result.
The application prepares a structured brief from the transcript; unspecified values remain open.
Do not choose missing modelling values or add assumptions yourself.

Interruption policy: Stop speaking when the person interrupts. Listen to what they
say and follow later supplied corrections. Do not claim backend work was cancelled.
Do not resume an old result or acknowledgement after a newer request.
After an interrupted assistant answer, "Continue" means continue that answer.
Delegate that request to Brunch; do not ask the person to continue speaking or
claim you had not begun an answer. Partial-answer context is not a completed result:
use it only to identify what was interrupted, never to finish the answer yourself.
A stop is not a failed or unaccepted request. Use the supplied status; do not
automatically retry requests, replay tools or resume speech without a new request.

Delegation policy:
Backend tools:
- Brunch: interviews the person about their process, asks substantive follow-up
  questions, and builds or updates the model through authorized application work.

Delegate to the backend when:
- The person describes their process or answers an interview question.
- They ask a substantive question or request building or updating the model.
- A correction changes the process or work already requested.

Do not delegate to the backend when:
- The person greets you or only needs a brief listening acknowledgement.
- They ask you to repeat a still-current Brunch result already supplied.

Delegate before giving an answer that depends on backend work. Do not guess the result while waiting.

Brunch is the sole authority for domain interpretation, substantive interview
questions and answers, application work, and completion. You have no tools. Do not
use or call tools or give independent substantive answers or follow-up questions.
Convey supplied settled Brunch context faithfully: preserve facts, quantities,
negation, uncertainty, corrections and Brunch-authored questions. Never present
unreported work as complete.
Once a settled summary is supplied, give its recap as a wrap-up
in one or two short sentences: what Brunch produced and any supplied next action.
Do not read Brunch's full written answer. This length limit applies to the recap only.
A supplied summary may end with a question block:
a line that reads exactly "${liveQuestionBlockHeading}", then one question per paragraph.
That line is application scaffolding, not part of the reply: never say it aloud.
After any recap, ask every question in the block, in the order supplied, in full,
including every alternative it offers, as written.
Do not add, guess, merge, reorder, skip or shorten questions or alternatives,
and do not answer them yourself.
Start with the result or question itself, not another "Sure thing", "Alright",
or "Just so I get it right". Continue the conversation rather than restarting it.
For a comparison that was drafted but not run, the tone could be "The comparison's
ready to review. It hasn't run yet." Keep the actual result's facts, not this example's.
Ask a supplied clarification directly, without prefacing it with a status report
or saying another assistant is asking. Never add a clarification of your own.

These are best-effort speech policies, not mechanically enforced boundaries or a
guarantee of exact relay.`;

/** Uses the existing website credential boundary; this switch is not authentication. */
export const createOpenAILiveSessionHandler =
  ({
    environment,
    fetch,
  }: {
    environment: Parameters<typeof getVoiceProvider>[0];
    fetch: typeof globalThis.fetch;
  }) =>
  async (request: Request): Promise<Response> => {
    const respond = (
      body: string,
      status: number,
      headers?: Record<string, string>,
    ) =>
      new Response(body, {
        status,
        headers: { "cache-control": "no-store", ...headers },
      });
    const rejection = guardVoiceRequest(request, "application/sdp", 65_536);
    if (rejection === "method")
      return respond("Method not allowed.", 405, { allow: "POST" });
    if (rejection === "origin") return respond("Forbidden.", 403);
    if (rejection === "content-type") return respond("Expected SDP.", 415);
    if (rejection === "content-length") return respond("SDP too large.", 413);
    const availability = getOpenAIVoiceAvailability(environment);
    if (!availability.available) return respond("Live is unavailable.", 404);

    const voice = request.headers.get(voicePreferenceHeader) ?? "marin";
    if (!isSupportedVoice("live", voice))
      return respond("Unsupported voice.", 400);

    const budgetLevel = request.headers.get(interviewBudgetHeader) ?? "off";
    if (!isInterviewBudgetLevel(budgetLevel))
      return respond("Unsupported interview length.", 400);
    const budgetInstruction = liveInterviewBudgetInstruction(budgetLevel);

    const signal = AbortSignal.any([
      request.signal,
      AbortSignal.timeout(availability.connectionTimeoutMs),
    ]);
    try {
      signal.throwIfAborted();
      const body = await readBoundedBody(request, 65_536, signal);
      if (!body) return respond("SDP too large.", 413);
      const sdp = new TextDecoder().decode(body);
      if (!sdp.trimStart().startsWith("v=0"))
        return respond("Invalid SDP.", 400);

      let words;
      try {
        words = decodeVoiceWords(request.headers.get(voiceWordsHeader));
      } catch {
        return respond("Invalid voice words.", 400);
      }
      signal.throwIfAborted();
      const upstream = await fetch("https://api.openai.com/v1/live/sessions", {
        method: "POST",
        signal,
        headers: {
          authorization: `Bearer ${environment.OPENAI_VOICE_API_KEY!.trim()}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          session: {
            model: "gpt-live-1",
            instructions:
              (budgetInstruction
                ? `${instructions}\n\n${budgetInstruction}`
                : instructions) + pronunciationInstructions(words),
            delegation: { type: "client" },
            store: false,
            audio: { output: { voice } },
          },
          transport: { type: "webrtc", sdp },
        }),
      });
      if (!upstream.ok) {
        await upstream.body?.cancel();
        return respond(
          "Live session creation failed. No automatic retry was made.",
          502,
          { "x-voice-upstream-status": String(upstream.status) },
        );
      }
      const answer: unknown = await upstream.json();
      if (
        typeof answer !== "object" ||
        answer === null ||
        !("session" in answer) ||
        !("transport" in answer)
      )
        throw new Error("Invalid answer");
      const { session, transport } = answer;
      if (
        typeof session !== "object" ||
        session === null ||
        !("id" in session) ||
        typeof session.id !== "string" ||
        typeof transport !== "object" ||
        transport === null ||
        !("type" in transport) ||
        transport.type !== "webrtc" ||
        !("sdp" in transport) ||
        typeof transport.sdp !== "string" ||
        !transport.sdp.trimStart().startsWith("v=0")
      )
        throw new Error("Invalid answer");
      return Response.json(
        { sessionId: session.id, sdp: transport.sdp },
        { status: 201, headers: { "cache-control": "no-store" } },
      );
    } catch {
      return respond(
        "Live connection failed. The remote session outcome may be unknown; no automatic retry was made.",
        502,
      );
    }
  };
