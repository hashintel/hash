/**
 * The controls a value row gains: a picker for how the value is given
 * (number or distribution), the distribution in statistical notation in the
 * value's own cell, and the panel below the row that edits the
 * distribution — by family and parameters, or as custom code.
 */
import { Select, Toggle } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { CodeEditor } from "../../../monaco/code-editor";
import { describeDistribution, distributionCode } from "./distribution";
import { DistributionEditor } from "./distribution-editor";
import { sourceForMode } from "./value-sources";

import type { ValueKind } from "./distribution";
import type { ValueSource, ValueSourceMode } from "./value-sources";

const MODE_ITEMS: { value: ValueSourceMode; text: string }[] = [
  { value: "number", text: "Number" },
  { value: "distribution", text: "Distribution" },
];

const isMode = (value: string): value is ValueSourceMode =>
  MODE_ITEMS.some((item) => item.value === value);

export const ValueSourceSelect = ({
  name,
  kind,
  source,
  currentText,
  onChange,
  disabled = false,
}: {
  name: string;
  kind: ValueKind;
  source: ValueSource;
  /** The value's expression, seeding the distribution. */
  currentText: string;
  onChange: (next: ValueSource) => void;
  disabled?: boolean;
}) => (
  <Select
    required
    variant="subtle"
    size="xs"
    aria-label={`How ${name} is given`}
    items={MODE_ITEMS}
    value={source.mode}
    disabled={disabled}
    onChange={(mode) => {
      if (isMode(mode) && mode !== source.mode) {
        onChange(sourceForMode(mode, kind, currentText));
      }
    }}
  />
);

const summaryStyle = css({
  display: "block",
  width: "full",
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  paddingX: "2",
  textStyle: "xs",
  fontFamily: "mono",
  color: "neutral.s110",
  lineHeight: "[26px]",
});

/** The value cell's text: the distribution in notation, or custom code. */
export const valueSourceSummary = (source: ValueSource): string => {
  switch (source.mode) {
    case "number":
      return "";
    case "distribution":
      return source.custom
        ? "X ~ custom code"
        : describeDistribution(source.distribution);
  }
};

export const ValueSourceSummary = ({ source }: { source: ValueSource }) => (
  <span className={summaryStyle} title={valueSourceSummary(source)}>
    {valueSourceSummary(source)}
  </span>
);

// As wide as the cell it sits in: the picker and the value together.
const panelStyle = css({
  display: "flex",
  flexDirection: "column",
  width: "full",
  paddingTop: "2",
});

const customRowStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
  minHeight: "[30px]",
});

const customLabelStyle = css({
  textStyle: "sm",
  color: "neutral.s90",
});

const codeStyle = css({
  paddingY: "2",
});

/** The distribution's editor, with custom code as a toggle; nothing for a number. */
export const ValueSourcePanel = ({
  name,
  pathKey,
  kind,
  source,
  onChange,
  disabled = false,
}: {
  name: string;
  /** A stable id for the code editor's document. */
  pathKey: string;
  kind: ValueKind;
  source: ValueSource;
  onChange: (next: ValueSource) => void;
  disabled?: boolean;
}) => {
  if (source.mode === "number") {
    return null;
  }
  return (
    <div className={panelStyle} data-value-source-panel>
      <div className={customRowStyle}>
        <span className={customLabelStyle}>Custom code</span>
        <Toggle
          size="sm"
          aria-label={`Custom code for ${name}`}
          value={source.custom}
          disabled={disabled}
          onChange={(custom) => onChange({ ...source, custom })}
        />
      </div>
      {source.custom ? (
        <div className={codeStyle} data-value-code>
          <CodeEditor
            language="typescript"
            path={`inmemory://value-source/${encodeURIComponent(pathKey)}.ts`}
            value={source.code ?? distributionCode(source.distribution)}
            height="40px"
            autoHeight
            options={{
              ariaLabel: `Code for ${name}`,
              readOnly: disabled,
            }}
            onChange={(code) => onChange({ ...source, code: code ?? "" })}
          />
        </div>
      ) : (
        <DistributionEditor
          name={name}
          kind={kind}
          distribution={source.distribution}
          disabled={disabled}
          // Until the code is edited it follows the distribution.
          onChange={(distribution) => onChange({ ...source, distribution })}
        />
      )}
    </div>
  );
};
