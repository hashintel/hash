import { isValidElement } from "react";
import { describe, expect, test, vi } from "vitest";

import { FlueChatAdmissionError } from "@local/flue-aisdk-transport";

import {
  getBrunchVoiceMode,
  type VoiceConversationObserver,
} from "./brunch-voice-mode";
import { VoiceInterviewControl } from "./session/voice-interview-control";

// oxlint-disable-next-line vitest/no-disabled-tests
describe.skip("getBrunchVoiceMode (suspended while Voice is unavailable)", () => {
  test("does not install voice on the generic local chat fallback", () => {
    expect(getBrunchVoiceMode(null)).toBeUndefined();
  });

  test("installs the app-owned voice control for a configured Brunch observer", () => {
    const config = { available: true as const, connectionTimeoutMs: 15_000 };
    const unsubscribeFailure = vi.fn();
    const unsubscribeResponseCompleted = vi.fn();
    const unsubscribeResponseStarted = vi.fn();
    const unsubscribeStop = vi.fn();
    const subscribeToAdmissionFailure = vi.fn(() => unsubscribeFailure);
    const subscribeToResponseMessageCompleted = vi.fn(
      () => unsubscribeResponseCompleted,
    );
    const subscribeToResponseMessageStarted = vi.fn(
      () => unsubscribeResponseStarted,
    );
    const subscribeToStopRequested = vi.fn(() => unsubscribeStop);
    const observer: VoiceConversationObserver = {
      submissionForInput: vi.fn(() => "submission-input-1"),
      submissionsForResponse: vi.fn(() => ["submission-1"]),
      subscribeToAdmission: vi.fn(() => () => {}),
      subscribeToAdmissionFailure,
      subscribeToResponseMessageCompleted,
      subscribeToResponseMessageStarted,
      subscribeToStopRequested,
    };
    const snapshot = {
      conversationId: "petrinaut-preview:net-1",
      messages: [],
      settlements: [],
    };
    const voiceMode = getBrunchVoiceMode(
      config,
      observer,
      snapshot.settlements,
      snapshot,
    );
    const renderControl = () =>
      voiceMode?.({
        canAcceptVoiceInput: true,
        conversationId: "petrinaut-preview:net-1",
        inputMode: "text",
        isPanelOpen: true,
        readSelection: () => ({ items: [], labels: [] }),
        messages: [],
        registerVoiceModeControls: vi.fn(() => () => undefined),
        reportVoiceSessionState: vi.fn(),
        setInputMode: vi.fn(),
        setVoiceActive: vi.fn(),
        status: "ready",
        stop: vi.fn(async () => undefined),
        submitText: vi.fn(async () => ({
          kind: "message" as const,
          messageId: "message-1",
        })),
        submitVoiceInput: vi.fn(async () => ({
          kind: "message" as const,
          messageId: "voice-message-1",
        })),
      });
    const control = renderControl();

    expect(isValidElement(control)).toBe(true);
    if (!isValidElement(control)) {
      throw new Error("Expected the configured composer control to render.");
    }
    expect(control.props).toHaveProperty("snapshot", snapshot);
    const failureListener = vi.fn();
    const responseCompletedListener = vi.fn();
    const responseStartedListener = vi.fn();
    const stopListener = vi.fn();
    const target = { kind: "user" as const, messageId: "voice-turn-1" };
    const controlProps = control.props as {
      config: typeof config;
      resolveInputSubmission: (messageId: string) => string | undefined;
      resolveResponseSubmission: (
        messageId: string,
      ) => readonly string[] | undefined;
      subscribeToAdmission: (
        admissionTarget: typeof target,
        listener: (submissionId: string) => void,
      ) => () => void;
      subscribeToAdmissionFailure: (
        admissionTarget: typeof target,
        listener: (error: FlueChatAdmissionError) => void,
      ) => () => void;
      subscribeToResponseMessageCompleted: (
        listener: typeof responseCompletedListener,
      ) => () => void;
      subscribeToResponseMessageStarted: (
        listener: typeof responseStartedListener,
      ) => () => void;
      subscribeToStopRequested: (listener: () => void) => () => void;
    };
    expect(control.type).toBe(VoiceInterviewControl);
    expect(controlProps.config).toBe(config);
    expect(controlProps.resolveInputSubmission("voice-turn-1")).toBe(
      "submission-input-1",
    );
    expect(controlProps.resolveResponseSubmission("assistant-1")).toEqual([
      "submission-1",
    ]);

    const rerenderedControl = renderControl();
    expect(isValidElement(rerenderedControl)).toBe(true);
    if (!isValidElement(rerenderedControl)) {
      throw new Error("Expected the configured composer control to rerender.");
    }
    const rerenderedControlProps =
      rerenderedControl.props as typeof controlProps;
    expect(rerenderedControlProps.resolveInputSubmission).toBe(
      controlProps.resolveInputSubmission,
    );
    expect(rerenderedControlProps.resolveResponseSubmission).toBe(
      controlProps.resolveResponseSubmission,
    );
    expect(rerenderedControlProps.subscribeToAdmission).toBe(
      controlProps.subscribeToAdmission,
    );
    expect(rerenderedControlProps.subscribeToAdmissionFailure).toBe(
      controlProps.subscribeToAdmissionFailure,
    );
    expect(rerenderedControlProps.subscribeToResponseMessageCompleted).toBe(
      controlProps.subscribeToResponseMessageCompleted,
    );
    expect(rerenderedControlProps.subscribeToResponseMessageStarted).toBe(
      controlProps.subscribeToResponseMessageStarted,
    );
    expect(rerenderedControlProps.subscribeToStopRequested).toBe(
      controlProps.subscribeToStopRequested,
    );

    const unsubscribe = controlProps.subscribeToAdmissionFailure(
      target,
      failureListener,
    );
    const unsubscribeFromStop =
      controlProps.subscribeToStopRequested(stopListener);
    const unsubscribeFromResponseCompleted =
      controlProps.subscribeToResponseMessageCompleted(
        responseCompletedListener,
      );
    const unsubscribeFromResponseStarted =
      controlProps.subscribeToResponseMessageStarted(responseStartedListener);

    expect(subscribeToAdmissionFailure).toHaveBeenCalledWith(
      target,
      failureListener,
    );
    expect(subscribeToResponseMessageStarted).toHaveBeenCalledWith(
      responseStartedListener,
    );
    expect(subscribeToResponseMessageCompleted).toHaveBeenCalledWith(
      responseCompletedListener,
    );
    expect(subscribeToStopRequested).toHaveBeenCalledWith(stopListener);

    unsubscribe();
    unsubscribeFromResponseCompleted();
    unsubscribeFromResponseStarted();
    unsubscribeFromStop();
    expect(unsubscribeFailure).toHaveBeenCalledOnce();
    expect(unsubscribeResponseCompleted).toHaveBeenCalledOnce();
    expect(unsubscribeResponseStarted).toHaveBeenCalledOnce();
    expect(unsubscribeStop).toHaveBeenCalledOnce();
  });
});
