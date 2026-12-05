import {
  convertExpressionText,
  readMetricExpression,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

/**
 * The expression a metric's code holds, as a field shows it in `dialect`. A
 * text kept in the other style is shown converted; one that does not parse
 * stays as it is, for the field to say what does not fit.
 */
export const metricExpressionTextIn = (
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
