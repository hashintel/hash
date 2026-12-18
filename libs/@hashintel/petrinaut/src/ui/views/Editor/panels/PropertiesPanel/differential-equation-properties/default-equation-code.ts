import {
  DEFAULT_DIFFERENTIAL_EQUATION_CODE,
  generateDefaultDifferentialEquationCode,
} from "@hashintel/petrinaut-core";

import type { Color, DifferentialEquation } from "@hashintel/petrinaut-core";

/** The code a differential equation starts from: over its type where it has one among `types`. */
export const defaultEquationCode = (
  equation: Pick<DifferentialEquation, "colorId" | "arity">,
  types: readonly Color[],
): string => {
  const type = types.find(({ id }) => id === equation.colorId);
  return type
    ? generateDefaultDifferentialEquationCode(type, equation.arity)
    : DEFAULT_DIFFERENTIAL_EQUATION_CODE;
};
