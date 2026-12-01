import { use } from "react";

import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  convertExpressionText,
  readMetricExpression,
  staleMetricCodes,
  writeMetricExpression,
  type ColorElementType,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
  type InitialMarking,
  type InitialPlaceMarking,
  type Metric,
  type SDCPN,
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

/** The attributes an expression can read: numbers and conditions. */
const attributeTypes: Partial<
  Record<ColorElementType, TokenAttribute["type"]>
> = { real: "number", integer: "number", boolean: "boolean" };

const countOf = (marking: InitialPlaceMarking | undefined): number => {
  if (marking === undefined) {
    return 0;
  }
  return typeof marking === "number" ? marking : marking.length;
};

/** The names an expression of the root net reads, with their values in the initial marking. */
const expressionModelOf = (
  net: SDCPN,
  initialMarking: InitialMarking,
  metrics: readonly Metric[],
): ExpressionModel => {
  const tokenTypes = new Map(net.types.map((type) => [type.id, type.elements]));
  return {
    places: net.places.map((place) => {
      const marking = initialMarking[place.id];
      const count = countOf(marking);
      const attributes = (
        place.colorId === null ? [] : (tokenTypes.get(place.colorId) ?? [])
      ).flatMap(({ name, type }): TokenAttribute[] => {
        const read = attributeTypes[type];
        return read ? [{ name, type: read }] : [];
      });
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
    parameters: net.parameters.map((parameter) => {
      const value = Number(parameter.defaultValue);
      return {
        variableName: parameter.variableName,
        value: Number.isFinite(value) ? value : null,
      };
    }),
    metrics: metrics.map((entry) => {
      const kept = readMetricExpression(entry.code);
      return {
        name: entry.name,
        expression: kept?.text ?? null,
        ...(kept ? { dialect: kept.dialect } : {}),
      };
    }),
  };
};

/**
 * The text the editor shows in `dialect`. A text the other style cannot
 * write stays as it is, for the editor to say what does not fit.
 */
const textIn = (
  code: string,
  dialect: ExpressionDialect,
  model: ExpressionModel,
  target: ExpressionTarget,
): string => {
  const expression = readMetricExpression(code);
  if (expression === null) {
    return "";
  }
  if (expression.dialect === dialect) {
    return expression.text;
  }
  return (
    convertExpressionText(
      expression.text,
      model,
      target,
      expression.dialect,
      dialect,
    ) ?? expression.text
  );
};

/**
 * The metrics whose code changes when `metricId` takes `text`: the text goes
 * in first with the body it had, then every body that no longer follows from
 * its text is written again, this metric's and those of the metrics that
 * read it.
 */
const codeUpdates = (
  metrics: readonly Metric[],
  metricId: string,
  text: string,
  dialect: ExpressionDialect,
  model: ExpressionModel,
): { id: string; code: string }[] => {
  const written = metrics.map((entry) =>
    entry.id === metricId
      ? {
          ...entry,
          code: writeMetricExpression(text, null, entry.code, dialect),
        }
      : entry,
  );
  const stale = staleMetricCodes(written, model);
  return written.flatMap((entry, index) => {
    const code =
      stale.find((update) => update.id === entry.id)?.code ?? entry.code;
    return code === metrics[index]?.code ? [] : [{ id: entry.id, code }];
  });
};

/**
 * The metric as an expression over the names of the root net and the other
 * metrics, in the style asked for. The metric's code keeps the text in its
 * first lines and the body lowered from it, so the simulator compiles what
 * it always did. A text kept in the other style is shown converted, and is
 * kept in this one from the first edit.
 */
export const MetricExpressionField: React.FC<{
  dialect: ExpressionDialect;
  /** Whether the metric's code is TypeScript written by hand, which an expression replaces. */
  replacesCode: boolean;
  labelActions?: React.ReactNode;
}> = ({ dialect, replacesCode, labelActions }) => {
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
  const model = expressionModelOf(petriNetDefinition, initialMarking, metrics);
  const target: ExpressionTarget = { kind: "metric", self: metric.name };

  return (
    <Form.Field
      as="legend"
      label="Expression"
      size="sm"
      labelActions={labelActions}
    >
      <ExpressionEditor
        label="Metric expression"
        value={textIn(metric.code, dialect, model, target)}
        model={model}
        target={target}
        dialect={dialect}
        valueContext="the initial marking"
        readOnly={isReadOnly}
        assistant={assistant}
        onChange={(text) => {
          for (const { id, code } of codeUpdates(
            metrics,
            metric.id,
            text,
            dialect,
            model,
          )) {
            updateMetric({ metricId: id, update: { code } });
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
