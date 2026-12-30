import { useId, useState } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { useStore } from "@hashintel/petrinaut/ui/plugin";

import { useAssistantChatApi } from "../chat-api";

import type { ShowTourInput } from "../../../tour/show-tour-tool";

const cardStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "2.5",
  borderRadius: "2xl",
  border: "[1px solid {colors.orange.a30}]",
  backgroundColor: "orange.s10",
});

const headerStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
});

const titleStyle = css({
  textStyle: "sm",
  fontWeight: "semibold",
  color: "neutral.s120",
  overflowWrap: "anywhere",
});

const stepsStyle = css({
  display: "flex",
  flexDirection: "column",
  counterReset: "[tour-step]",
});

const stepStyle = css({
  display: "flex",
  gap: "2",
  width: "[100%]",
  paddingX: "2",
  paddingY: "1.5",
  borderRadius: "lg",
  textAlign: "left",
  textStyle: "sm",
  color: "neutral.s100",
  cursor: "pointer",
  counterIncrement: "[tour-step]",
  _before: {
    content: "[counter(tour-step)]",
    color: "neutral.s80",
    fontVariantNumeric: "tabular-nums",
  },
  _hover: { backgroundColor: "orange.a10" },
  "&[aria-current=step]": {
    backgroundColor: "orange.a20",
    color: "neutral.s120",
  },
});

/** A tour Petrinaut AI offers: the user starts it, from the first step or from any other. */
export const TourCard = ({ tour }: { tour: ShowTourInput }) => {
  const { editor, tours } = useAssistantChatApi();
  const titleId = useId();
  // The key of the last start: the same tour can be on two cards.
  const [startedKey, setStartedKey] = useState<string | null>(null);
  const running = useStore(tours.running);
  const currentStep =
    running !== null && running.key === startedKey ? running.step : null;

  const start = (startAt: number) => {
    // The objects of the tour are in the main net.
    editor.navigate({ componentId: null });
    const started = tours.start({ ...tour, startAt });
    setStartedKey(started.applied ? started.value.key : null);
  };

  return (
    <section aria-labelledby={titleId} className={cardStyle}>
      <div className={headerStyle}>
        <span id={titleId} className={titleStyle}>
          {tour.title}
        </span>
        <Button size="sm" onClick={() => start(0)}>
          Show me
        </Button>
      </div>
      <ol className={stepsStyle}>
        {tour.steps.map(({ text }, index) => (
          <li key={text}>
            <button
              type="button"
              className={stepStyle}
              aria-current={index === currentStep ? "step" : undefined}
              onClick={() => start(index)}
            >
              {text}
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
};
