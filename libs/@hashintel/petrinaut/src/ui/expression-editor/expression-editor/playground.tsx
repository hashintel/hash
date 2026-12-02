/**
 * The bench the stories of the expression editor share: the model the editor
 * reads on the left, and beside the editor what the text becomes.
 */
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import { useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  analyzeExpression,
  convertExpressionText,
  valuesOfModel,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionNode,
  type ExpressionTarget,
  type ExpressionTrace,
} from "@hashintel/petrinaut-core";

import { ExpressionEditor } from "../expression-editor";
import { anthropicAssistant, type ExpressionAssistant } from "./assistant";

/** The counts of each place at each sample of a run. */
export type PlaygroundRun = {
  times: number[];
  series: Record<string, number[]>;
};

type PlaygroundPreset = {
  model: ExpressionModel;
  /** The text the editor opens with. */
  expression: string;
  /** For a metric: the name of the metric being written. */
  self?: string;
  /** Computes a run from the model, for a constraint to be judged on. */
  simulate?: (model: ExpressionModel) => PlaygroundRun;
};

const layoutStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(280px, 340px) minmax(0, 1fr)]",
  gap: "6",
  alignItems: "start",
  padding: "6",
  fontSize: "sm",
  color: "neutral.s120",
});

const columnStyle = css({ display: "flex", flexDirection: "column", gap: "4" });

const headingStyle = css({
  fontSize: "xs",
  fontWeight: "semibold",
  letterSpacing: "[0.06em]",
  textTransform: "uppercase",
  color: "neutral.s100",
});

const panelStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  padding: "3",
  borderRadius: "lg",
  borderWidth: "[1px]",
  borderColor: "neutral.a30",
  backgroundColor: "neutral.s00",
});

const rowStyle = css({
  display: "flex",
  gap: "2",
  justifyContent: "space-between",
  fontFamily: "mono",
  fontSize: "xs",
});

const inputStyle = css({
  paddingX: "2",
  paddingY: "1",
  borderRadius: "md",
  borderWidth: "[1px]",
  borderColor: "neutral.a40",
  fontSize: "xs",
  fontFamily: "mono",
  backgroundColor: "neutral.s00",
});

const mutedStyle = css({ fontSize: "xs", color: "neutral.s100" });

const codeStyle = css({
  margin: "[0]",
  padding: "2",
  borderRadius: "md",
  backgroundColor: "neutral.a10",
  fontFamily: "mono",
  fontSize: "xs",
  lineHeight: "[1.5]",
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
});

/** Where the bench keeps the key of the Anthropic API, in this browser. */
const keyStorage = "petrinaut:expression-bench:anthropic-api-key";

const readStoredKey = (): string => {
  try {
    return localStorage.getItem(keyStorage) ?? "";
  } catch {
    return "";
  }
};

const storeKey = (key: string): void => {
  try {
    localStorage.setItem(keyStorage, key);
  } catch {
    // The key then lasts as long as the page.
  }
};

/** The names an expression can read, each with what it stands for. */
const namesOf = (
  model: ExpressionModel,
): { title: string; names: [name: string, stands: string][] }[] => [
  {
    title: "Places",
    names: model.places.map((place) => [
      place.name,
      [
        `${place.tokens?.length ?? place.count ?? "?"} tokens`,
        ...(place.attributes ?? []).map((attribute) => `.${attribute.name}`),
      ].join(" "),
    ]),
  },
  {
    title: "Parameters",
    names: model.parameters.map((parameter) => [
      parameter.variableName,
      String(parameter.value ?? "–"),
    ]),
  },
  {
    title: "Metrics",
    names: model.metrics.map((metric) => [
      metric.name,
      metric.expression ?? "written in TypeScript",
    ]),
  },
];

/** What a node is beside its kind: its value, its name or its operator. */
const labelOf = (node: ExpressionNode): string => {
  switch (node.kind) {
    case "number":
    case "boolean":
      return String(node.value);
    case "reference":
    case "let":
      return node.name;
    case "unary":
    case "binary":
      return node.operator;
    case "call":
      return node.method ? `.${node.callee}` : node.callee;
    case "access":
    case "path":
      return `.${node.attribute}`;
    case "group":
    case "missing":
      return "";
  }
};

/** The nodes a node is made of, in the order of the text. */
const partsOf = (node: ExpressionNode): ExpressionNode[] => {
  switch (node.kind) {
    case "unary":
      return [node.operand];
    case "binary":
      return [node.left, node.right];
    case "call":
      return node.args;
    case "access":
      return [node.target];
    case "let":
      return [node.value, node.body];
    case "group":
      return [node.inner];
    case "number":
    case "boolean":
    case "reference":
    case "path":
    case "missing":
      return [];
  }
};

/**
 * A tree as an outline, one node per line under the node it is part of.
 * `indent` is what the lines of the node's parts start with.
 */
const outlineOf = (node: ExpressionNode, indent = ""): string[] => {
  const parts = partsOf(node);
  return [
    `${node.kind} ${labelOf(node)}`.trimEnd(),
    ...parts.flatMap((part, index) => {
      const last = index === parts.length - 1;
      const [first, ...rest] = outlineOf(
        part,
        `${indent}${last ? "   " : "│  "}`,
      );
      return [`${indent}${last ? "└─ " : "├─ "}${first}`, ...rest];
    }),
  ];
};

const traceOf = (
  model: ExpressionModel,
  run: PlaygroundRun,
): ExpressionTrace => ({
  times: run.times,
  // A place the run has a series for holds that many tokens at each sample.
  valuesAt: (sample) =>
    valuesOfModel({
      ...model,
      places: model.places.map((place) => {
        const count = run.series[place.name]?.[sample];
        return count === undefined ? place : { name: place.name, count };
      }),
    }),
});

/** An expression editor beside the model it reads. */
export const ExpressionPlayground: React.FC<{
  kind: ExpressionTarget["kind"];
  preset: PlaygroundPreset;
  /** How the expression is written. A formula where it is not said. */
  dialect?: ExpressionDialect;
  readOnly?: boolean;
  /**
   * Who writes the expression from a request in words. Claude, with the key
   * typed on the left, where it is not given.
   */
  assistant?: ExpressionAssistant;
}> = ({
  kind,
  preset,
  dialect = "formula",
  readOnly = false,
  assistant: givenAssistant,
}) => {
  const [apiKey, setApiKey] = useState(readStoredKey);
  const { model } = preset;
  const [text, setText] = useState(preset.expression);
  const assistant =
    givenAssistant ??
    anthropicAssistant(
      apiKey,
      "Type an Anthropic API key under Assistant, on the left, to have Claude write the expression.",
    );
  const target: ExpressionTarget =
    kind === "metric"
      ? { kind: "metric", self: preset.self }
      : { kind: "constraint" };
  const { tree, formatted, lowered } = analyzeExpression(
    text,
    model,
    target,
    dialect,
  );
  const otherDialect: ExpressionDialect =
    dialect === "formula" ? "fluent" : "formula";
  const inOtherStyle = convertExpressionText(
    text,
    model,
    target,
    dialect,
    otherDialect,
  );
  const run = kind === "constraint" ? preset.simulate?.(model) : undefined;

  return (
    <div className={layoutStyle}>
      <div className={columnStyle}>
        {givenAssistant ? null : (
          <div className={panelStyle}>
            <span className={headingStyle}>Assistant</span>
            <input
              className={inputStyle}
              type="password"
              autoComplete="off"
              aria-label="Anthropic API key"
              placeholder="Anthropic API key: sk-ant-…"
              value={apiKey}
              onChange={(event) => {
                setApiKey(event.target.value);
                storeKey(event.target.value);
              }}
            />
            <span className={mutedStyle}>
              The button at the end of the field asks Claude Opus to write the
              expression. The key is kept in this browser and sent to the
              Anthropic API, with the names on this page.
            </span>
          </div>
        )}
        <span className={headingStyle}>The model the editor reads</span>
        {namesOf(model).map(({ title, names }) => (
          <div key={title} className={panelStyle}>
            <span className={headingStyle}>{title}</span>
            {names.map(([name, stands]) => (
              <div key={name} className={rowStyle}>
                <span>{name}</span>
                <span className={mutedStyle}>{stands}</span>
              </div>
            ))}
          </div>
        ))}
      </div>

      <div className={columnStyle}>
        <span className={headingStyle}>
          {kind === "metric"
            ? `Metric${preset.self ? ` "${preset.self}"` : ""}`
            : "Constraint"}
        </span>
        <ExpressionEditor
          label={kind === "metric" ? "Metric expression" : "Constraint"}
          value={text}
          onChange={setText}
          model={model}
          target={target}
          dialect={dialect}
          valueContext="the counts on the left"
          run={
            run
              ? { trace: traceOf(model, run), name: "the sample run" }
              : undefined
          }
          readOnly={readOnly}
          assistant={assistant}
        />
        <div className={panelStyle}>
          <span className={headingStyle}>What the text becomes</span>
          <span className={mutedStyle}>Formatted, as the field leaves it</span>
          <pre className={codeStyle}>{formatted ?? "–"}</pre>
          <span className={mutedStyle}>
            {otherDialect === "fluent"
              ? "The same in the fluent style"
              : "The same as a formula"}
          </span>
          <pre className={codeStyle}>{inOtherStyle ?? "–"}</pre>
          {lowered?.kind === "metric" ? (
            <>
              <span className={mutedStyle}>
                The metric function, on the surface the simulator compiles
              </span>
              <pre className={codeStyle}>{lowered.body}</pre>
            </>
          ) : null}
          <span className={mutedStyle}>The syntax tree</span>
          <pre className={codeStyle}>
            {tree ? outlineOf(tree).join("\n") : "–"}
          </pre>
        </div>
      </div>
    </div>
  );
};
