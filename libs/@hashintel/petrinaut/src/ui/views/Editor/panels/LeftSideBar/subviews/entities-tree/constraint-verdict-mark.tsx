import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  useConstraintVerdict,
  verdictSentence,
} from "../../../../shared/constraint-verdict";

import type { ExpressionVerdict } from "../../../../../../expression-editor/expression-editor";
import type { ComponentProps } from "react";

const markStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "neutral.s70",
  '&[data-verdict="holds"]': { color: "green.s100" },
  '&[data-verdict="fails"]': { color: "red.s90" },
  '&[data-verdict="unjudged"]': { color: "orange.s110" },
});

/** One shape per state, so the mark does not rest on its colour. */
const markIcons: Record<
  ExpressionVerdict["state"],
  ComponentProps<typeof Icon>["name"]
> = {
  holds: "circleCheck",
  fails: "circleClose",
  open: "circle",
  unjudged: "warning",
};

/**
 * What the current run says of a constraint, at the end of its row. Nothing
 * where the run says nothing of it.
 */
export const ConstraintVerdictMark: React.FC<{ id: string }> = ({ id }) => {
  const verdict = useConstraintVerdict(id);
  if (verdict === null) {
    return null;
  }
  const sentence = verdictSentence(verdict);
  return (
    <span
      role="img"
      aria-label={sentence}
      title={sentence}
      className={markStyle}
      data-verdict={verdict.state}
    >
      <Icon name={markIcons[verdict.state]} size="xs" />
    </span>
  );
};
