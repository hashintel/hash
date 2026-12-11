import { defaultDirectiveFormatter } from "@assistant-ui/react";

import { isReferenceKind } from "@hashintel/brunch-agent";
import { css } from "@hashintel/ds-helpers/css";

import type { ComponentPropsWithoutRef } from "react";

const referenceStyle = css({
  display: "inline",
  paddingX: "1",
  borderRadius: "sm",
  backgroundColor: "blue.bg.subtle",
  color: "blue.fg.heading",
  boxDecorationBreak: "clone",
});

/**
 * A person's message text with each reference they chose drawn as its
 * readable name. The text keeps its directives (the reference's kind, name and
 * id, as the composer wrote them with assistant-ui's directive formatter);
 * only what the person reads changes. A directive of a kind Brunch does not
 * recognise stays text, and text without a reference shows exactly as sent.
 */
export const UserMessageText = ({
  children,
  ...props
}: Omit<ComponentPropsWithoutRef<"div">, "children"> & {
  /** The message part's text, from `MessagePartPrimitive.Text`. */
  readonly children?: string;
}) => {
  const text = children ?? "";
  const segments = defaultDirectiveFormatter.parse(text);
  if (
    !segments.some(
      (segment) => segment.kind === "mention" && isReferenceKind(segment.type),
    )
  ) {
    return <div {...props}>{text}</div>;
  }
  // A reference's key is its kind, id and how many times it came before.
  const seen = new Map<string, number>();
  const shown = segments.map((segment) => {
    if (segment.kind === "text") return segment.text;
    // The formatter's own spelling of a directive Brunch doesn't recognise.
    if (!isReferenceKind(segment.type))
      return defaultDirectiveFormatter.serialize(segment);
    const reference = `${segment.type}:${segment.id}`;
    const occurrence = seen.get(reference) ?? 0;
    seen.set(reference, occurrence + 1);
    return (
      <span
        key={`${reference}:${occurrence}`}
        className={referenceStyle}
        data-reference={segment.type}
      >
        {segment.label}
      </span>
    );
  });
  return <div {...props}>{shown}</div>;
};
