/**
 * The bench the stories of the expression editor share: the model the editor
 * reads, editable on the left, and beside the editor what the text becomes.
 */
import { useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  analyzeExpression,
  convertExpressionText,
  evaluateExpression,
  valuesOfModel,
  type ConstraintNode,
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

export type PlaygroundPreset = {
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

const valueCellStyle = css({
  flex: "[0 0 64px]",
  textAlign: "right",
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s80",
});

const seriesColors = ["#2563eb", "#dc2626", "#059669", "#d97706", "#7c3aed"];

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

const short = (value: number | null | undefined): string =>
  typeof value === "number" && Number.isFinite(value)
    ? String(Number(value.toPrecision(4)))
    : "–";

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

const printWindow = (window: { from: number; to: number } | null): string =>
  window === null ? "" : `[${window.from}, ${window.to}]`;

/** A formula over atoms, written with the names of its nodes. */
const printFormula = (node: ConstraintNode): string => {
  switch (node.kind) {
    case "atom":
      return `a${node.atom}`;
    case "constant":
      return String(node.value);
    case "not":
      return `not ${printFormula(node.operand)}`;
    case "and":
    case "or":
      return `(${node.operands.map(printFormula).join(` ${node.kind} `)})`;
    case "implies":
      return `(${printFormula(node.left)} implies ${printFormula(node.right)})`;
    case "always":
    case "eventually":
      return `${node.kind}${printWindow(node.window)} ${printFormula(node.operand)}`;
    case "until":
      return `(${printFormula(node.hold)} until${printWindow(node.window)} ${printFormula(node.release)})`;
  }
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

type ModelPlace = ExpressionModel["places"][number];

/**
 * A place as the bench edits it: the attributes of its tokens and the tokens
 * themselves are texts, so that a half-typed one is kept as typed.
 */
type BenchPlace = {
  name: string;
  count: number | null;
  /** Names separated by commas. A name that ends in `?` is a condition. */
  attributes: string;
  /** One token per line: its values in the order of the attributes. */
  tokens: string;
};

const toBenchPlace = (place: ModelPlace): BenchPlace => {
  const attributes = place.attributes ?? [];
  return {
    name: place.name,
    count: place.count ?? 0,
    attributes: attributes
      .map(({ name, type }) => (type === "boolean" ? `${name}?` : name))
      .join(", "),
    tokens: (place.tokens ?? [])
      .map((token) => attributes.map(({ name }) => token[name]).join(", "))
      .join("\n"),
  };
};

const toModelPlace = (place: BenchPlace): ModelPlace => {
  const attributes = place.attributes
    .split(",")
    .map((written) => written.trim())
    .filter((written) => written !== "" && written !== "?")
    .map((written) =>
      written.endsWith("?")
        ? { name: written.slice(0, -1), type: "boolean" as const }
        : { name: written, type: "number" as const },
    );
  if (attributes.length === 0) {
    return { name: place.name, count: place.count };
  }
  return {
    name: place.name,
    attributes,
    tokens: place.tokens
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => {
        const cells = line.split(",").map((cell) => cell.trim());
        return Object.fromEntries(
          attributes.map(({ name, type }, index) => [
            name,
            type === "boolean"
              ? cells[index] === "true"
              : (toNumber(cells[index] ?? "") ?? 0),
          ]),
        );
      }),
  };
};

const chartWidth = 560;
const chartHeight = 150;

/** The places of a run over time, and under them where the constraint holds, sample by sample. */
const RunChart: React.FC<{
  run: PlaygroundRun;
  /** Whether the constraint holds judged from each sample, or null where it cannot be judged. */
  verdicts: (boolean | null)[];
}> = ({ run, verdicts }) => {
  const names = Object.keys(run.series);
  const highest = Math.max(1, ...names.flatMap((name) => run.series[name]!));
  const lastTime = run.times.at(-1) ?? 1;
  const x = (time: number) => (time / lastTime) * chartWidth;
  const y = (value: number) => chartHeight - (value / highest) * chartHeight;
  const step = chartWidth / Math.max(1, run.times.length - 1);

  return (
    <div className={columnStyle} style={{ gap: 6 }}>
      <svg
        viewBox={`0 0 ${chartWidth} ${chartHeight + 14}`}
        width="100%"
        role="img"
        aria-label="The sample run"
      >
        {names.map((name, index) => (
          <polyline
            key={name}
            fill="none"
            stroke={seriesColors[index % seriesColors.length]}
            strokeWidth="1.5"
            points={run.series[name]!.map(
              (value, sample) =>
                `${x(run.times[sample]!).toFixed(1)},${y(value).toFixed(1)}`,
            ).join(" ")}
          />
        ))}
        {verdicts.map((holds, sample) => (
          <rect
            // oxlint-disable-next-line react/no-array-index-key
            key={sample}
            x={x(run.times[sample]!) - step / 2}
            y={chartHeight + 6}
            width={step}
            height="8"
            fill={holds === null ? "#d4d4d8" : holds ? "#10b981" : "#ef4444"}
          />
        ))}
      </svg>
      <div className={rowStyle} style={{ flexWrap: "wrap", gap: 12 }}>
        {names.map((name, index) => (
          <span key={name} className={mutedStyle}>
            <span style={{ color: seriesColors[index % seriesColors.length] }}>
              ━
            </span>{" "}
            {name}
          </span>
        ))}
        <span className={mutedStyle}>
          Strip: the constraint judged from each instant, 0 to {lastTime}.
        </span>
      </div>
    </div>
  );
};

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
  const assistant =
    givenAssistant ??
    anthropicAssistant(
      apiKey,
      "Type an Anthropic API key under Assistant, on the left, to have Claude write the expression.",
    );
  const [places, setPlaces] = useState(() =>
    preset.model.places.map(toBenchPlace),
  );
  const [named, setNamed] = useState({
    parameters: preset.model.parameters,
    metrics: preset.model.metrics,
  });
  const [text, setText] = useState(preset.expression);
  const model: ExpressionModel = { places: places.map(toModelPlace), ...named };

  const target: ExpressionTarget =
    kind === "metric"
      ? { kind: "metric", self: preset.self }
      : { kind: "constraint" };
  const analysis = analyzeExpression(text, model, target, dialect);
  const otherDialect: ExpressionDialect =
    dialect === "formula" ? "fluent" : "formula";
  const inOtherStyle = convertExpressionText(
    text,
    model,
    target,
    dialect,
    otherDialect,
  );
  const values = valuesOfModel(model);
  const run = kind === "constraint" ? preset.simulate?.(model) : undefined;
  const trace = run ? traceOf(model, run) : undefined;
  const { tree, references, lowered } = analysis;
  const judged = analysis.diagnostics.length === 0 && tree !== null;
  const verdicts =
    trace && run
      ? run.times.map((_, sample) => {
          const holds = judged
            ? evaluateExpression(tree, references, { trace, at: sample })
            : null;
          return typeof holds === "boolean" ? holds : null;
        })
      : [];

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
          entries={places}
          blank={{ name: "", count: 0, attributes: "", tokens: "" }}
          onChange={setPlaces}
        >
          {(place, set) => {
            const tokens = toModelPlace(place).tokens;
            return (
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
                  value={tokens ? tokens.length : (place.count ?? "")}
                  disabled={tokens !== undefined}
                  onChange={(event) =>
                    set({ ...place, count: toNumber(event.target.value) })
                  }
                />
                <input
                  className={inputStyle}
                  style={{ flex: "1 0 100%", order: 1 }}
                  aria-label="Token attributes"
                  placeholder="Attributes of its tokens: wait, urgent?"
                  value={place.attributes}
                  onChange={(event) =>
                    set({ ...place, attributes: event.target.value })
                  }
                />
                {tokens ? (
                  <textarea
                    className={inputStyle}
                    style={{ flex: "1 0 100%", order: 2, resize: "vertical" }}
                    aria-label="Tokens"
                    placeholder="One token per line: 12, true"
                    rows={Math.min(6, Math.max(2, tokens.length))}
                    value={place.tokens}
                    onChange={(event) =>
                      set({ ...place, tokens: event.target.value })
                    }
                  />
                ) : null}
              </>
            );
          }}
        </ModelList>
        <ModelList
          title="Parameters"
          entries={model.parameters}
          blank={{ variableName: "", value: 0 }}
          onChange={(parameters) => setNamed({ ...named, parameters })}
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
          onChange={(metrics) => setNamed({ ...named, metrics })}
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
              <span className={valueCellStyle}>
                {metric.name === preset.self
                  ? "this one"
                  : short(values.metric(metric.name))}
              </span>
            </>
          )}
        </ModelList>
        <span className={mutedStyle}>
          A place with attributes lists its tokens one per line, in the order of
          the attributes; an attribute that ends in ? is a condition. A metric
          with a greyed expression is written in TypeScript: an expression
          cannot read it.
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
          run={trace ? { trace, name: "the sample run" } : undefined}
          readOnly={readOnly}
          assistant={assistant}
        />

        {run ? (
          <div className={panelStyle}>
            <span className={headingStyle}>Sample run</span>
            <RunChart run={run} verdicts={verdicts} />
          </div>
        ) : null}

        <div className={panelStyle}>
          <span className={headingStyle}>What the text becomes</span>
          <span className={mutedStyle}>Formatted, as the field leaves it</span>
          <pre className={codeStyle}>{analysis.formatted ?? "–"}</pre>
          <span className={mutedStyle}>
            {otherDialect === "fluent"
              ? "The same in the fluent style"
              : "The same as a formula"}
          </span>
          <pre className={codeStyle}>
            {inOtherStyle ??
              (analysis.formatted === null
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
          {lowered?.kind === "constraint" ? (
            <>
              <span className={mutedStyle}>
                Atoms: what a run observes at each instant, as a margin that is
                zero or more where the comparison holds
              </span>
              <pre className={codeStyle}>
                {lowered.program.atoms.length === 0
                  ? "–"
                  : lowered.program.atoms
                      .map(
                        (atom, index) =>
                          `a${index}  ${text.slice(atom.from, atom.to)}\n    ${atom.margin}`,
                      )
                      .join("\n")}
              </pre>
              <span className={mutedStyle}>
                Formula over the atoms, reading{" "}
                {lowered.program.horizon === null
                  ? "to the end of the run"
                  : `${lowered.program.horizon} time units ahead`}
              </span>
              <pre className={codeStyle}>
                {printFormula(lowered.program.formula)}
              </pre>
            </>
          ) : null}
          {lowered === null && tree !== null ? (
            <span className={mutedStyle}>
              Nothing is lowered while the text does not check.
            </span>
          ) : null}
          <details>
            <summary className={mutedStyle}>Syntax tree</summary>
            <pre className={codeStyle}>{JSON.stringify(tree, null, 2)}</pre>
          </details>
        </div>
      </div>
    </div>
  );
};
