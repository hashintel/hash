// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { VoiceMediationHistory } from "../../../voice/history/voice-mediation-history";
import { createLiveConversation } from "../../../voice/live/live-conversation";
import {
  LIVE_VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
  loadOpenAIVoiceConfig,
  VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
  VoiceInterviewControl,
} from "../session/voice-interview-control";

import type { ToolApprovalState } from "../../../tools/approval-policy";
import type { VoiceAdmissionTarget } from "../../../voice/realtime/realtime-brunch-bridge";
import type { PetrinautAiVoiceModeContext } from "../../../voice/session/voice-mode";
import type { FlueConversationState } from "@flue/sdk";
import type {
  FlueChatResponseMessageCompletedEvent,
  FlueChatResponseMessageStartedEvent,
} from "@local/flue-aisdk-transport";

const liveConversationMocks = vi.hoisted(() => ({
  setMicrophoneMuted: vi.fn(),
  setSpeakerMuted: vi.fn(),
  setSpeakerVolume: vi.fn(),
  stop: vi.fn(async () => {}),
}));

vi.mock("../../../voice/live/live-conversation", () => ({
  createLiveConversation: vi.fn(() => ({
    retryPlayback: vi.fn(async () => {}),
    start: vi.fn(async () => {}),
    stop: liveConversationMocks.stop,
    appendCommentary: vi.fn(() => true),
    appendProgress: vi.fn(() => true),
    appendInstructions: vi.fn(() => true),
    appendThinking: vi.fn(() => true),
    speechPending: vi.fn(() => true),
    setInterviewBudgetLevel: vi.fn(),
    setMicrophoneMuted: liveConversationMocks.setMicrophoneMuted,
    setSpeakerMuted: liveConversationMocks.setSpeakerMuted,
    setSpeakerVolume: liveConversationMocks.setSpeakerVolume,
  })),
}));
beforeEach(() => {
  const values = new Map<string, string>();
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      clear: () => values.clear(),
      getItem: (key: string) => values.get(key) ?? null,
      key: (index: number) => [...values.keys()][index] ?? null,
      get length() {
        return values.size;
      },
      removeItem: (key: string) => values.delete(key),
      setItem: (key: string, value: string) => values.set(key, value),
    } satisfies Storage,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const context = (): PetrinautAiVoiceModeContext => ({
  conversationId: "standalone",
  messages: [],
  status: "ready",
  canAcceptVoiceInput: true,
  inputMode: "voice",
  isPanelOpen: true,
  readSelection: () => ({ items: [], labels: [] }),
  stop: vi.fn(async () => {}),
  submitText: vi.fn(),
  submitVoiceInput: vi.fn(),
  registerVoiceModeControls: vi.fn(() => () => {}),
  registerVoiceModeSessionControls: vi.fn(() => () => {}),
  reportVoiceSessionState: vi.fn(),
  setInputMode: vi.fn(),
  setVoiceActive: vi.fn(),
});
const config = {
  available: true as const,
  provider: "live" as const,
  connectionTimeoutMs: 15_000,
};
const createTestVoiceObserver = () => {
  const inputSubmissions = new Map<string, string>();
  const responseSubmissions = new Map<string, string[]>();
  const admissionListeners = new Map<string, Set<(id: string) => void>>();
  const startedListeners = new Set<
    (event: FlueChatResponseMessageStartedEvent) => void
  >();
  const completedListeners = new Set<
    (event: FlueChatResponseMessageCompletedEvent) => void
  >();
  const stopListeners = new Set<() => void>();

  return {
    admitInput: (messageId: string, submissionId: string) => {
      inputSubmissions.set(messageId, submissionId);
      for (const listener of admissionListeners.get(messageId) ?? []) {
        listener(submissionId);
      }
    },
    emitResponseStarted: (
      event: FlueChatResponseMessageStartedEvent,
      trackResponse = true,
    ) => {
      if (trackResponse) {
        const list = responseSubmissions.get(event.messageId) ?? [];
        if (!list.includes(event.submissionId)) list.push(event.submissionId);
        responseSubmissions.set(event.messageId, list);
      }
      for (const listener of startedListeners) listener(event);
    },
    emitResponseCompleted: (event: FlueChatResponseMessageCompletedEvent) => {
      for (const listener of completedListeners) listener(event);
    },
    emitStopRequested: () => {
      for (const listener of stopListeners) listener();
    },
    resolveInputSubmission: (messageId: string) =>
      inputSubmissions.get(messageId),
    resolveResponseSubmission: (messageId: string) =>
      responseSubmissions.get(messageId),
    subscribeToAdmission: (
      target: VoiceAdmissionTarget,
      listener: (id: string) => void,
    ) => {
      const key = target.messageId;
      const set = admissionListeners.get(key) ?? new Set();
      set.add(listener);
      admissionListeners.set(key, set);
      return () => {
        set.delete(listener);
      };
    },
    subscribeToAdmissionFailure: () => () => {},
    subscribeToResponseMessageStarted: (
      listener: (event: FlueChatResponseMessageStartedEvent) => void,
    ) => {
      startedListeners.add(listener);
      return () => {
        startedListeners.delete(listener);
      };
    },
    subscribeToResponseMessageCompleted: (
      listener: (event: FlueChatResponseMessageCompletedEvent) => void,
    ) => {
      completedListeners.add(listener);
      return () => {
        completedListeners.delete(listener);
      };
    },
    subscribeToStopRequested: (listener: () => void) => {
      stopListeners.add(listener);
      return () => {
        stopListeners.delete(listener);
      };
    },
  };
};

// oxlint-disable-next-line vitest/no-disabled-tests
describe.skip("live conversation control (suspended while Voice is unavailable)", () => {
  test("checks the Live microphone locally, releases tracks and never starts a session", async () => {
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(async () => ({
      getTracks: () => [{ stop: stopTrack }],
    }));
    const previous = Object.getOwnPropertyDescriptor(navigator, "mediaDevices");
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia },
    });
    try {
      render(<VoiceInterviewControl {...context()} config={config} />);
      fireEvent.click(
        await screen.findByRole("button", { name: "Test microphone" }),
      );
      await screen.findByText("Microphone ready. No audio was sent.");
      expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
      expect(stopTrack).toHaveBeenCalledOnce();
      expect(createLiveConversation).not.toHaveBeenCalled();
      expect(
        screen.getByRole("checkbox").getAttribute("aria-checked"),
      ).not.toBe("true");
    } finally {
      if (previous) Object.defineProperty(navigator, "mediaDevices", previous);
      else Reflect.deleteProperty(navigator, "mediaDevices");
    }
  });

  const start = async () => {
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen
          .getByRole("button", { name: "Start voice" })
          .hasAttribute("disabled"),
      ).toBe(false),
    );
    fireEvent.click(screen.getByRole("button", { name: "Start voice" }));
  };

  test.each(["log", undefined] as const)(
    "wires judgment mode %s without waiting for it to submit",
    async (utteranceJudgment) => {
      const pending = Promise.withResolvers<Response>();
      const fetch = vi.fn<typeof globalThis.fetch>(async (url) =>
        url === "/api/voice/utterance-judgment"
          ? pending.promise
          : Response.json({ fields: {} }),
      );
      vi.stubGlobal("fetch", fetch);
      const judgmentCalls = () =>
        fetch.mock.calls.filter(
          ([url]) => url === "/api/voice/utterance-judgment",
        );
      const debug = vi.spyOn(console, "debug").mockImplementation(() => {});
      window.localStorage.setItem(
        LIVE_VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
        "acknowledged",
      );
      const props = context();
      vi.mocked(props.submitVoiceInput).mockResolvedValue({
        kind: "message",
        messageId: "one",
      });
      try {
        render(
          <VoiceInterviewControl
            {...props}
            config={{ ...config, utteranceJudgment }}
            resolveInputSubmission={() => "root"}
          />,
        );
        const onInput = vi.mocked(createLiveConversation).mock.calls[0]![2];
        act(() =>
          onInput({
            id: "one",
            text: "PRIVATE OKAY",
            startedDuringOutput: false,
            selection: [],
          }),
        );
        await waitFor(() =>
          expect(props.submitVoiceInput).toHaveBeenCalledOnce(),
        );
        expect(judgmentCalls()).toHaveLength(
          utteranceJudgment === "log" ? 1 : 0,
        );
        if (utteranceJudgment === "log") {
          expect(judgmentCalls()[0]?.[1]?.body).toBe(
            JSON.stringify({
              transcript: "PRIVATE OKAY",
              offeredBrunchText: null,
            }),
          );
        }
        pending.resolve(
          Response.json({
            contribution: "social_or_backchannel",
            confidence: 0.94,
          }),
        );
        await act(async () => {
          await pending.promise;
        });
        expect(props.submitVoiceInput).toHaveBeenCalledOnce();
        expect(JSON.stringify(debug.mock.calls)).not.toContain("PRIVATE");
      } finally {
        pending.resolve(Response.json({}));
        debug.mockRestore();
      }
    },
  );
  test("streams a display-only user bubble, then prepares and admits only corrected final text", async () => {
    let resolveBrief!: (response: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            resolveBrief = resolve;
          }),
      ),
    );
    const props = context();
    props.submitVoiceInput = vi.fn<
      PetrinautAiVoiceModeContext["submitVoiceInput"]
    >(async () => ({
      kind: "message",
      messageId: "final",
    }));
    const history = new VoiceMediationHistory("standalone");
    const { unmount } = render(
      <VoiceInterviewControl
        {...props}
        mediationHistory={history}
        config={config}
      />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    act(() => {
      call[6]?.started();
      call[6]?.input({
        id: "partial",
        text: "Compare four",
        startMs: 100,
        endMs: 300,
      });
    });
    expect(history.project([])[0]?.parts).toEqual([
      { type: "text", text: "Compare four", state: "streaming" },
    ]);
    expect(props.submitVoiceInput).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    act(() =>
      call[2]({
        id: "final",
        text: "Compare seven agents",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    expect(history.project([])).toHaveLength(1);
    expect(history.project([])[0]?.parts).toEqual([
      { type: "text", text: "Compare seven agents" },
      { type: "data-brief", data: { fields: {}, state: "streaming" } },
    ]);
    expect(fetch).toHaveBeenCalledWith(
      "/api/voice/mediation",
      expect.objectContaining({
        body: JSON.stringify({ kind: "brief", text: "Compare seven agents" }),
      }),
    );
    expect(props.submitVoiceInput).not.toHaveBeenCalled();
    await act(async () =>
      resolveBrief(
        new Response(
          JSON.stringify({
            fields: { decide: "seven agents", stillOpen: "runs" },
          }),
          { status: 200 },
        ),
      ),
    );
    await waitFor(() => expect(props.submitVoiceInput).toHaveBeenCalledOnce());
    const submitted = vi.mocked(props.submitVoiceInput).mock.calls[0]?.[0];
    expect(submitted?.id).toBe("final");
    expect(submitted?.text).toContain('"utterance":"Compare seven agents"');
    expect(submitted?.text).not.toContain("Compare four");
    expect(submitted?.text).not.toContain("Still open");
    act(() =>
      call[6]?.input({ id: "late", text: "wrong", startMs: 300, endMs: 400 }),
    );
    expect(
      history
        .project([])
        .some((message) =>
          message.parts.some((part) => "text" in part && part.text === "wrong"),
        ),
    ).toBe(false);
    unmount();
    act(() =>
      call[6]?.input({ id: "closed", text: "ghost", startMs: 500, endMs: 600 }),
    );
    expect(
      history
        .project([])
        .some((message) =>
          message.parts.some((part) => "text" in part && part.text === "ghost"),
        ),
    ).toBe(false);
  });

  test("writes Live previews and briefs to the current conversation's history after a switch", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const props = context();
    const first = new VoiceMediationHistory("first");
    const second = new VoiceMediationHistory("second");
    const { rerender } = render(
      <VoiceInterviewControl
        {...props}
        mediationHistory={first}
        config={config}
      />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    rerender(
      <VoiceInterviewControl
        {...props}
        mediationHistory={second}
        config={config}
      />,
    );
    act(() => {
      call[6]?.started();
      call[6]?.input({
        id: "preview",
        text: "Compare four",
        startMs: 100,
        endMs: 300,
      });
    });
    expect(second.project([])[0]?.parts).toEqual([
      { type: "text", text: "Compare four", state: "streaming" },
    ]);
    act(() =>
      call[2]({
        id: "final",
        text: "Compare seven agents",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    expect(second.project([]).map((message) => message.id)).toEqual(["final"]);
    expect(first.project([])).toEqual([]);
  });

  const renderSwitchingLive = async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const props = context();
    const first = new VoiceMediationHistory("first");
    const second = new VoiceMediationHistory("second");
    const { rerender } = render(
      <VoiceInterviewControl
        {...props}
        mediationHistory={first}
        config={config}
      />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    act(() => {
      call[6]?.started();
      call[6]?.input({ id: "one", text: "Compare", startMs: 100, endMs: 300 });
    });
    const switchConversation = () =>
      rerender(
        <VoiceInterviewControl
          {...props}
          mediationHistory={second}
          config={config}
        />,
      );
    return { call, first, second, switchConversation };
  };

  test("captions a Live turn in the history it began in after a switch", async () => {
    const { call, first, second, switchConversation } =
      await renderSwitchingLive();
    act(() =>
      call[2]({
        id: "final",
        text: "Compare seven agents",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    switchConversation();

    act(() =>
      call[6]?.output({
        id: "reply",
        text: "I'll compare those.",
        startMs: 400,
        endMs: 600,
      }),
    );
    expect(
      first.project([]).find((message) => message.id === "voice-reply:final")
        ?.parts,
    ).toEqual([
      {
        type: "data-voiceAgentReply",
        data: { text: "I'll compare those.", state: "streaming" },
      },
    ]);
    expect(second.project([])).toEqual([]);
  });

  test("progress accepted after the person speaks again does not hide the new reply", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const props = context();
    const history = new VoiceMediationHistory("standalone");
    render(
      <VoiceInterviewControl
        {...props}
        mediationHistory={history}
        config={config}
      />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    const progress = {
      eventId: "progress",
      kind: "commentary" as const,
      delegationId: null,
      progress: true as const,
    };
    act(() => {
      call[6]?.started();
      call[6]?.input({
        id: "one",
        text: "Compare four",
        startMs: 100,
        endMs: 300,
      });
      call[2]({
        id: "first",
        text: "Compare four",
        startedDuringOutput: false,
        selection: [],
      });
      call[4]({ ...progress, status: "unknown" });
      call[6]?.started();
      call[6]?.input({
        id: "two",
        text: "Make it seven",
        startMs: 1000,
        endMs: 1200,
      });
      call[2]({
        id: "second",
        text: "Make it seven",
        startedDuringOutput: false,
        selection: [],
      });
      call[4]({ ...progress, status: "accepted", startMs: 1300 });
      call[6]?.output({
        id: "reply",
        text: "Seven it is.",
        startMs: 1400,
        endMs: 1600,
      });
    });
    expect(
      history.project([]).find((message) => message.id === "voice-reply:second")
        ?.parts,
    ).toEqual([
      {
        type: "data-voiceAgentReply",
        data: { text: "Seven it is.", state: "streaming" },
      },
    ]);
  });

  test("closing the panel ends a Live session, so reopening it reads the current words", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const props = context();
    const first = () => [{ spelling: "RelayDesk" }];
    const next = () => [{ spelling: "Bay Three" }];
    const view = render(
      <VoiceInterviewControl {...props} config={config} readWords={first} />,
    );
    await start();
    const sessions = vi.mocked(createLiveConversation).mock.calls.length;
    const firstSession = vi.mocked(createLiveConversation).mock.lastCall!;
    expect(firstSession[8]?.()).toEqual([{ spelling: "RelayDesk" }]);
    view.rerender(
      <VoiceInterviewControl
        {...props}
        isPanelOpen={false}
        config={config}
        readWords={next}
      />,
    );
    act(() => firstSession[0]({ phase: "ended", message: null }));
    view.rerender(
      <VoiceInterviewControl {...props} config={config} readWords={next} />,
    );
    await waitFor(() =>
      expect(vi.mocked(createLiveConversation).mock.calls).toHaveLength(
        sessions + 1,
      ),
    );
    expect(vi.mocked(createLiveConversation).mock.lastCall![8]?.()).toEqual([
      { spelling: "Bay Three" },
    ]);
  });

  test("retires a Live preview from the history it began in after a switch", async () => {
    const { call, first, second, switchConversation } =
      await renderSwitchingLive();
    switchConversation();

    act(() => call[6]?.closed());
    expect(first.project([])).toEqual([]);
    expect(second.project([])).toEqual([]);
  });

  test("a delayed superseded final never replaces the newer Live input preview", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );
    const props = context();
    const history = new VoiceMediationHistory("standalone");
    render(
      <VoiceInterviewControl
        {...props}
        mediationHistory={history}
        config={config}
      />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    act(() => {
      call[6]?.started();
      call[6]?.input({ id: "old", text: "four", startMs: 100, endMs: 200 });
      call[6]?.started();
      call[6]?.input({
        id: "current",
        text: "seven",
        startMs: 1000,
        endMs: 1200,
      });
    });
    const preview = history.project([])[0];
    expect(preview?.parts).toEqual([
      { type: "text", text: "seven", state: "streaming" },
    ]);
    act(() =>
      call[2]({
        id: "old-final",
        text: "Four agents",
        superseded: true,
        startedDuringOutput: false,
        selection: [],
      }),
    );
    expect(
      history.project([]).find((message) => message.id === preview?.id),
    ).toEqual(preview);
    expect(props.submitVoiceInput).not.toHaveBeenCalled();
    act(() => call[6]?.closed());
    expect(
      history.project([]).some((message) => message.id === preview?.id),
    ).toBe(false);
    act(() =>
      call[6]?.input({
        id: "after-close",
        text: "ghost",
        startMs: 1300,
        endMs: 1400,
      }),
    );
    expect(
      history
        .project([])
        .some((message) => message.id.startsWith("voice-preview:")),
    ).toBe(false);
  });

  test("starts Live directly after the voice disclosure is acknowledged", () => {
    window.localStorage.setItem(
      LIVE_VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
      "acknowledged",
    );

    render(<VoiceInterviewControl {...context()} config={config} />);

    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(createLiveConversation).toHaveBeenCalledOnce();
  });

  test("does not reuse the Realtime voice disclosure acknowledgement", () => {
    window.localStorage.setItem(
      VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
      "acknowledged",
    );

    render(<VoiceInterviewControl {...context()} config={config} />);

    expect(
      screen.getByRole("region", { name: "Voice mode consent" }),
    ).toBeTruthy();
    expect(createLiveConversation).not.toHaveBeenCalled();
  });

  test("requires renewed consent to save finalized spoken words beyond the browser", () => {
    window.localStorage.setItem(
      "petrinaut:live-voice-interview-disclosure:v2",
      "acknowledged",
    );
    render(<VoiceInterviewControl {...context()} config={config} />);
    expect(
      screen.getByRole("region", { name: "Voice mode consent" }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        /Your transcribed words, the request sent to the assistant and its answer are saved/,
      ),
    ).toBeTruthy();
    expect(
      screen.getByRole("checkbox", {
        name: "I understand how voice data is handled.",
      }),
    ).toBeTruthy();
    expect(createLiveConversation).not.toHaveBeenCalled();
  });

  test("starts acknowledged Live after the previous session finishes stopping", () => {
    window.localStorage.setItem(
      LIVE_VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY,
      "acknowledged",
    );
    const props = context();
    const { rerender } = render(
      <VoiceInterviewControl {...props} config={config} />,
    );
    expect(createLiveConversation).toHaveBeenCalledOnce();
    const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];
    act(() => onState({ phase: "connected", message: null }));
    rerender(
      <VoiceInterviewControl {...props} inputMode="text" config={config} />,
    );
    act(() => onState({ phase: "stopping", message: null }));

    rerender(<VoiceInterviewControl {...props} config={config} />);

    expect(
      screen.queryByRole("region", { name: "Voice mode retry" }),
    ).toBeNull();
    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "connecting" }),
    );
    expect(createLiveConversation).toHaveBeenCalledOnce();
    act(() =>
      onState({
        phase: "ended",
        message: "Microphone and playback stopped.",
      }),
    );
    expect(createLiveConversation).toHaveBeenCalledTimes(2);
  });

  test("records the voice disclosure acknowledgement when Live starts", async () => {
    render(<VoiceInterviewControl {...context()} config={config} />);

    expect(
      window.localStorage.getItem(VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY),
    ).toBeNull();
    await start();
    expect(
      window.localStorage.getItem(LIVE_VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY),
    ).toBe("acknowledged");
    expect(
      window.localStorage.getItem(VOICE_INTERVIEW_DISCLOSURE_STORAGE_KEY),
    ).toBeNull();
  });

  test("retries an acknowledged Live failure without requesting consent again", async () => {
    render(<VoiceInterviewControl {...context()} config={config} />);
    await start();
    const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];

    act(() =>
      onState({
        phase: "error",
        message: "Live media connection ended.",
      }),
    );

    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: "Voice mode retry" }),
    ).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByText("Voice disconnected")).toBeTruthy();
    expect(screen.getByText("Try again, or continue in chat.")).toBeTruthy();
    const details = screen
      .getByText("Live media connection ended.")
      .closest("details");
    expect(details).not.toBeNull();
    expect(details?.open).toBe(false);
    expect(screen.getByText("Technical details")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Back to chat" })).toBeTruthy();

    fireEvent.click(screen.getByRole("button", { name: "Retry voice" }));

    expect(createLiveConversation).toHaveBeenCalledTimes(2);
  });

  test("starts only one Live session when Start is activated twice", async () => {
    render(<VoiceInterviewControl {...context()} config={config} />);
    fireEvent.click(screen.getByRole("checkbox"));
    const startButton = await screen.findByRole("button", {
      name: "Start voice",
    });
    await waitFor(() =>
      expect(startButton.hasAttribute("disabled")).toBe(false),
    );
    act(() => {
      startButton.click();
      startButton.click();
    });
    expect(createLiveConversation).toHaveBeenCalledOnce();
  });

  test("Cancel leaves consent without starting a provider session", () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    fireEvent.click(screen.getByRole("checkbox"));
    expect(createLiveConversation).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(props.setInputMode).toHaveBeenCalledWith("text");
    expect(createLiveConversation).not.toHaveBeenCalled();
  });

  test.each(["submitted", "streaming"] as const)(
    "maps Brunch %s to thinking without replacing playback or connection status",
    async (status) => {
      const props = context();
      const { rerender } = render(
        <VoiceInterviewControl {...props} config={config} />,
      );
      await start();
      const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];
      act(() => onState({ phase: "connected", message: null }));

      // A composer update must change the dock without another audio event.
      rerender(
        <VoiceInterviewControl {...props} config={config} status={status} />,
      );
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "thinking" }),
      );
      act(() =>
        onState({
          phase: "connected",
          message: null,
          activity: { microphoneLevel: 0.2, outputActive: true },
        }),
      );
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "speaking" }),
      );
      act(() =>
        onState({
          phase: "connected",
          message: null,
          activity: { microphoneLevel: 0.2, outputActive: false },
        }),
      );
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "thinking" }),
      );
      rerender(
        <VoiceInterviewControl
          {...props}
          config={config}
          canAcceptVoiceInput={false}
        />,
      );
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "listening" }),
      );
      rerender(
        <VoiceInterviewControl
          {...props}
          config={config}
          status={status}
          stopped
        />,
      );
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "listening" }),
      );
      expect(liveConversationMocks.stop).not.toHaveBeenCalled();
      rerender(
        <VoiceInterviewControl {...props} config={config} status={status} />,
      );
      act(() => onState({ phase: "connecting", message: null }));
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "connecting" }),
      );
      act(() => onState({ phase: "error", message: "Connection lost" }));
      expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
        expect.objectContaining({ phase: "error" }),
      );
    },
  );

  test("reuses setup and reports failure to the host dock and notification surface", async () => {
    const props = context();
    const audioSettings: unknown = expect.objectContaining({
      voice: "marin",
      activeVoice: "marin",
      devices: expect.objectContaining({
        microphoneId: "",
        speakerId: "",
      }) as unknown,
    });
    render(<VoiceInterviewControl {...props} config={config} />);
    expect(
      screen.getByRole("region", { name: "Voice mode consent" }),
    ).toBeTruthy();
    expect(screen.getByText("Start a voice conversation")).toBeTruthy();
    expect(
      screen.getByText(/OpenAI processes your microphone audio/),
    ).toBeTruthy();
    expect(screen.queryByText(/experimental|best-effort/i)).toBeNull();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Start voice" })
        .hasAttribute("disabled"),
    ).toBe(true);
    expect(createLiveConversation).not.toHaveBeenCalled();
    await start();
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "connecting",
        notice: null,
        warningMessage: null,
      }),
    );
    const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];
    act(() => onState({ phase: "connected", message: null }));
    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith({
      audioSettings,
      phase: "listening",
      microphoneLevel: 0,
      microphoneMuted: false,
      speakerMuted: false,
      speakerVolume: 1,
      errorMessage: null,
      notice: null,
      warningMessage: null,
    });
    act(() =>
      onState({
        phase: "connected",
        message: null,
        activity: {
          microphoneLevel: 0.24,
          outputActive: true,
        },
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "speaking",
        microphoneLevel: 0.24,
        microphoneMuted: false,
      }),
    );
    act(() => onState({ phase: "connecting", message: null }));
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "connecting", microphoneLevel: 0 }),
    );
    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(createLiveConversation).toHaveBeenCalledOnce();
    act(() =>
      onState({
        phase: "connected",
        message: null,
        activity: {
          microphoneLevel: 0.12,
          outputActive: false,
        },
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "listening",
        microphoneLevel: 0.12,
      }),
    );
    const playbackNotice = "Audio blocked. Select Play to listen.";
    act(() =>
      onState({
        phase: "connected",
        message: playbackNotice,
        playbackBlocked: true,
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith({
      audioSettings,
      canRetryPlayback: true,
      phase: "listening",
      microphoneLevel: 0,
      microphoneMuted: false,
      errorMessage: null,
      notice: playbackNotice,
      speakerMuted: false,
      speakerVolume: 1,
      warningMessage: null,
    });
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];
    expect(props.registerVoiceModeControls).not.toHaveBeenCalled();
    expect(Object.keys(controls).sort()).toEqual([
      "audioSettings",
      "end",
      "pause",
      "retryPlayback",
      "setMicrophoneMuted",
      "setSpeakerMuted",
      "setSpeakerVolume",
    ]);
    controls.retryPlayback?.();
    const liveSession = vi.mocked(createLiveConversation).mock.results[0]!
      .value as ReturnType<typeof createLiveConversation>;
    expect(liveSession.retryPlayback).toHaveBeenCalledOnce();
    const connectionError =
      "live session request failed (HTTP 502, provider HTTP 401).";
    act(() =>
      onState({
        phase: "error",
        message: connectionError,
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith({
      audioSettings,
      phase: "error",
      errorMessage: connectionError,
      microphoneLevel: 0,
      microphoneMuted: true,
      notice: null,
      speakerMuted: false,
      speakerVolume: 1,
      warningMessage: null,
    });
    expect(screen.getByText(connectionError)).toBeTruthy();
    expect(
      screen
        .getByRole("button", { name: "Retry voice" })
        .hasAttribute("disabled"),
    ).toBe(false);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(createLiveConversation).toHaveBeenCalledOnce();
  });

  test("registers truthful microphone and speaker controls for the same Live session", async () => {
    const props = context();
    const { rerender } = render(
      <VoiceInterviewControl {...props} config={config} />,
    );
    await start();
    const onState = vi.mocked(createLiveConversation).mock.lastCall![0];
    act(() =>
      onState({
        phase: "connected",
        message: null,
        activity: { microphoneLevel: 0.42, outputActive: false },
      }),
    );
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];

    act(() => controls.setMicrophoneMuted?.(true));
    expect(liveConversationMocks.setMicrophoneMuted).toHaveBeenCalledWith(true);
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        microphoneLevel: 0,
        microphoneMuted: true,
        phase: "muted",
      }),
    );

    act(() =>
      onState({
        phase: "connected",
        message: null,
        activity: { microphoneLevel: 0.8, outputActive: true },
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        microphoneLevel: 0,
        microphoneMuted: true,
        phase: "speaking",
      }),
    );

    act(() => controls.setSpeakerMuted?.(true));
    act(() => controls.setSpeakerVolume?.(0));
    expect(liveConversationMocks.setSpeakerMuted).toHaveBeenCalledWith(true);
    expect(liveConversationMocks.setSpeakerVolume).toHaveBeenCalledWith(0);
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "speaking",
        speakerMuted: true,
        speakerVolume: 0,
      }),
    );

    act(() =>
      onState({
        phase: "connected",
        message: null,
        activity: { microphoneLevel: 0.8, outputActive: false },
      }),
    );
    rerender(
      <VoiceInterviewControl {...props} config={config} status="streaming" />,
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        microphoneMuted: true,
        phase: "thinking",
        speakerMuted: true,
        speakerVolume: 0,
      }),
    );

    act(() => controls.setMicrophoneMuted?.(false));
    expect(liveConversationMocks.setMicrophoneMuted).toHaveBeenLastCalledWith(
      false,
    );
  });

  test("ignores media controls without a usable Live session", async () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];

    act(() => {
      controls.setMicrophoneMuted?.(true);
      controls.setSpeakerMuted?.(true);
      controls.setSpeakerVolume?.(0.4);
    });

    expect(liveConversationMocks.setMicrophoneMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerVolume).not.toHaveBeenCalled();

    await start();
    const onState = vi.mocked(createLiveConversation).mock.lastCall![0];
    act(() => onState({ phase: "connected", message: null }));
    act(() =>
      onState({
        phase: "error",
        message: "Live media connection ended.",
      }),
    );
    liveConversationMocks.setMicrophoneMuted.mockClear();
    liveConversationMocks.setSpeakerMuted.mockClear();
    liveConversationMocks.setSpeakerVolume.mockClear();
    vi.mocked(props.reportVoiceSessionState).mockClear();

    act(() => {
      controls.setMicrophoneMuted?.(true);
      controls.setSpeakerMuted?.(true);
      controls.setSpeakerVolume?.(0.4);
    });

    expect(liveConversationMocks.setMicrophoneMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerVolume).not.toHaveBeenCalled();
    expect(props.reportVoiceSessionState).not.toHaveBeenCalled();
  });

  test("caches speaker controls while a Live session is connecting", async () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    await start();
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];
    liveConversationMocks.setSpeakerMuted.mockClear();
    liveConversationMocks.setSpeakerVolume.mockClear();

    act(() => {
      controls.setSpeakerMuted?.(true);
      controls.setSpeakerVolume?.(0.4);
    });

    expect(
      liveConversationMocks.setSpeakerMuted,
    ).toHaveBeenCalledExactlyOnceWith(true);
    expect(
      liveConversationMocks.setSpeakerVolume,
    ).toHaveBeenCalledExactlyOnceWith(0.4);
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        phase: "connecting",
        speakerMuted: true,
        speakerVolume: 0.4,
      }),
    );
  });

  test("ignores media controls as soon as a Live session ends", async () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    await start();
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];
    const onState = vi.mocked(createLiveConversation).mock.lastCall![0];
    act(() => onState({ phase: "connected", message: null }));

    await act(() => controls.end());
    liveConversationMocks.setMicrophoneMuted.mockClear();
    liveConversationMocks.setSpeakerMuted.mockClear();
    liveConversationMocks.setSpeakerVolume.mockClear();
    vi.mocked(props.reportVoiceSessionState).mockClear();
    act(() => {
      controls.setMicrophoneMuted?.(true);
      controls.setSpeakerMuted?.(true);
      controls.setSpeakerVolume?.(0.4);
    });

    expect(liveConversationMocks.setMicrophoneMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerMuted).not.toHaveBeenCalled();
    expect(liveConversationMocks.setSpeakerVolume).not.toHaveBeenCalled();
    expect(props.reportVoiceSessionState).not.toHaveBeenCalled();
  });

  test("resets and applies audio defaults when a Live session restarts", async () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    await start();
    const firstOnState = vi.mocked(createLiveConversation).mock.calls[0]![0];
    act(() => firstOnState({ phase: "connected", message: null }));
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];

    act(() => controls.setMicrophoneMuted?.(true));
    act(() => controls.setSpeakerMuted?.(true));
    act(() => controls.setSpeakerVolume?.(0.25));
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        microphoneMuted: true,
        speakerMuted: true,
        speakerVolume: 0.25,
      }),
    );
    await act(() => controls.end());
    act(() =>
      firstOnState({
        phase: "ended",
        message: "Microphone and playback stopped.",
      }),
    );
    liveConversationMocks.setMicrophoneMuted.mockClear();
    liveConversationMocks.setSpeakerMuted.mockClear();
    liveConversationMocks.setSpeakerVolume.mockClear();

    fireEvent.click(screen.getByRole("button", { name: "Retry voice" }));

    expect(createLiveConversation).toHaveBeenCalledTimes(2);
    expect(
      liveConversationMocks.setMicrophoneMuted,
    ).toHaveBeenCalledExactlyOnceWith(false);
    expect(
      liveConversationMocks.setSpeakerMuted,
    ).toHaveBeenCalledExactlyOnceWith(false);
    expect(
      liveConversationMocks.setSpeakerVolume,
    ).toHaveBeenCalledExactlyOnceWith(1);
    const secondOnState = vi.mocked(createLiveConversation).mock.calls[1]![0];
    act(() => secondOnState({ phase: "connected", message: null }));
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        microphoneMuted: false,
        phase: "listening",
        speakerMuted: false,
        speakerVolume: 1,
      }),
    );
  });

  test("offers restart without showing consent after a Live session closes", async () => {
    render(<VoiceInterviewControl {...context()} config={config} />);
    await start();
    const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];
    act(() => onState({ phase: "connected", message: null }));
    const closureMessage =
      "Microphone and playback stopped. Live confirmed session closure.";
    act(() => onState({ phase: "ended", message: closureMessage }));

    expect(
      screen.queryByRole("region", { name: "Voice mode consent" }),
    ).toBeNull();
    expect(
      screen.getByRole("region", { name: "Voice mode retry" }),
    ).toBeTruthy();
    expect(screen.queryByText(closureMessage)).toBeNull();
  });

  test("pins provider, ends through host controls, and never submits or stops canonical work", async () => {
    const props = context();
    const subscribeToAdmission = vi.fn();
    const { rerender, unmount } = render(
      <VoiceInterviewControl
        {...props}
        config={config}
        subscribeToAdmission={subscribeToAdmission}
      />,
    );
    await start();
    const session = vi.mocked(createLiveConversation).mock.results[0]!
      .value as ReturnType<typeof createLiveConversation>;
    rerender(
      <VoiceInterviewControl
        {...props}
        config={{ ...config, provider: "realtime" }}
      />,
    );
    expect(session.start).toHaveBeenCalledOnce();
    if (!props.registerVoiceModeSessionControls)
      throw new Error("Session control registration was not provided");
    const controls = vi.mocked(props.registerVoiceModeSessionControls).mock
      .lastCall![0];
    await act(() => controls.end());
    expect(session.stop).toHaveBeenCalled();
    expect(props.submitText).not.toHaveBeenCalled();
    expect(props.submitVoiceInput).not.toHaveBeenCalled();
    expect(props.stop).not.toHaveBeenCalled();
    expect(subscribeToAdmission).not.toHaveBeenCalled();
    rerender(
      <VoiceInterviewControl
        {...props}
        inputMode="text"
        config={{ ...config, provider: "realtime" }}
      />,
    );
    // The next start must use Realtime's separate disclosure, without restarting Live.
    rerender(
      <VoiceInterviewControl
        {...props}
        config={{ ...config, provider: "realtime" }}
      />,
    );
    expect(createLiveConversation).toHaveBeenCalledOnce();
    expect(
      screen.getByText(
        "OpenAI processes your audio and speaks the interviewer’s questions. Your transcribed answers are saved; audio isn’t.",
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Start voice" })).toBeTruthy();
    unmount();
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(null);
  });

  test("closing the panel ends Live; reopening cannot restart it; stale callbacks cannot reset the next conversation", async () => {
    const props = context();
    const { rerender, unmount } = render(
      <VoiceInterviewControl {...props} config={config} />,
    );
    await start();
    const session = vi.mocked(createLiveConversation).mock.results[0]!
      .value as ReturnType<typeof createLiveConversation>;
    const onState = vi.mocked(createLiveConversation).mock.calls[0]![0];
    rerender(
      <VoiceInterviewControl {...props} config={config} isPanelOpen={false} />,
    );
    await waitFor(() => expect(session.stop).toHaveBeenCalled());
    rerender(<VoiceInterviewControl {...props} config={config} />);
    expect(session.start).toHaveBeenCalledOnce();
    unmount();
    vi.mocked(props.setVoiceActive).mockClear();
    vi.mocked(props.reportVoiceSessionState).mockClear();
    onState({ phase: "ended", message: "Late close" });
    expect(props.setVoiceActive).not.toHaveBeenCalled();
    expect(props.reportVoiceSessionState).not.toHaveBeenCalled();
  });

  test.each(["live", "realtime", "live-experience"])(
    "validates provider config %s",
    async (provider) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () =>
        Response.json({ ...config, provider }),
      );
      expect(await loadOpenAIVoiceConfig(fetch)).toEqual(
        provider === "live-experience" ? null : { ...config, provider },
      );
    },
  );

  const mockMediation = () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (_url, options) => {
      if (typeof options?.body !== "string")
        throw new Error("Expected JSON body");
      const input = JSON.parse(options.body) as { kind: string };
      return Response.json(
        input.kind === "brief"
          ? {
              fields: {
                goal: "Seven reviewers, not four.",
                stillOpen: "arrivals",
              },
            }
          : { text: "Brunch has a question for you." },
      );
    });
    vi.stubGlobal("fetch", fetch);
    return fetch;
  };

  const offerSettledWrapUp = async () => {
    const fetch = mockMediation();
    const observer = createTestVoiceObserver();
    const history = new VoiceMediationHistory("test");
    const props = context();
    props.submitVoiceInput = vi.fn<
      PetrinautAiVoiceModeContext["submitVoiceInput"]
    >(async ({ id }) => {
      if (!id) throw new Error("Missing stable input identity");
      observer.admitInput(id, "root");
      return { kind: "message", messageId: id };
    });
    const wiring = {
      mediationHistory: history,
      resolveInputSubmission: observer.resolveInputSubmission,
      resolveResponseSubmission: observer.resolveResponseSubmission,
      subscribeToAdmission: observer.subscribeToAdmission,
      subscribeToAdmissionFailure: observer.subscribeToAdmissionFailure,
      subscribeToResponseMessageStarted:
        observer.subscribeToResponseMessageStarted,
      subscribeToResponseMessageCompleted:
        observer.subscribeToResponseMessageCompleted,
      subscribeToStopRequested: observer.subscribeToStopRequested,
    };
    const { rerender } = render(
      <VoiceInterviewControl {...props} {...wiring} config={config} />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    const session = vi.mocked(createLiveConversation).mock.results.at(-1)!
      .value as ReturnType<typeof createLiveConversation>;
    act(() => call[0]({ phase: "connected", message: null }));
    act(() => {
      call[6]?.started();
      call[6]?.input({
        id: "in",
        text: "Seven reviewers, not four.",
        startMs: 100,
        endMs: 200,
      });
      call[6]?.output({
        id: "ack",
        text: "I'll check. Do all",
        startMs: 300,
        endMs: 400,
      });
    });
    act(() => call[3]("delegation-1"));
    await act(async () =>
      call[2]({
        id: "utterance-1",
        text: "Seven reviewers, not four.",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    await waitFor(() => expect(props.submitVoiceInput).toHaveBeenCalledOnce());
    expect(vi.mocked(props.submitVoiceInput).mock.calls[0]?.[0].text).toContain(
      '"utterance":"Seven reviewers, not four."',
    );
    expect(
      vi.mocked(props.submitVoiceInput).mock.calls[0]?.[0].text,
    ).not.toContain("Still open");
    const response = {
      messageId: "answer",
      submissionId: "root",
      position: { batch: 1, index: 0 },
    };
    act(() => observer.emitResponseStarted(response));
    const messages: PetrinautAiVoiceModeContext["messages"] = [
      {
        id: "answer",
        role: "assistant",
        parts: [
          {
            type: "text",
            text: "Are all seven reviewers required?",
            state: "done",
          },
        ],
      },
    ];
    rerender(
      <VoiceInterviewControl
        {...props}
        {...wiring}
        messages={messages}
        status="streaming"
        config={config}
      />,
    );
    act(() =>
      observer.emitResponseCompleted({
        ...response,
        position: { batch: 2, index: 0 },
      }),
    );
    expect(session.appendCommentary).not.toHaveBeenCalled();
    rerender(
      <VoiceInterviewControl
        {...props}
        {...wiring}
        messages={messages}
        settlements={[{ submissionId: "root", outcome: "completed" }]}
        config={config}
      />,
    );
    await waitFor(() =>
      expect(session.appendCommentary).toHaveBeenCalledExactlyOnceWith(
        "Brunch has a question for you.",
        "delegation-1",
      ),
    );
    expect(fetch).toHaveBeenCalledWith(
      "/api/voice/mediation",
      expect.objectContaining({
        body: JSON.stringify({
          kind: "wrap-up",
          text: "Are all seven reviewers required?",
        }),
      }),
    );
    return { call, history, messages, props, session, observer };
  };

  test("the prepared brief enters the real admission helper and only its settled canonical prose is summarized for Live", async () => {
    const { call, history, messages, props, session, observer } =
      await offerSettledWrapUp();
    act(() => {
      const append = {
        eventId: "summary",
        kind: "commentary" as const,
        delegationId: "delegation-1",
      };
      call[4]({ ...append, status: "unknown" });
      call[4]({ ...append, status: "accepted", startMs: 500 });
      call[6]?.output({
        id: "spoken",
        text: " seven need to review?",
        startMs: 600,
        endMs: 900,
      });
    });
    const projected = history.project([
      {
        id: "utterance-1",
        role: "user",
        parts: [{ type: "text", text: "Canonical brief" }],
      },
      ...messages,
    ]);
    expect(projected.map((entry) => entry.id)).toEqual([
      "utterance-1",
      "voice-reply:utterance-1",
      "answer",
      "voice-wrap-up:utterance-1",
    ]);
    expect(projected[0]?.parts[0]).toEqual({
      type: "text",
      text: "Seven reviewers, not four.",
    });
    expect(projected[1]?.parts[0]).toEqual({
      type: "data-voiceAgentReply",
      data: { text: "I'll check. ", state: "done" },
    });
    expect(projected.at(-1)?.parts[0]).toEqual({
      type: "data-voiceAgentWrapUp",
      data: { text: "Do all seven need to review?", state: "streaming" },
    });
    act(() => observer.emitStopRequested());
    expect(session.stop).not.toHaveBeenCalled();
    await act(async () =>
      call[2]({
        id: "late",
        text: "Late transcription",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    await waitFor(() =>
      expect(props.submitVoiceInput).toHaveBeenCalledTimes(2),
    );
  });

  test("a summary that could not be sent does not caption later progress as its wrap-up", async () => {
    const { call, history, messages } = await offerSettledWrapUp();
    const progress = {
      eventId: "progress",
      kind: "commentary" as const,
      delegationId: null,
      progress: true as const,
    };
    act(() => {
      call[4]({
        eventId: "summary",
        kind: "commentary",
        delegationId: "delegation-1",
        status: "local-failure",
      });
      call[4]({ ...progress, status: "unknown" });
      call[4]({ ...progress, status: "accepted", startMs: 500 });
      call[6]?.output({
        id: "spoken",
        text: "Still checking the reviewers.",
        startMs: 600,
        endMs: 900,
      });
    });
    expect(
      history
        .project([
          {
            id: "utterance-1",
            role: "user",
            parts: [{ type: "text", text: "Canonical brief" }],
          },
          ...messages,
        ])
        .map((entry) => entry.id),
    ).not.toContain("voice-wrap-up:utterance-1");
  });

  test("Stop sends the partial answer to Live quietly and Continue admits one new turn", async () => {
    const fetch = mockMediation();
    const observer = createTestVoiceObserver();
    const props = context();
    props.submitVoiceInput = vi.fn<
      PetrinautAiVoiceModeContext["submitVoiceInput"]
    >(async ({ id }) => {
      if (!id) throw new Error("Missing stable input identity");
      observer.admitInput(id, `submission-${id}`);
      return { kind: "message", messageId: id };
    });
    const wiring = {
      resolveInputSubmission: observer.resolveInputSubmission,
      resolveResponseSubmission: observer.resolveResponseSubmission,
      subscribeToAdmission: observer.subscribeToAdmission,
      subscribeToResponseMessageStarted:
        observer.subscribeToResponseMessageStarted,
      subscribeToResponseMessageCompleted:
        observer.subscribeToResponseMessageCompleted,
      subscribeToStopRequested: observer.subscribeToStopRequested,
    };
    const { rerender } = render(
      <VoiceInterviewControl {...props} {...wiring} config={config} />,
    );
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    const session = vi.mocked(createLiveConversation).mock.results.at(-1)!
      .value as ReturnType<typeof createLiveConversation>;
    act(() => call[0]({ phase: "connected", message: null }));
    act(() => call[3]("original-delegation"));
    await act(async () =>
      call[2]({
        id: "original",
        text: "Use sensible defaults",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    await waitFor(() => expect(props.submitVoiceInput).toHaveBeenCalledOnce());
    const response = {
      messageId: "partial-answer",
      submissionId: "submission-original",
      position: { batch: 1, index: 0 },
    };
    act(() => observer.emitResponseStarted(response));
    const messages: PetrinautAiVoiceModeContext["messages"] = [
      {
        id: "partial-answer",
        role: "assistant",
        parts: [
          {
            type: "text",
            text: "Orders queue until a handler is available. Then",
            state: "streaming",
          },
        ],
      },
    ];
    rerender(
      <VoiceInterviewControl
        {...props}
        {...wiring}
        messages={messages}
        status="streaming"
        config={config}
      />,
    );
    expect(session.appendThinking).toHaveBeenCalledWith(
      expect.stringContaining('"progress"'),
      null,
    );
    vi.mocked(session.appendThinking).mockClear();
    act(() => observer.emitStopRequested());
    expect(session.appendThinking).toHaveBeenCalledExactlyOnceWith(
      expect.stringContaining(
        '"partialAnswerTail":"Orders queue until a handler is available. Then"',
      ),
      null,
    );
    expect(session.appendCommentary).not.toHaveBeenCalled();
    expect(session.stop).not.toHaveBeenCalled();

    const settlements = [
      { submissionId: "submission-original", outcome: "aborted" as const },
    ];
    rerender(
      <VoiceInterviewControl
        {...props}
        {...wiring}
        messages={messages}
        settlements={settlements}
        config={config}
      />,
    );
    act(() => {
      call[6]?.started();
      call[3]("resume-delegation");
    });
    await act(async () =>
      call[2]({
        id: "resume",
        text: "Continue",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    await act(async () =>
      call[2]({
        id: "resume",
        text: "Continue",
        startedDuringOutput: false,
        selection: [],
      }),
    );
    await waitFor(() =>
      expect(props.submitVoiceInput).toHaveBeenCalledTimes(2),
    );
    expect(vi.mocked(props.submitVoiceInput).mock.calls[1]?.[0].text).toContain(
      '"utterance":"Continue"',
    );

    // Late completion from the stopped response cannot offer it or submit its tools again.
    act(() =>
      observer.emitResponseCompleted({
        ...response,
        position: { batch: 2, index: 0 },
      }),
    );
    expect(session.appendCommentary).not.toHaveBeenCalled();
    const resumed = {
      messageId: "resumed-answer",
      submissionId: "submission-resume",
      position: { batch: 3, index: 0 },
    };
    act(() => {
      observer.emitResponseStarted(resumed);
      observer.emitResponseCompleted({
        ...resumed,
        position: { batch: 4, index: 0 },
      });
    });
    rerender(
      <VoiceInterviewControl
        {...props}
        {...wiring}
        messages={[
          ...messages,
          {
            id: "resumed-answer",
            role: "assistant",
            parts: [
              {
                type: "text",
                text: "Then handling starts and holds that handler until completion.",
                state: "done",
              },
            ],
          },
        ]}
        settlements={[
          ...settlements,
          { submissionId: "submission-resume", outcome: "completed" },
        ]}
        config={config}
      />,
    );
    await waitFor(() =>
      expect(session.appendCommentary).toHaveBeenCalledExactlyOnceWith(
        "Brunch has a question for you.",
        "resume-delegation",
      ),
    );
    const wrapUps = fetch.mock.calls.flatMap(([, options]) => {
      if (typeof options?.body !== "string")
        throw new Error("Expected JSON body");
      const body = JSON.parse(options.body) as {
        kind: string;
        text?: string;
      };
      return body.kind === "wrap-up" ? [body.text] : [];
    });
    expect(wrapUps).toEqual([
      "Then handling starts and holds that handler until completion.",
    ]);
    expect(props.submitVoiceInput).toHaveBeenCalledTimes(2);
    expect(session.appendThinking).toHaveBeenCalledOnce();
  });

  test.each(["answer", "folded-answer"])(
    "the real transport's unobserved answered-by response reaches Live with rendered ID %s",
    async (renderedId) => {
      const fetch = mockMediation();
      const observer = createTestVoiceObserver();
      const history = new VoiceMediationHistory("test");
      const props = context();
      const text = "Seven reviewers, not four. Is approval optional?";
      const snapshot: FlueConversationState = {
        conversationId: props.conversationId,
        messages: [
          {
            id: "answer",
            role: "assistant",
            purpose: "assistant",
            display: "visible",
            submissionId: "answering",
            parts: [
              {
                type: "reasoning",
                state: "done",
                text: "Private reasoning must not be spoken",
              },
              { type: "text", state: "done", text },
            ],
          },
        ],
        settlements: [
          {
            submissionId: "root",
            outcome: "completed",
            answeredBySubmissionId: "answering",
          },
          { submissionId: "answering", outcome: "completed" },
        ],
      };
      props.submitVoiceInput = async ({ id }) => {
        if (!id) throw new Error("Missing identity");
        observer.admitInput(id, "root");
        observer.emitResponseStarted(
          {
            messageId: "answer",
            submissionId: "answering",
            position: { batch: 1, index: 0 },
          },
          false,
        );
        observer.emitResponseCompleted({
          messageId: "answer",
          submissionId: "answering",
          position: { batch: 1, index: 1 },
        });
        return { kind: "message", messageId: id };
      };
      const wiring = {
        mediationHistory: history,
        resolveInputSubmission: observer.resolveInputSubmission,
        resolveResponseSubmission: observer.resolveResponseSubmission,
        subscribeToResponseMessageStarted:
          observer.subscribeToResponseMessageStarted,
        subscribeToResponseMessageCompleted:
          observer.subscribeToResponseMessageCompleted,
      };
      const { rerender } = render(
        <VoiceInterviewControl {...props} {...wiring} config={config} />,
      );
      await start();
      const call = vi.mocked(createLiveConversation).mock.lastCall!;
      const session = vi.mocked(createLiveConversation).mock.results.at(-1)!
        .value as ReturnType<typeof createLiveConversation>;
      act(() => call[0]({ phase: "connected", message: null }));
      await act(async () =>
        call[2]({
          id: "utterance",
          text: "Seven, not four",
          startedDuringOutput: false,
          selection: [],
        }),
      );
      rerender(
        <VoiceInterviewControl
          {...props}
          {...wiring}
          status="streaming"
          config={config}
        />,
      );
      expect(observer.resolveResponseSubmission("answer")).toBeUndefined();
      rerender(
        <VoiceInterviewControl
          {...props}
          {...wiring}
          settlements={snapshot.settlements}
          config={config}
        />,
      );
      expect(session.appendCommentary).not.toHaveBeenCalled();
      rerender(
        <VoiceInterviewControl
          {...props}
          {...wiring}
          snapshot={snapshot}
          messages={[
            {
              id: renderedId,
              role: "assistant",
              parts: [{ type: "text", state: "done", text }],
            },
          ]}
          settlements={snapshot.settlements}
          config={config}
        />,
      );
      await waitFor(() =>
        expect(session.appendCommentary).toHaveBeenCalledExactlyOnceWith(
          "Brunch has a question for you.",
          null,
        ),
      );
      expect(fetch).toHaveBeenCalledWith(
        "/api/voice/mediation",
        expect.objectContaining({
          body: JSON.stringify({ kind: "wrap-up", text }),
        }),
      );
      history.caption("utterance", "wrapUp", {
        text: "Spoken result",
        state: "done",
      });
      expect(
        history
          .project([
            {
              id: renderedId,
              role: "assistant",
              parts: [{ type: "text", text }],
            },
          ])
          .some((entry) => entry.id === "voice-wrap-up:utterance"),
      ).toBe(true);
    },
  );

  test.each(["commentary", "instructions"] as const)(
    "%s pending and accepted appends do not raise errors or replace actual failures",
    async (kind) => {
      const props = context();
      const { unmount } = render(
        <VoiceInterviewControl {...props} config={config} />,
      );
      await start();
      const call = vi.mocked(createLiveConversation).mock.lastCall!;
      act(() => call[0]({ phase: "connected", message: null }));
      const result = {
        eventId: "first",
        kind,
        delegationId: "delegation",
      };
      for (const eventId of ["first", "second"]) {
        for (const status of ["unknown", "accepted"] as const) {
          act(() => call[4]({ ...result, eventId, status }));
          expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
            expect.objectContaining({
              phase: "listening",
              errorMessage: null,
              notice: null,
              warningMessage: null,
            }),
          );
        }
      }
      const text =
        kind === "commentary"
          ? "Couldn’t speak the answer."
          : "Voice may be out of sync.";
      for (const status of ["local-failure", "rejected"] as const) {
        act(() => call[4]({ ...result, eventId: status, status }));
        expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
          expect.objectContaining({
            phase: "listening",
            errorMessage: null,
            notice: null,
            warningMessage: expect.stringContaining(text) as unknown,
          }),
        );
        for (const nextStatus of ["unknown", "accepted"] as const) {
          act(() =>
            call[4]({ ...result, eventId: "later", status: nextStatus }),
          );
          expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
            expect.objectContaining({
              notice: null,
              warningMessage: expect.stringContaining(text) as unknown,
            }),
          );
        }
      }
      unmount();
      vi.mocked(props.reportVoiceSessionState).mockClear();
      act(() => call[4]({ ...result, status: "rejected" }));
      expect(props.reportVoiceSessionState).not.toHaveBeenCalled();
    },
  );

  test("failed progress lines do not warn that an answer failed", async () => {
    const props = context();
    render(<VoiceInterviewControl {...props} config={config} />);
    await start();
    const call = vi.mocked(createLiveConversation).mock.lastCall!;
    act(() => call[0]({ phase: "connected", message: null }));
    const progress = {
      kind: "commentary" as const,
      delegationId: null,
      progress: true as const,
    };
    act(() => {
      call[4]({ ...progress, eventId: "rejected", status: "unknown" });
      call[4]({ ...progress, eventId: "rejected", status: "rejected" });
      call[4]({ ...progress, eventId: "local", status: "local-failure" });
      call[4]({ ...progress, eventId: "late", status: "unknown" });
      call[6]?.started();
      call[4]({ ...progress, eventId: "late", status: "rejected" });
    });
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({ phase: "listening", warningMessage: null }),
    );
  });

  test("a wrap-up without a delegation still warns when it cannot be sent", async () => {
    const { call, props } = await offerSettledWrapUp();
    act(() =>
      call[4]({
        eventId: "summary",
        kind: "commentary",
        delegationId: null,
        status: "local-failure",
      }),
    );
    expect(props.reportVoiceSessionState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        warningMessage: expect.stringContaining(
          "Couldn’t speak the answer.",
        ) as unknown,
      }),
    );
  });

  test("Live progress observes the host approval gate and stays out of written voice history", async () => {
    mockMediation();
    const observer = createTestVoiceObserver();
    const history = new VoiceMediationHistory("progress-test");
    const props = context();
    props.submitVoiceInput = vi.fn(async () => ({
      kind: "message" as const,
      messageId: "voice-input",
    }));
    const approvalState = vi.fn((): ToolApprovalState | null => "awaiting");
    const wiring = {
      mediationHistory: history,
      toolApprovalState: approvalState,
      resolveInputSubmission: () => "root",
      subscribeToResponseMessageStarted:
        observer.subscribeToResponseMessageStarted,
    };
    const { rerender, unmount } = render(
      <VoiceInterviewControl {...props} {...wiring} config={config} />,
    );
    await start();
    vi.useFakeTimers();
    try {
      const call = vi.mocked(createLiveConversation).mock.lastCall!;
      const session = vi.mocked(createLiveConversation).mock.results.at(-1)!
        .value as ReturnType<typeof createLiveConversation>;
      act(() => {
        call[0]({ phase: "connected", message: null });
        call[6]?.input({
          id: "input",
          text: "Remove that place",
          startMs: 100,
          endMs: 200,
        });
        call[3]("delegation");
        call[2]({
          id: "voice-input",
          text: "Remove that place",
          startedDuringOutput: false,
          selection: [],
        });
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      vi.mocked(session.speechPending).mockReturnValue(false);
      act(() =>
        observer.emitResponseStarted({
          messageId: "answer",
          submissionId: "root",
          position: { batch: 1, index: 0 },
        }),
      );
      rerender(
        <VoiceInterviewControl
          {...props}
          {...wiring}
          config={config}
          status="streaming"
          messages={[
            {
              id: "answer",
              role: "assistant",
              parts: [
                {
                  type: "dynamic-tool",
                  toolName: "removePlace",
                  toolCallId: "delete",
                  state: "input-available",
                  input: {},
                },
              ],
            },
          ]}
        />,
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(30_000);
      });
      expect(approvalState).toHaveBeenCalledWith("delete");
      expect(session.appendProgress).not.toHaveBeenCalled();
      approvalState.mockReturnValue(null);
      act(() =>
        call[0]({
          phase: "connected",
          message: null,
          activity: { microphoneLevel: 0, outputActive: true },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(10_000);
      });
      expect(session.appendProgress).not.toHaveBeenCalled();
      act(() =>
        call[0]({
          phase: "connected",
          message: null,
          activity: { microphoneLevel: 0, outputActive: false },
        }),
      );
      await act(async () => {
        await vi.advanceTimersByTimeAsync(6_000);
      });
      expect(session.appendProgress).toHaveBeenCalledExactlyOnceWith(
        "Making those changes now.",
      );
      act(() => {
        const progress = {
          eventId: "progress",
          kind: "commentary" as const,
          delegationId: null,
          progress: true as const,
        };
        call[4]({ ...progress, status: "unknown" });
        call[4]({ ...progress, status: "accepted", startMs: 46_000 });
        call[6]?.output({
          id: "progress-output",
          text: "Making those changes now.",
          startMs: 46_100,
          endMs: 47_000,
        });
      });
      expect(JSON.stringify(history.project([]))).not.toContain(
        "Making those changes now.",
      );
      expect(screen.queryByText("Making those changes now.")).toBeNull();
      unmount();
    } finally {
      vi.clearAllTimers();
      vi.useRealTimers();
    }
  });
});
