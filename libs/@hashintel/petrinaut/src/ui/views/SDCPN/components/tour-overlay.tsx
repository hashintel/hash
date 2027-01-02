import {
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
} from "react";
import { createPortal } from "react-dom";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useStore } from "../../../../react/shared/use-store";
import { ObjectViewsContext } from "../../../object-views/use-object-view";
import { markFloatingKey } from "../../../shared/floating-keys";
import { useAnimationsEnabled } from "../../../shared/use-animations-enabled";
import { useCanvasInsetsReader } from "../../../shared/use-canvas-insets";
import { TourCardHostContext } from "../../../tour/tour-card-host";
import { TourPlayerContext } from "../../../tour/tour-player-context";
import { WindowFramesContext } from "../../shared/window-frames";
import { clearAreaOf } from "../canvas-viewport";
import { useTourNet } from "../hooks/use-tour-net";
import { followObjects } from "./tour-overlay/follow-objects";

import type { RunningTour } from "../../../tour/tour-player";
import type { Rect } from "@hashintel/petrinaut-core";

const layerStyle = css({
  position: "absolute",
  inset: "[0]",
  overflow: "hidden",
  pointerEvents: "none",
  zIndex: "[calc(var(--z-index-sticky) - 4)]",
});

const cardStyle = css({
  position: "absolute",
  left: "[0]",
  top: "[0]",
  display: "flex",
  flexDirection: "column",
  gap: "2",
  width: "[280px]",
  padding: "3",
  borderRadius: "lg",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  boxShadow: "md",
  textStyle: "sm",
  pointerEvents: "auto",
  outline: "none",
  _focusVisible: {
    outline: "[2px solid {colors.blue.s70}]",
    outlineOffset: "[2px]",
  },
});

const dotStyle = css({
  position: "absolute",
  left: "[-7px]",
  top: "[-7px]",
  width: "[14px]",
  height: "[14px]",
  borderRadius: "full",
  backgroundColor: "orange.s80",
  border: "[2px solid {colors.neutral.s00}]",
  boxShadow: "md",
  "&:not([data-shown])": { display: "none" },
});

const lineStyle = css({
  position: "absolute",
  width: "[100%]",
  height: "[100%]",
  "& path": {
    fill: "[none]",
    stroke: "orange.s80",
    strokeWidth: "[2px]",
  },
});

const rowStyle = css({
  display: "flex",
  flexShrink: "0",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "2",
  textStyle: "xs",
  color: "neutral.s90",
});

const textStyle = css({
  margin: "0",
  // Gives way in a card that is lower than its content.
  minHeight: "[0]",
  maxHeight: "[200px]",
  overflowY: "auto",
  overflowWrap: "anywhere",
  color: "neutral.s120",
});

const buttonsStyle = css({ display: "flex", gap: "1" });

/** Whether Escape may mean something to the element that has the focus, such as a field. */
const takesEscape = (target: EventTarget | null): boolean =>
  target instanceof Element &&
  target.closest(
    'input, textarea, select, [contenteditable]:not([contenteditable="false"])',
  ) !== null;

const TourCard = ({
  running,
  host,
}: {
  running: RunningTour;
  /** What holds the card, if not the canvas. */
  host: HTMLElement | undefined;
}) => {
  const { tour, step, index } = running;
  const { goTo, end } = use(TourPlayerContext);
  const objectViews = use(ObjectViewsContext);
  const windows = use(WindowFramesContext);
  const insets = useCanvasInsetsReader();
  const isAnimated = useAnimationsEnabled();
  const layerRef = useRef<HTMLDivElement>(null);
  const cardRef = useRef<HTMLElement>(null);
  const dotRef = useRef<HTMLDivElement>(null);
  const lineRef = useRef<SVGPathElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  /** Whether the last press on the page was in the editor of this card. */
  const isPressedHereRef = useRef(true);
  const textId = useId();
  const countId = useId();
  const isLast = index === tour.steps.length - 1;

  useEffect(() => objectViews.highlight(step.items), [objectViews, step]);

  const shown = useEffectEvent(() => running);
  const animated = useEffectEvent(() => isAnimated);
  const clearArea = useEffectEvent((canvas: Rect) =>
    clearAreaOf(canvas, insets(), windows.boxes()),
  );
  const objects = useEffectEvent(() =>
    step.items
      .flatMap((item) => objectViews.elementsOf(item))
      .filter((element) => layerRef.current?.parentElement?.contains(element)),
  );
  useLayoutEffect(() => {
    const layer = layerRef.current;
    const card = cardRef.current;
    const dot = dotRef.current;
    const line = lineRef.current;

    return layer && card && dot && line
      ? followObjects({
          layer,
          card,
          dot,
          line,
          shown: () => shown(),
          objects: () => objects(),
          clearArea: (canvas) => clearArea(canvas),
          animated: () => animated(),
        })
      : undefined;
  }, []);

  // The card gives the focus back when it closes.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const focusedBefore = document.activeElement;

    return () => {
      if (
        card?.contains(document.activeElement) &&
        focusedBefore instanceof HTMLElement
      ) {
        focusedBefore.focus({ preventScroll: true });
      }
    };
  }, []);
  // The canvas hides in an `Activity`, which ends this effect. The card stands
  // outside the canvas, where React would leave it on screen.
  useLayoutEffect(() => {
    const card = cardRef.current;
    card?.style.removeProperty("display");

    return () => card?.style.setProperty("display", "none");
  }, []);
  // Each step takes the focus back from outside the card, and from a button it
  // disables, and shows its text from the top. `tour` is new for each start.
  useLayoutEffect(() => {
    const card = cardRef.current;
    const focused = document.activeElement;
    if (!card?.contains(focused) || focused?.matches(":disabled")) {
      card?.focus({ preventScroll: true });
    }
    if (textRef.current) {
      textRef.current.scrollTop = 0;
    }
  }, [tour, step]);

  // A key pressed with the focus on no element belongs to the editor that was
  // pressed last: a page can hold two editors, each with a tour.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      const editor = cardRef.current?.closest(".petrinaut-root");
      isPressedHereRef.current =
        !editor ||
        (event.target instanceof Node && editor.contains(event.target));
    };
    document.addEventListener("pointerdown", onPointerDown, true);

    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, []);

  // On the document, because a press on the canvas or in a window takes the
  // focus from the card. The arrow keys move a selected node, and a window.
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    const target = event.target as Node;
    const isOnCard =
      (target === document.body && isPressedHereRef.current) ||
      cardRef.current?.contains(target);
    const isOnCanvas = layerRef.current?.parentElement?.contains(target);
    const isInWindow = windows.contains(target) && !takesEscape(target);
    const action = {
      Escape: isOnCard || isOnCanvas || isInWindow ? end : undefined,
      ArrowRight: isOnCard ? () => goTo(index + 1) : undefined,
      ArrowLeft: isOnCard ? () => goTo(index - 1) : undefined,
    }[event.key];
    const isChord =
      event.altKey || event.ctrlKey || event.metaKey || event.shiftKey;
    if (action && !isChord && !event.defaultPrevented) {
      event.preventDefault();
      event.stopPropagation();
      action();
    }
  });
  useEffect(() => {
    document.addEventListener("keydown", onKeyDown);

    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  const card = (
    <section
      ref={cardRef}
      role="dialog"
      aria-label={tour.title}
      aria-describedby={`${textId} ${countId}`}
      tabIndex={-1}
      className={cardStyle}
      onKeyDownCapture={markFloatingKey}
    >
      <header className={rowStyle}>
        {tour.title}
        <Button
          size="xxs"
          variant="ghost"
          iconName="close"
          aria-label="End the tour"
          onClick={end}
        />
      </header>
      <p ref={textRef} id={textId} aria-live="polite" className={textStyle}>
        {step.text}
      </p>
      <footer className={rowStyle}>
        <span id={countId}>{`${index + 1} of ${tour.steps.length}`}</span>
        <span className={buttonsStyle}>
          <Button
            size="sm"
            variant="ghost"
            disabled={index === 0}
            onClick={() => goTo(index - 1)}
          >
            Back
          </Button>
          <Button size="sm" onClick={isLast ? end : () => goTo(index + 1)}>
            {isLast ? "Done" : "Next"}
          </Button>
        </span>
      </footer>
    </section>
  );

  // The layer stays over the canvas, for what is measured against it.
  return (
    <div ref={layerRef} className={layerStyle}>
      <svg aria-hidden className={lineStyle}>
        <path ref={lineRef} />
      </svg>
      <div ref={dotRef} className={dotStyle} />
      {host ? createPortal(card, host) : card}
    </div>
  );
};

/** The card of the running tour, over the canvas and beside the objects of its step. */
export const TourOverlay = () => {
  const running = useStore(use(TourPlayerContext).running);
  const host = use(TourCardHostContext);
  useTourNet();

  return running && host !== null && <TourCard running={running} host={host} />;
};
