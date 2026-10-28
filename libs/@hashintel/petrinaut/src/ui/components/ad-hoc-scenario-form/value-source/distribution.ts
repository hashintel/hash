/**
 * The distributions a value can be drawn from, their density, and the
 * range a plot of each shows. A whole-number value (an integer parameter
 * or a token count) offers the discrete families only.
 *
 * PROTOTYPE: UI only. Nothing here reaches the engine; a run still uses
 * the value's fixed expression.
 */

export type ValueKind = "real" | "whole";

export type DistributionFamily =
  | "normal"
  | "lognormal"
  | "uniform"
  | "exponential"
  | "triangular"
  | "poisson"
  | "binomial"
  | "uniformInteger";

type ParameterSpec = { id: string; label: string; min?: number };

type FamilySpec = {
  label: string;
  kind: ValueKind;
  parameters: readonly ParameterSpec[];
  defaults: readonly number[];
};

export const FAMILIES: Record<DistributionFamily, FamilySpec> = {
  normal: {
    label: "Normal",
    kind: "real",
    parameters: [
      { id: "mean", label: "mean" },
      { id: "sd", label: "standard deviation", min: 0 },
    ],
    defaults: [1, 0.25],
  },
  lognormal: {
    label: "Log normal",
    kind: "real",
    parameters: [
      { id: "mu", label: "mu" },
      { id: "sigma", label: "sigma", min: 0 },
    ],
    defaults: [0, 0.5],
  },
  uniform: {
    label: "Uniform",
    kind: "real",
    parameters: [
      { id: "low", label: "low" },
      { id: "high", label: "high" },
    ],
    defaults: [0, 1],
  },
  exponential: {
    label: "Exponential",
    kind: "real",
    parameters: [{ id: "rate", label: "rate", min: 0 }],
    defaults: [1],
  },
  triangular: {
    label: "Triangular",
    kind: "real",
    parameters: [
      { id: "low", label: "low" },
      { id: "mode", label: "mode" },
      { id: "high", label: "high" },
    ],
    defaults: [0, 0.5, 1],
  },
  poisson: {
    label: "Poisson",
    kind: "whole",
    parameters: [{ id: "mean", label: "mean", min: 0 }],
    defaults: [5],
  },
  binomial: {
    label: "Binomial",
    kind: "whole",
    parameters: [
      { id: "n", label: "trials", min: 0 },
      { id: "p", label: "success probability", min: 0 },
    ],
    defaults: [10, 0.5],
  },
  uniformInteger: {
    label: "Uniform (whole numbers)",
    kind: "whole",
    parameters: [
      { id: "low", label: "low" },
      { id: "high", label: "high" },
    ],
    defaults: [0, 10],
  },
};

export const familiesFor = (kind: ValueKind): DistributionFamily[] =>
  (Object.keys(FAMILIES) as DistributionFamily[]).filter(
    (family) => FAMILIES[family].kind === kind,
  );

export type Distribution = {
  family: DistributionFamily;
  /** One number per parameter of the family, in its order. */
  parameters: number[];
  /** Draws outside [min, max] are discarded; null leaves that side open. */
  min: number | null;
  max: number | null;
  /**
   * A Normal's standard deviation as a percentage of its mean (500 ± 20%);
   * absent or null, the standard deviation is the number itself. The
   * standard deviation in `parameters` is kept in step with it.
   */
  sdPercent?: number | null;
  /**
   * Whether the user set the min or max. Until then they follow the
   * parameters, so a new mean never leaves every draw outside them.
   */
  limitsSet?: boolean;
};

export const roundForDisplay = (value: number): number =>
  Number(value.toPrecision(4));

const SQRT_2PI = Math.sqrt(2 * Math.PI);

const logFactorial = (k: number): number => {
  let sum = 0;
  for (let i = 2; i <= k; i++) {
    sum += Math.log(i);
  }
  return sum;
};

/** The density (or, for a discrete family, the probability) at x. */
export const density = (
  { family, parameters }: Distribution,
  x: number,
): number => {
  const [a = 0, b = 0, c = 0] = parameters;
  switch (family) {
    case "normal":
      return b > 0 ? Math.exp(-(((x - a) / b) ** 2) / 2) / (b * SQRT_2PI) : 0;
    case "lognormal":
      return x > 0 && b > 0
        ? Math.exp(-(((Math.log(x) - a) / b) ** 2) / 2) / (x * b * SQRT_2PI)
        : 0;
    case "uniform":
      return b > a && x >= a && x <= b ? 1 / (b - a) : 0;
    case "exponential":
      return x >= 0 && a > 0 ? a * Math.exp(-a * x) : 0;
    case "triangular":
      if (!(c > a) || x < a || x > c) {
        return 0;
      }
      return x <= b
        ? (2 * (x - a)) / ((c - a) * Math.max(b - a, 1e-12))
        : (2 * (c - x)) / ((c - a) * Math.max(c - b, 1e-12));
    case "poisson":
      return a > 0 && x >= 0
        ? Math.exp(x * Math.log(a) - a - logFactorial(x))
        : 0;
    case "binomial": {
      const n = Math.round(a);
      if (x < 0 || x > n || b < 0 || b > 1) {
        return 0;
      }
      if (b === 0 || b === 1) {
        return x === n * b ? 1 : 0;
      }
      return Math.exp(
        logFactorial(n) -
          logFactorial(x) -
          logFactorial(n - x) +
          x * Math.log(b) +
          (n - x) * Math.log(1 - b),
      );
    }
    case "uniformInteger":
      return b >= a && x >= a && x <= b
        ? 1 / (Math.round(b) - Math.round(a) + 1)
        : 0;
  }
};

/** Where almost all of a distribution's mass lies, before any min or max. */
export const supportRange = ({
  family,
  parameters,
}: Distribution): [number, number] => {
  const [a = 0, b = 0, c = 0] = parameters;
  switch (family) {
    case "normal":
      return [a - 4 * b, a + 4 * b];
    case "lognormal":
      return [0, Math.min(Math.exp(a + 3 * b), 1e9)];
    case "uniform": {
      const pad = Math.abs(b - a) * 0.1;
      return [a - pad, b + pad];
    }
    case "exponential":
      return [0, a > 0 ? 5 / a : 1];
    case "triangular":
      return [a, c];
    case "poisson":
      return [0, Math.ceil(a + 4 * Math.sqrt(Math.max(a, 0)) + 2)];
    case "binomial":
      return [0, Math.max(Math.round(a), 1)];
    case "uniformInteger":
      return [Math.round(a) - 1, Math.round(b) + 1];
  }
};

export const isDiscrete = (family: DistributionFamily): boolean =>
  FAMILIES[family].kind === "whole";

/** The axis a plot shows: the support, widened to hold the min and max. */
export const plotRange = (distribution: Distribution): [number, number] => {
  const [low, high] = supportRange(distribution);
  const from = Math.min(low, distribution.min ?? low);
  const to = Math.max(high, distribution.max ?? high);
  return to > from ? [from, to] : [from - 1, from + 1];
};

/** A family at its default parameters, limited to its support. */
export const defaultDistribution = (
  family: DistributionFamily,
): Distribution => {
  const draft: Distribution = {
    family,
    parameters: [...FAMILIES[family].defaults],
    min: null,
    max: null,
  };
  const [low, high] = supportRange(draft);
  return {
    ...draft,
    min: roundForDisplay(Math.max(low, family === "lognormal" ? 0 : low)),
    max: roundForDisplay(high),
  };
};

const formatNumber = (value: number): string => `${roundForDisplay(value)}`;

/**
 * The distribution in statistical notation, with its values filled in:
 * `X ~ Lognormal(μ = 0, σ² = 0.25), 0 < X < 4.482`.
 */
export const describeDistribution = (distribution: Distribution): string => {
  const [a = 0, b = 0, c = 0] = distribution.parameters;
  const n = formatNumber;
  const law = (() => {
    switch (distribution.family) {
      case "normal":
        return distribution.sdPercent === undefined ||
          distribution.sdPercent === null
          ? `N(μ = ${n(a)}, σ² = ${n(b * b)})`
          : `N(μ = ${n(a)}, σ = ${n(distribution.sdPercent)}% · μ)`;
      case "lognormal":
        return `Lognormal(μ = ${n(a)}, σ² = ${n(b * b)})`;
      case "uniform":
        return `U(a = ${n(a)}, b = ${n(b)})`;
      case "exponential":
        return `Exp(λ = ${n(a)})`;
      case "triangular":
        return `Tri(a = ${n(a)}, c = ${n(b)}, b = ${n(c)})`;
      case "poisson":
        return `Pois(λ = ${n(a)})`;
      case "binomial":
        return `Bin(n = ${n(a)}, p = ${n(b)})`;
      case "uniformInteger":
        return `DU(a = ${n(a)}, b = ${n(b)})`;
    }
  })();
  const { min, max } = distribution;
  const limits =
    min === null && max === null
      ? ""
      : `, ${min === null ? "" : `${n(min)} < `}X${max === null ? "" : ` < ${n(max)}`}`;
  return `X ~ ${law}${limits}`;
};

/**
 * The distribution as custom code to start from: a `Distribution` call in
 * the kernel language, with the min and max applied by clamping.
 */
export const distributionCode = (distribution: Distribution): string => {
  const [a = 0, b = 0, c = 0] = distribution.parameters;
  const n = formatNumber;
  const draw = (() => {
    switch (distribution.family) {
      case "normal":
        return `Distribution.Gaussian(${n(a)}, ${n(b)})`;
      case "lognormal":
        return `Distribution.Lognormal(${n(a)}, ${n(b)})`;
      case "uniform":
        return `Distribution.Uniform(${n(a)}, ${n(b)})`;
      case "exponential":
        return `Distribution.Uniform(0, 1).map((u) => -Math.log(1 - u) / ${n(a)})`;
      case "triangular":
        return [
          `Distribution.Uniform(0, 1).map((u) => {`,
          `  const split = (${n(b)} - ${n(a)}) / (${n(c)} - ${n(a)});`,
          `  return u < split`,
          `    ? ${n(a)} + Math.sqrt(u * (${n(c)} - ${n(a)}) * (${n(b)} - ${n(a)}))`,
          `    : ${n(c)} - Math.sqrt((1 - u) * (${n(c)} - ${n(a)}) * (${n(c)} - ${n(b)}));`,
          `})`,
        ].join("\n");
      case "poisson":
        return [
          `Distribution.Uniform(0, 1).map((u) => {`,
          `  // Inverse of the Poisson cumulative distribution, mean ${n(a)}.`,
          `  let k = 0;`,
          `  let p = Math.exp(-${n(a)});`,
          `  let total = p;`,
          `  while (u > total) {`,
          `    k += 1;`,
          `    p *= ${n(a)} / k;`,
          `    total += p;`,
          `  }`,
          `  return k;`,
          `})`,
        ].join("\n");
      case "binomial":
        return [
          `Distribution.Uniform(0, 1).map((u) => {`,
          `  // Inverse of the binomial cumulative distribution, ${n(a)} trials.`,
          `  const q = ${n(b)} / (1 - ${n(b)});`,
          `  let k = 0;`,
          `  let p = Math.pow(1 - ${n(b)}, ${n(a)});`,
          `  let total = p;`,
          `  while (u > total && k < ${n(a)}) {`,
          `    p *= ((${n(a)} - k) / (k + 1)) * q;`,
          `    k += 1;`,
          `    total += p;`,
          `  }`,
          `  return k;`,
          `})`,
        ].join("\n");
      case "uniformInteger":
        return `Distribution.Uniform(${n(a)}, ${n(b + 1)}).map((x) => Math.floor(x))`;
    }
  })();
  const { min, max } = distribution;
  const clamp =
    min === null && max === null
      ? ""
      : `\n  // Kept between the min and max values.\n  .map((x) => ${
          max === null
            ? `Math.max(x, ${n(min ?? 0)})`
            : min === null
              ? `Math.min(x, ${n(max)})`
              : `Math.min(Math.max(x, ${n(min)}), ${n(max)})`
        })`;
  return `return ${draw}${clamp};`;
};

/** Why the distribution cannot be drawn from, or null when it can. */
export const distributionError = (
  distribution: Distribution,
): string | null => {
  const spec = FAMILIES[distribution.family];
  for (const [index, parameter] of spec.parameters.entries()) {
    const value = distribution.parameters[index];
    if (value === undefined || !Number.isFinite(value)) {
      return `Enter a ${parameter.label}.`;
    }
    if (parameter.min !== undefined && value < parameter.min) {
      return `The ${parameter.label} must be at least ${parameter.min}.`;
    }
  }
  if (
    distribution.family === "binomial" &&
    (distribution.parameters[1] ?? 0) > 1
  ) {
    return "The success probability must be at most 1.";
  }
  const { min, max } = distribution;
  if (min !== null && max !== null && min >= max) {
    return "The min value must be below the max value.";
  }
  return null;
};

/** The min and max that hold almost all of the mass, unless the user set them. */
const followLimits = (distribution: Distribution): Distribution => {
  if (distribution.limitsSet) {
    return distribution;
  }
  const [low, high] = supportRange({ ...distribution, min: null, max: null });
  if (!Number.isFinite(low) || !Number.isFinite(high)) {
    return distribution;
  }
  return {
    ...distribution,
    min: roundForDisplay(
      Math.max(low, distribution.family === "lognormal" ? 0 : low),
    ),
    max: roundForDisplay(high),
  };
};

/** The family's parameters after one is set, keeping a percentage spread in step with its mean. */
export const withParameter = (
  distribution: Distribution,
  index: number,
  value: number,
): Distribution => {
  const parameters = [...distribution.parameters];
  parameters[index] = value;
  const percent = distribution.sdPercent;
  if (
    distribution.family === "normal" &&
    percent !== undefined &&
    percent !== null &&
    index === 0 &&
    Number.isFinite(value)
  ) {
    parameters[1] = roundForDisplay((Math.abs(value) * percent) / 100);
  }
  return followLimits({ ...distribution, parameters });
};

/** Turns a Normal's percentage spread on or off, keeping the same standard deviation. */
export const withSdPercent = (
  distribution: Distribution,
  on: boolean,
): Distribution => {
  if (!on) {
    return { ...distribution, sdPercent: null };
  }
  const [mean = 0, sd = 0] = distribution.parameters;
  const percent =
    mean !== 0 && Number.isFinite(sd)
      ? roundForDisplay((sd / Math.abs(mean)) * 100)
      : 10;
  return {
    ...distribution,
    sdPercent: percent,
    parameters: [mean, roundForDisplay((Math.abs(mean) * percent) / 100)],
  };
};

/** Sets a Normal's standard deviation as a percentage of its mean. */
export const withSdPercentValue = (
  distribution: Distribution,
  percent: number,
): Distribution => {
  const [mean = 0] = distribution.parameters;
  return followLimits({
    ...distribution,
    sdPercent: percent,
    parameters: [mean, roundForDisplay((Math.abs(mean) * percent) / 100)],
  });
};
