import { use } from "react";

import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  convertExpressionText,
  DEFAULT_METRIC_CODE,
  readMetricExpression,
  staleMetricCodes,
  writeMetricExpression,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../../react/document/sdcpn-context";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { SimulationContext } from "../../../../../../../react/simulation/context";
import { useUserSettings } from "../../../../../../../react/state/user-settings-context";
import { ExpressionEditor } from "../../../../../../expression-editor/expression-editor";
import { anthropicAssistant } from "../../../../../../expression-editor/expression-editor/assistant";
import { useMetricPropertiesContext } from "../context";

const noteStyle = css({
  marginTop: "2",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s80",
});

type TokenAttribute = NonNullable<
  ExpressionModel["places"][number]["attributes"]
>[number];

const finite = (value: number): number | null =>
  Number.isFinite(value) ? value : null;

/**
 * The metric as an expression over the names of the root net and the other
 * metrics, in the style asked for. The metric's code keeps the text in its
 * first lines and the body lowered from it, so the simulator compiles what
 * it always did. A text kept in the other style is shown converted, and is
 * kept in this one from the first edit.
 */
export const MetricExpressionField: React.FC<{
  dialect: ExpressionDialect;
  labelActions?: React.ReactNode;
}> = ({ dialect, labelActions }) => {
  const { metric, metrics } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const { petriNetDefinition } = use(SDCPNContext);
  const { initialMarking } = use(SimulationContext);
  const anthropicApiKey = useUserSettings(
    (settings) => settings.anthropicApiKey,
  );
  const assistant = anthropicAssistant(
    anthropicApiKey,
    "Add an Anthropic API key in Settings, under Labs, to have Claude write the expression.",
  );

  const tokenTypes = new Map(
    petriNetDefinition.types.map((type) => [type.id, type.elements]),
  );
  const model: ExpressionModel = {
    places: petriNetDefinition.places.map((place) => {
      const marking = initialMarking[place.id];
      const count =
        marking === undefined
          ? 0
          : typeof marking === "number"
            ? marking
            : marking.length;
      // An expression reads the attributes that are numbers or conditions.
      const attributes = (
        place.colorId === null ? [] : (tokenTypes.get(place.colorId) ?? [])
      ).flatMap<TokenAttribute>(({ name, type }) =>
        type === "real" || type === "integer"
          ? [{ name, type: "number" }]
          : type === "boolean"
            ? [{ name, type: "boolean" }]
            : [],
      );
      if (attributes.length === 0) {
        return { name: place.name, count };
      }
      return {
        name: place.name,
        attributes,
        count,
        tokens: Array.isArray(marking)
          ? marking.map((token) =>
              Object.fromEntries(
                attributes.flatMap<[string, number | boolean]>(({ name }) => {
                  const value = token[name];
                  return typeof value === "number" || typeof value === "boolean"
                    ? [[name, value]]
                    : [];
                }),
              ),
            )
          : null,
      };
    }),
    parameters: petriNetDefinition.parameters.map((parameter) => ({
      variableName: parameter.variableName,
      value: finite(Number(parameter.defaultValue)),
    })),
    metrics: metrics.map((entry) => {
      const kept = readMetricExpression(entry.code);
      return {
        name: entry.name,
        expression: kept?.text ?? null,
        ...(kept ? { dialect: kept.dialect } : {}),
      };
    }),
  };
  const target: ExpressionTarget = { kind: "metric", self: metric.name };
  const expression = readMetricExpression(metric.code);
  // A text the other style cannot write stays as it is, for the editor to
  // say what does not fit.
  const text =
    expression === null
      ? ""
      : expression.dialect === dialect
        ? expression.text
        : (convertExpressionText(
            expression.text,
            model,
            target,
            expression.dialect,
            dialect,
          ) ?? expression.text);
  const replacesCode =
    expression === null &&
    metric.code.trim() !== "" &&
    metric.code !== DEFAULT_METRIC_CODE;

  return (
    <Form.Field
      as="legend"
      label="Expression"
      size="sm"
      labelActions={labelActions}
    >
      <ExpressionEditor
        label="Metric expression"
        value={text}
        model={model}
        target={target}
        dialect={dialect}
        valueContext="the initial marking"
        readOnly={isReadOnly}
        assistant={assistant}
        onChange={(typed) => {
          // The text goes in first with the body it had, then every body that
          // no longer follows from its text is written again: this metric's,
          // and those of the metrics that read it.
          const written = metrics.map((entry) =>
            entry.id === metric.id
              ? {
                  ...entry,
                  code: writeMetricExpression(typed, null, entry.code, dialect),
                }
              : entry,
          );
          const stale = staleMetricCodes(written, model);
          for (const entry of written) {
            const code =
              stale.find((update) => update.id === entry.id)?.code ??
              entry.code;
            if (code !== metrics.find(({ id }) => id === entry.id)?.code) {
              updateMetric({ metricId: entry.id, update: { code } });
            }
          }
        }}
      />
      {replacesCode ? (
        <div className={noteStyle}>
          This metric is written in TypeScript. Typing an expression here
          replaces that code.
        </div>
      ) : null}
    </Form.Field>
  );
};
