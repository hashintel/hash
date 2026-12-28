import { Banner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { unreadableNotice } from "../shared/unreadable-notice";
import { ChoiceCards, type ChoiceOption } from "./choice-step/choice-cards";
import { NetPicker } from "./choice-step/net-picker";
import { NetSummary } from "./shared/net-summary";
import { Reveal } from "./shared/reveal";
import { countOf } from "./shared/wording";

import type { StoredNet, UnreadableNet } from "../stored-net";
import type { ImportFlow, ImportFlowEvent } from "./shared/import-flow";

const stepStyle = css({
  display: "flex",
  flexDirection: "column",
  paddingTop: "4",
  // Room for the focus ring of a card, which the step would clip.
  paddingBottom: "1",
});

const titleStyle = css({
  margin: "[0]",
  textStyle: "lg",
  fontWeight: "semibold",
  color: "fg.heading",
  textAlign: "center",
  textWrap: "[balance]",
  // It takes the first focus so a screen reader starts at the top. It is not a control, so no ring.
  outline: "[none]",
});

const ledeStyle = css({
  marginTop: "1.5",
  marginBottom: "4",
  marginInline: "auto",
  maxWidth: "[58ch]",
  textStyle: "sm",
  color: "fg.muted",
  textAlign: "center",
  textWrap: "[balance]",
});

const onlyNetStyle = css({
  marginBottom: "2",
  paddingBlock: "2",
  paddingInline: "3",
  border: "[1px solid {colors.neutral.s30}]",
  borderRadius: "lg",
});

const noticeStyle = css({
  marginTop: "3",
});

/** The cards draw up to three nets: with two nets, two sheets. */
const sheetsFor = (count: number, taken: readonly boolean[]): boolean[] =>
  taken.slice(0, Math.min(count, taken.length));

const optionsFor = (count: number): ChoiceOption[] =>
  count === 1
    ? [
        {
          choice: "all",
          label: "Import it",
          hint: "Keep working on it",
          sheets: [true],
        },
        {
          choice: "none",
          label: "Don’t import",
          hint: "Leave it where it is",
          sheets: [false],
        },
      ]
    : [
        {
          choice: "all",
          label: `All ${countOf(count, "net")}`,
          hint: "Import everything",
          sheets: sheetsFor(count, [true, true, true]),
        },
        {
          choice: "some",
          label: "Choose nets",
          hint: "Pick from the list",
          sheets: sheetsFor(count, [true, false, true]),
        },
        {
          choice: "none",
          label: "None",
          hint: "Don’t import any",
          sheets: sheetsFor(count, [false, false, false]),
        },
      ];

/**
 * The first step: why the visitor is asked, and the answer they give. The
 * list of nets opens only for the answer that needs it.
 */
export const ChoiceStep = ({
  nets,
  unreadable,
  flow,
  now,
  headingRef,
  onEvent,
}: {
  /** The nets, most recently edited first. */
  nets: readonly StoredNet[];
  unreadable: readonly UnreadableNet[];
  flow: ImportFlow;
  now: number;
  /** Receives the heading, which can take focus. */
  headingRef: React.Ref<HTMLHeadingElement>;
  onEvent: (event: ImportFlowEvent) => void;
}) => {
  const onlyNet = nets.length === 1 ? nets[0] : undefined;

  return (
    <div className={stepStyle}>
      <h2 className={titleStyle} ref={headingRef} tabIndex={-1}>
        Petrinaut now saves nets with Automerge
      </h2>
      <p className={ledeStyle}>
        It is the groundwork for sharing nets and editing them together.{" "}
        {onlyNet === undefined
          ? `The ${countOf(nets.length, "net")} you made before are still in this browser: choose which ones to import.`
          : "The net you made before is still in this browser: choose whether to import it."}
      </p>
      {onlyNet === undefined ? null : (
        <div className={onlyNetStyle}>
          <NetSummary net={onlyNet} now={now} />
        </div>
      )}
      <ChoiceCards
        onChange={(choice) => onEvent({ type: "chose", choice })}
        options={optionsFor(nets.length)}
        value={flow.choice}
      />
      {onlyNet === undefined ? (
        <Reveal open={flow.choice === "some"}>
          <NetPicker
            nets={nets}
            now={now}
            onEvent={onEvent}
            picked={flow.picked}
            query={flow.query}
          />
        </Reveal>
      ) : null}
      {unreadable.length > 0 ? (
        <Banner className={noticeStyle} role="note" tone="warning">
          <Banner.Description>
            {unreadableNotice(unreadable)}
          </Banner.Description>
        </Banner>
      ) : null}
    </div>
  );
};
