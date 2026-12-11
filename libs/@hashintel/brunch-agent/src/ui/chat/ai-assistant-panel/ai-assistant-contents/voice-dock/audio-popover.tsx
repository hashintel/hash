import { useRef, useState } from "react";

import {
  Button,
  Icon,
  Popover,
  Slider,
  Toggle,
} from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";

import { AudioSettings } from "./audio-popover/settings";
import { SpeakerIcon } from "./speaker-icon";
import { voiceSessionActionLabels } from "./voice-session-labels";

import type { VoiceSessionActions } from "../../../voice-session/store";
import type { VoiceAudioSettingsState } from "../../../voice-session/types";

const popoverStyle = css({
  width: "[236px]",
  maxWidth: "[calc(100vw - 32px)]",
  backgroundColor: "neutral.s00",
});

const popoverBodyStyle = css({
  margin: "[0 !important]",
  padding: "[8px !important]",
  boxShadow: "[none !important]",
  maxHeight: "[min(calc(100vh - 32px), var(--available-height, 70vh))]",
  overflowY: "auto",
  scrollbarGutter: "stable",
});

const controlsStyle = css({
  display: "flex",
  flexDirection: "column",
});

const actionStyle = css({
  justifyContent: "flex-start",
  textAlign: "left",
  width: "full",
});

const interruptionStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
  minHeight: "[26px]",
  paddingX: "2",
});

const interruptionLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  fontSize: "sm",
  fontWeight: "medium",
});

const speakerControlsStyle = css({
  display: "flex",
  width: "full",
  minWidth: "[0]",
  alignItems: "center",
  gap: "2",
});

const volumeTextStyle = css({
  minWidth: "[34px]",
  color: "neutral.s80",
  textStyle: "xs",
  fontVariantNumeric: "tabular-nums",
  textAlign: "right",
});

const advancedControlsStyle = cva({
  base: {
    display: "flex",
    flexDirection: "column",
    gap: "0.5",
  },
  variants: {
    withDivider: {
      true: {
        marginTop: "2",
        paddingTop: "2",
        borderTopWidth: "thin",
        borderTopStyle: "solid",
        borderTopColor: "neutral.a20",
      },
    },
  },
});

export const AudioPopover = ({
  actions,
  settings,
  canReadFullResponse,
  canRepeatQuestion,
  interruptionBySpeaking,
  speakerControlsDisabled,
  speakerMuted,
  speakerVolume,
  previewDisabledReason,
  showStatusText,
  setShowStatusText,
}: {
  actions: VoiceSessionActions;
  settings?: VoiceAudioSettingsState;
  canReadFullResponse: boolean;
  canRepeatQuestion: boolean;
  interruptionBySpeaking: boolean;
  speakerControlsDisabled: boolean;
  speakerMuted: boolean;
  speakerVolume: number;
  previewDisabledReason: string | null;
  showStatusText: boolean;
  setShowStatusText: (value: boolean) => void;
}) => {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const speakerMuteLabel = speakerMuted
    ? voiceSessionActionLabels.unmuteSpeaker
    : voiceSessionActionLabels.muteSpeaker;
  const clampedSpeakerVolume = Math.min(1, Math.max(0, speakerVolume));
  const hasSpeakerControls = Boolean(
    actions.setSpeakerMuted || actions.setSpeakerVolume,
  );
  const hasAdvancedControls = Boolean(
    actions.repeatQuestion ||
    actions.readFullResponse ||
    actions.setInterruptionBySpeaking,
  );

  return (
    <>
      <Button
        ref={triggerRef}
        aria-expanded={open}
        aria-haspopup="dialog"
        pressed={open}
        aria-label={voiceSessionActionLabels.audioOptions}
        iconName="sliders"
        onClick={() => {
          if (!open && settings) actions.audioSettings?.refreshDevices();
          setOpen((wasOpen) => !wasOpen);
        }}
        size="sm"
        tooltip={voiceSessionActionLabels.audioOptions}
        type="button"
        variant="ghost"
      />
      {open && (
        <Popover
          className={css({ animationName: "[none !important]" })}
          gapY={4}
          onClose={() => setOpen(false)}
          position="top-end"
          triggerRef={triggerRef}
        >
          <Popover.Container className={popoverStyle}>
            <Popover.Body className={popoverBodyStyle} withPadding={false}>
              <div
                aria-label={voiceSessionActionLabels.audioControls}
                className={controlsStyle}
                role="group"
              >
                {hasSpeakerControls && (
                  <span
                    className={css({
                      textStyle: "xs",
                      color: "neutral.s90",
                      padding: "[0 8px 4px]",
                    })}
                  >
                    Volume
                    {speakerMuted
                      ? " · Muted"
                      : clampedSpeakerVolume === 0
                        ? " · Silent"
                        : ""}
                  </span>
                )}
                {hasSpeakerControls && (
                  <div className={speakerControlsStyle}>
                    {actions.setSpeakerMuted && (
                      <Button
                        aria-label={speakerMuteLabel}
                        aria-pressed={speakerMuted}
                        disabled={speakerControlsDisabled}
                        onClick={() => actions.setSpeakerMuted?.(!speakerMuted)}
                        prefix={<SpeakerIcon muted={speakerMuted} />}
                        size="sm"
                        tooltip={speakerMuteLabel}
                        type="button"
                        variant="ghost"
                      />
                    )}
                    {actions.setSpeakerVolume && (
                      <Slider
                        aria-label={voiceSessionActionLabels.speakerVolume}
                        disabled={speakerControlsDisabled}
                        formatValue={(percent) => `${percent}%`}
                        max={100}
                        min={0}
                        onDrag={(percent) => {
                          actions.setSpeakerVolume?.(percent / 100);
                        }}
                        size="xs"
                        step={5}
                        tone="brand"
                        value={Math.round(clampedSpeakerVolume * 100)}
                      />
                    )}
                    {actions.setSpeakerVolume && (
                      <span aria-hidden="true" className={volumeTextStyle}>
                        {Math.round(clampedSpeakerVolume * 100)}%
                      </span>
                    )}
                  </div>
                )}
                {settings && actions.audioSettings && (
                  <AudioSettings
                    actions={actions.audioSettings}
                    settings={settings}
                    disabled={speakerControlsDisabled}
                    previewDisabledReason={previewDisabledReason}
                  />
                )}
                <div
                  className={css({
                    borderTopWidth: "thin",
                    borderTopStyle: "solid",
                    borderTopColor: "neutral.a20",
                    marginTop: "2",
                    padding: "2",
                  })}
                >
                  <Toggle
                    className={css({
                      width: "[100% !important]",
                      justifyContent: "space-between",
                    })}
                    labelOffText="Show status text"
                    aria-label="Show status text"
                    aria-description="Show Listening, Thinking, and Speaking beside the voice indicator."
                    value={showStatusText}
                    onChange={setShowStatusText}
                    size="sm"
                    tone="brand"
                  />
                </div>
                {hasAdvancedControls && (
                  <div
                    className={advancedControlsStyle({
                      withDivider: hasSpeakerControls,
                    })}
                  >
                    {actions.repeatQuestion && (
                      <Button
                        aria-label={voiceSessionActionLabels.repeatQuestion}
                        className={actionStyle}
                        disabled={!canRepeatQuestion}
                        iconName="rotate"
                        onClick={actions.repeatQuestion}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {voiceSessionActionLabels.repeatQuestion}
                      </Button>
                    )}
                    {actions.readFullResponse && (
                      <Button
                        aria-label={voiceSessionActionLabels.readFullResponse}
                        className={actionStyle}
                        disabled={!canReadFullResponse}
                        iconName="play"
                        onClick={actions.readFullResponse}
                        size="sm"
                        type="button"
                        variant="ghost"
                      >
                        {voiceSessionActionLabels.readFullResponse}
                      </Button>
                    )}
                    {actions.setInterruptionBySpeaking && (
                      <div className={interruptionStyle}>
                        <span className={interruptionLabelStyle}>
                          <Icon name="hand" size="sm" />
                          {voiceSessionActionLabels.interruptionBySpeaking}
                        </span>
                        <Toggle
                          aria-label={
                            voiceSessionActionLabels.interruptionBySpeaking
                          }
                          onChange={(enabled) =>
                            actions.setInterruptionBySpeaking?.(enabled)
                          }
                          size="sm"
                          tone="brand"
                          value={interruptionBySpeaking}
                        />
                      </div>
                    )}
                  </div>
                )}
              </div>
            </Popover.Body>
          </Popover.Container>
        </Popover>
      )}
    </>
  );
};
