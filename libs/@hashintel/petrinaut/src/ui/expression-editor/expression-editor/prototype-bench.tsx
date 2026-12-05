/**
 * The bench the stories of the three prototypes of the field share: one
 * field in a box that can be dragged narrower, in the font the story picks,
 * above what the prototype does and the names its model has.
 */
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  valuesOfModel,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
  type ExpressionTrace,
} from "@hashintel/petrinaut-core";

import { ExpressionEditor } from "../expression-editor";
import { SlotExpressionEditor } from "../slot-expression-editor";
import { blockDesign } from "./designs/block";
import { inlineDesign } from "./designs/inline";

import type { PlaygroundRun } from "./playground";
import type { ExpressionRun } from "./result";

export type Prototype = "today" | "inline" | "block" | "slots";

type BenchPreset = {
  model: ExpressionModel;
  /** The text the field opens with. */
  expression: string;
  /** Computes a run from the model, for a constraint to be judged on. */
  simulate?: (model: ExpressionModel) => PlaygroundRun;
};

/** What every prototype is given: the props of the field of the editor. */
type FieldProps = {
  label: string;
  value: string;
  onChange: (text: string) => void;
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
  valueContext: string;
  run?: ExpressionRun;
};

const TodayField: React.FC<FieldProps> = (props) => (
  <ExpressionEditor {...props} />
);

const InlineField: React.FC<FieldProps> = (props) => (
  <ExpressionEditor {...props} design={inlineDesign} />
);

const BlockField: React.FC<FieldProps> = (props) => (
  <ExpressionEditor {...props} design={blockDesign} />
);

const prototypes: Record<
  Prototype,
  { title: string; does: string[]; Field: React.FC<FieldProps> }
> = {
  today: {
    title: "Today",
    does: ["The field as the editor has it, for comparison."],
    Field: TodayField,
  },
  inline: {
    title: "A. Text that breaks between arguments",
    does: [
      "A line ends after a comma or an operator of a long call. A chip and a short call never split.",
      "A frame is one box: where it takes two lines, each line has a closed piece of it.",
      "Alt+↑ grows the selection to the node around it, Alt+↓ goes back.",
      "Tab and Shift+Tab step between arguments. A missing argument is a named slot.",
      "Backspace on a parenthesis selects the call. A double click on a name does too.",
    ],
    Field: InlineField,
  },
  block: {
    title: "B. Text laid out by the formatter",
    does: [
      "A call that does not fit takes a line per argument, a step in. The line breaks are in the text.",
      "A frame is a box drawn behind its lines.",
      "The text is laid out again when a line runs past the field while typing, and for the width of the field when it is left or resized.",
      "The same keys as A: Alt+↑ and Alt+↓, Tab and Shift+Tab, Backspace on a parenthesis.",
    ],
    Field: BlockField,
  },
  slots: {
    title: "C. Slots on the tree",
    does: [
      "The expression is drawn as its tree: every call is a box, and boxes wrap as boxes.",
      "← and → step through the values, ↑ selects the node around, ↓ the first node inside.",
      "Enter or any letter opens the selected node as a small text field, with the completion of the whole field. Enter there goes on to the next place to fill, Esc gives the edit up.",
      "An operator key writes the operator after the node and opens its right side. A comma opens a new argument. Backspace removes the node.",
      "A place still to fill is a named slot. A click opens it.",
      "Undo and redo step through the edits of the tree. Inside a slot they step through what was typed there.",
    ],
    Field: SlotExpressionEditor,
  },
};

const layoutStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "5",
  padding: "6",
  fontSize: "sm",
  color: "neutral.s120",
});

const headingStyle = css({
  fontSize: "xs",
  fontWeight: "semibold",
  letterSpacing: "[0.06em]",
  textTransform: "uppercase",
  color: "neutral.s100",
});

/** The box the field is in. Its corner drags it narrower or wider. */
const frameStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  minWidth: "[220px]",
  maxWidth: "full",
  padding: "3",
  paddingBottom: "4",
  borderRadius: "lg",
  borderWidth: "[1px]",
  borderStyle: "dashed",
  borderColor: "neutral.a40",
  resize: "horizontal",
  overflow: "hidden",
});

const notesStyle = css({
  margin: "[0]",
  paddingLeft: "4",
  listStyleType: "disc",
  fontSize: "xs",
  lineHeight: "[1.6]",
  color: "neutral.s100",
  maxWidth: "[640px]",
});

const namesStyle = css({
  display: "flex",
  flexWrap: "wrap",
  gap: "1.5",
  rowGap: "1",
  fontSize: "xs",
  color: "neutral.s100",
});

const nameStyle = css({
  paddingX: "1.5",
  borderRadius: "sm",
  backgroundColor: "neutral.a20",
  fontFamily: "mono",
  color: "neutral.s120",
});

const fonts = {
  body: "var(--fonts-body)",
  mono: "var(--fonts-mono)",
};

const traceOf = (
  model: ExpressionModel,
  run: PlaygroundRun,
): ExpressionTrace => ({
  times: run.times,
  valuesAt: (sample) =>
    valuesOfModel({
      ...model,
      places: model.places.map((place) => {
        const count = run.series[place.name]?.[sample];
        return count === undefined ? place : { name: place.name, count };
      }),
    }),
});

/** The names an expression of the model can read, as it writes them. */
const namesOf = (model: ExpressionModel): string[] => [
  ...model.places.flatMap((place) => [
    place.name,
    ...(place.attributes ?? []).map((attribute) => `.${attribute.name}`),
  ]),
  ...model.parameters.map((parameter) => parameter.variableName),
  ...model.metrics
    .filter((metric) => metric.expression !== null)
    .map((metric) => metric.name),
];

/** One prototype of the field, in a box of a width to drag. */
const BenchField: React.FC<{
  prototype: Prototype;
  kind: ExpressionTarget["kind"];
  preset: BenchPreset;
  dialect: ExpressionDialect;
  font: keyof typeof fonts;
  width: number;
}> = ({ prototype, kind, preset, dialect, font, width }) => {
  const [text, setText] = useState(preset.expression);
  const { title, does, Field } = prototypes[prototype];
  const { model } = preset;
  const run = kind === "constraint" ? preset.simulate?.(model) : undefined;
  return (
    <div
      className={css({ display: "flex", flexDirection: "column", gap: "2" })}
    >
      <span className={headingStyle}>{title}</span>
      <div
        className={frameStyle}
        style={{ width, ["--expression-font" as string]: fonts[font] }}
      >
        <Field
          label={kind === "metric" ? "Metric expression" : "Constraint"}
          value={text}
          onChange={setText}
          model={model}
          target={{ kind }}
          dialect={dialect}
          valueContext="the model"
          run={
            run
              ? { trace: traceOf(model, run), name: "the sample run" }
              : undefined
          }
        />
      </div>
      <ul className={notesStyle}>
        {does.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </div>
  );
};

/** One or several prototypes of the field on the same text, each in its own box. */
export const PrototypeBench: React.FC<{
  prototypes: readonly Prototype[];
  kind: ExpressionTarget["kind"];
  preset: BenchPreset;
  /** How the expression is written. A formula where it is not said. */
  dialect?: ExpressionDialect;
  /** The one font of the field: the body font or the code font. */
  font?: keyof typeof fonts;
  /** How wide the box of the field starts, in pixels. */
  width?: number;
}> = ({
  prototypes: shown,
  kind,
  preset,
  dialect = "formula",
  font = "body",
  width = 420,
}) => (
  <div className={layoutStyle}>
    {shown.map((prototype) => (
      <BenchField
        // A field starts again when the story changes its text or its style.
        key={`${prototype}:${dialect}:${preset.expression}`}
        prototype={prototype}
        kind={kind}
        preset={preset}
        dialect={dialect}
        font={font}
        width={width}
      />
    ))}
    <div className={namesStyle}>
      <span>Names of the model:</span>
      {namesOf(preset.model).map((name) => (
        <span key={name} className={nameStyle}>
          {name}
        </span>
      ))}
    </div>
  </div>
);
