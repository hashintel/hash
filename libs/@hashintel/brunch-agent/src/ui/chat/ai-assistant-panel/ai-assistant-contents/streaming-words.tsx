import { css } from "@hashintel/ds-helpers/css";

/** Text that grows word by word while it streams, each new word fading in. */
export const StreamingWords = ({
  text,
  streaming,
}: {
  text: string;
  streaming: boolean;
}) =>
  streaming
    ? [...text.matchAll(/\S+\s*|\s+/gu)].map((word) => (
        <span
          key={word.index}
          data-streamed-word
          className={css({
            animation: "[petrinautComposerActionSwap 180ms ease-out]",
            "@media (prefers-reduced-motion: reduce)": { animation: "none" },
          })}
        >
          {word[0]}
        </span>
      ))
    : text;
