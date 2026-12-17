import { createContext, use, useEffect, useEffectEvent, useRef } from "react";

/**
 * Called after Markdown swaps in output that arrived after it first drew (a
 * diagram drawn once its renderer loads, a reply drawn again once the
 * Markdown renderer loads, code highlighted once the highlighter loads), so
 * the transcript can follow its end. Outside a transcript it does nothing.
 */
export const MarkdownLateLayoutContext = createContext<() => void>(() => {});

/**
 * Signals `MarkdownLateLayoutContext` after each commit in which `output`
 * changed from what the component first rendered, ignoring `null` and
 * `undefined` (nothing new drawn). Runs as an effect: the DOM holds the new
 * output by then, and the transcript waits a frame for layout anyway.
 */
export const useLateLayoutSignal = (output: unknown) => {
  const signalLateLayout = use(MarkdownLateLayoutContext);
  const onLateOutput = useEffectEvent(signalLateLayout);
  const firstOutput = useRef(output);

  useEffect(() => {
    if (
      output !== firstOutput.current &&
      output !== null &&
      output !== undefined
    ) {
      onLateOutput();
    }
  }, [output]);
};
