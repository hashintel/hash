/**
 * The bench the stories of the expression editor share: the model the editor
 * reads, editable on the left, and beside the editor what the text becomes.
 */
import { useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  analyzeExpression,
  convertExpressionText,
  valuesOfModel,
  type ExpressionDialect,
  type ExpressionModel,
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
  flexWrap: "wrap",
  gap: "1.5",
  alignItems: "center",
});

const inputStyle = css({
  minWidth: "[0]",
  flex: "[1]",
  paddingX: "2",
  paddingY: "1",
  borderRadius: "md",
  borderWidth: "[1px]",
  borderColor: "neutral.a40",
  fontSize: "xs",
  fontFamily: "mono",
  backgroundColor: "neutral.s00",
});

const numberInputStyle = css({ flex: "[0 0 72px]", textAlign: "right" });

const smallButtonStyle = css({
  flexShrink: "0",
  paddingX: "1.5",
  borderRadius: "sm",
  fontSize: "xs",
  color: "neutral.s80",
  cursor: "pointer",
  _hover: { backgroundColor: "neutral.a20", color: "neutral.s120" },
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

const toNumber = (text: string): number | null => {
  const value = Number(text);
  return text.trim() === "" || !Number.isFinite(value) ? null : value;
};

/** A list of the model, one row per entry, with a button to add one and one to remove each. */
const ModelList = <Entry,>({
  title,
  entries,
  onChange,
  blank,
  children,
}: {
  title: string;
  entries: readonly Entry[];
  onChange: (entries: Entry[]) => void;
  blank: Entry;
  /** The inputs of one row. `set` replaces the entry. */
  children: (entry: Entry, set: (entry: Entry) => void) => React.ReactNode;
}) => (
  <div className={panelStyle}>
    <div className={rowStyle}>
      <span className={headingStyle} style={{ flex: 1 }}>
        {title}
      </span>
      <button
        type="button"
        className={smallButtonStyle}
        aria-label={`Add to ${title}`}
        onClick={() => onChange([...entries, blank])}
      >
        + Add
      </button>
    </div>
    {entries.map((entry, index) => (
      // The rows have no identity but their position: a name is being typed.
      // oxlint-disable-next-line react/no-array-index-key
      <div key={index} className={rowStyle}>
        {children(entry, (next) =>
          onChange(entries.map((other, at) => (at === index ? next : other))),
        )}
        <button
          type="button"
          className={smallButtonStyle}
          aria-label="Remove"
          onClick={() => onChange(entries.filter((_, at) => at !== index))}
        >
          ×
        </button>
      </div>
    ))}
  </div>
);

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

/**
 * An expression editor beside the model it reads. Every list on the left can
 * be edited, and the editor, its completion and its result follow.
 */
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
  const [model, setModel] = useState(preset.model);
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
  const { formatted, lowered } = analyzeExpression(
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
        <ModelList
          title="Places"
          entries={model.places}
          blank={{ name: "", count: 0 }}
          onChange={(places) => setModel({ ...model, places })}
        >
          {(place, set) => (
            <>
              <input
                className={inputStyle}
                aria-label="Place name"
                placeholder="Name"
                value={place.name}
                onChange={(event) =>
                  set({ ...place, name: event.target.value })
                }
              />
              <input
                className={`${inputStyle} ${numberInputStyle}`}
                aria-label="Token count"
                value={place.tokens?.length ?? place.count ?? ""}
                disabled={Boolean(place.tokens)}
                onChange={(event) =>
                  set({ ...place, count: toNumber(event.target.value) })
                }
              />
            </>
          )}
        </ModelList>
        <ModelList
          title="Parameters"
          entries={model.parameters}
          blank={{ variableName: "", value: 0 }}
          onChange={(parameters) => setModel({ ...model, parameters })}
        >
          {(parameter, set) => (
            <>
              <input
                className={inputStyle}
                aria-label="Parameter name"
                placeholder="variable_name"
                value={parameter.variableName}
                onChange={(event) =>
                  set({ ...parameter, variableName: event.target.value })
                }
              />
              <input
                className={`${inputStyle} ${numberInputStyle}`}
                aria-label="Parameter value"
                value={parameter.value ?? ""}
                onChange={(event) =>
                  set({ ...parameter, value: toNumber(event.target.value) })
                }
              />
            </>
          )}
        </ModelList>
        <ModelList
          title="Metrics"
          entries={model.metrics}
          blank={{ name: "", expression: "" }}
          onChange={(metrics) => setModel({ ...model, metrics })}
        >
          {(metric, set) => (
            <>
              <input
                className={inputStyle}
                aria-label="Metric name"
                placeholder="Name"
                value={metric.name}
                onChange={(event) =>
                  set({ ...metric, name: event.target.value })
                }
              />
              <input
                className={inputStyle}
                style={{ flex: "1 0 100%", order: 1 }}
                aria-label="Metric expression"
                placeholder="Written in TypeScript"
                value={metric.expression ?? ""}
                disabled={metric.expression === null}
                onChange={(event) =>
                  set({ ...metric, expression: event.target.value })
                }
              />
            </>
          )}
        </ModelList>
        <span className={mutedStyle}>
          A place whose tokens carry attributes counts them. A metric with a
          greyed expression is written in TypeScript: an expression cannot read
          it.
        </span>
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
          <pre className={codeStyle}>
            {inOtherStyle ??
              (formatted === null
                ? "–"
                : "No formula says this: it reads the token of a function around the one it is in.")}
          </pre>
          {lowered?.kind === "metric" ? (
            <>
              <span className={mutedStyle}>
                The metric function, on the surface the simulator compiles
              </span>
              <pre className={codeStyle}>{lowered.body}</pre>
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
