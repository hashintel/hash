/** @vitest-environment jsdom */
import { waitFor } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { selectCanonicalSpeech } from "../../../voice/live/canonical-speech";
import { RealtimeBrunchBridge } from "../../../voice/realtime/realtime-brunch-bridge";
import { submitVoiceInputWithAdmission } from "./voice-interview-control";

import type { PetrinautAiMessage } from "../../../hosts/petrinaut/chat-message";
import type { CanonicalSpeechSegment } from "../../../voice/live/canonical-speech";
import type { OpenAIRealtimeSessionEvent } from "../../../voice/realtime/openai-realtime-session";
import type { RealtimeBrunchBridgeEvent } from "../../../voice/realtime/realtime-brunch-bridge";
import type { PetrinautAiVoiceModeContext } from "../../../voice/session/voice-mode";

const hosts: Array<() => void> = [];
afterEach(() => {
  for (const close of hosts.splice(0)) close();
  vi.restoreAllMocks();
});

// oxlint-disable-next-line vitest/no-disabled-tests
describe.skip("voice browser-tool settlement (suspended while Voice is unavailable)", () => {
  test.each([
    { preamble: false, outcome: "invalid-input" as const },
    { preamble: false, outcome: "withheld" as const },
    { preamble: true, outcome: "withheld" as const },
  ])(
    "settles the Voice browser-tool path ($outcome, preamble: $preamble)",
    async ({ preamble, outcome }) => {
      let emitInput: ((event: OpenAIRealtimeSessionEvent) => void) | undefined;
      const events: RealtimeBrunchBridgeEvent[] = [];
      const speakCanonical =
        vi.fn<(segments: CanonicalSpeechSegment[]) => void>();
      const admitted = new Map<string, string>();
      const admissionListeners = new Map<
        string,
        Set<(submissionId: string) => void>
      >();
      const responseSubmissions = new Map<string, string[]>();
      const send = vi.fn(async (messageId: string) => {
        const submissionId = `submission-${send.mock.calls.length}`;
        admitted.set(messageId, submissionId);
        for (const listener of admissionListeners.get(messageId) ?? []) {
          listener(submissionId);
        }
        return submissionId;
      });

      const bridge = new RealtimeBrunchBridge({
        readSelection: () => [],
        session: {
          speakCanonical,
          subscribe: (listener) => {
            emitInput = listener;
            return () => {};
          },
        },
        submitInterviewAnswer: async (input) =>
          submitVoiceInputWithAdmission({
            input,
            submitVoiceInput: async ({ id }) => {
              const messageId = id ?? "voice-message-1";
              await send(messageId);
              return { kind: "message" as const, messageId };
            },
            resolveInputSubmission: (messageId) => admitted.get(messageId),
            subscribeToAdmission: (target, listener) => {
              const key = target.messageId;
              const set = admissionListeners.get(key) ?? new Set();
              set.add(listener);
              admissionListeners.set(key, set);
              return () => {
                set.delete(listener);
              };
            },
            subscribeToAdmissionFailure: () => () => {},
          }),
      });
      hosts.push(() => bridge.stop());
      bridge.subscribe((event) => events.push(event));

      const updateVoice = (
        status: PetrinautAiVoiceModeContext["status"],
        messages: PetrinautAiMessage[],
        stopped?: boolean,
      ) => {
        bridge.updateChat({
          canAcceptInterviewAnswer: status === "ready",
          status,
          stopped,
          canonicalSegments: selectCanonicalSpeech(messages).segments.map(
            (segment) => ({
              ...segment,
              submissionIds: responseSubmissions.get(segment.messageId),
            }),
          ),
        });
      };

      const preambleMessage: PetrinautAiMessage = {
        id: "assistant",
        role: "assistant",
        parts: preamble
          ? [{ type: "text" as const, text: "Checking the guide." }]
          : [],
      };

      bridge.start(1);
      updateVoice("ready", []);
      emitInput?.({
        type: "completed",
        key: { connectionEpoch: 1, contentIndex: 0, itemId: "spoken-input" },
        text: "Read the guide.",
      });
      await waitFor(() => expect(send).toHaveBeenCalledOnce());

      const submissionId = "submission-1";
      responseSubmissions.set("assistant", [submissionId]);
      bridge.notifyResponseMessageStarted({
        messageId: "assistant",
        position: { batch: 1, index: 0 },
        submissionId,
      });
      updateVoice("streaming", [preambleMessage]);

      if (outcome === "invalid-input") {
        updateVoice("error", [preambleMessage]);
        await waitFor(() =>
          expect(events).toContainEqual(
            expect.objectContaining({
              type: "error",
              code: "interview-response",
            }),
          ),
        );
        expect(send).toHaveBeenCalledOnce();
        expect(speakCanonical).not.toHaveBeenCalled();
        return;
      }

      bridge.cancelPendingSpeech();
      bridge.completeTurnHandoff();
      bridge.notifyResponseMessageCompleted({
        messageId: "assistant",
        position: { batch: 1, index: 1 },
        submissionId,
      });
      updateVoice("ready", [preambleMessage], true);
      await waitFor(() =>
        expect(events).toContainEqual(
          expect.objectContaining({
            type: "submission-stopped",
            outcome: "withheld",
          }),
        ),
      );
      // A later render must not resurrect prose committed after cancellation.
      updateVoice("ready", [preambleMessage], true);
      expect(send).toHaveBeenCalledOnce();
      expect(speakCanonical).not.toHaveBeenCalled();
    },
  );
});
