import { tokenColor } from "../../../../../../../../shared/token-color";

/** The series colors a chart cycles through, as design system steps. */
const defaultSeries = [
  ["blue", "s90"],
  ["red", "s90"],
  ["green", "s90"],
  ["orange", "s90"],
  ["purple", "s90"],
  ["blue", "s70"],
  ["pink", "s90"],
  ["yellow", "s100"],
] as const;

/** The color for the series at `index`, cycling through the defaults. */
export const defaultColor = (index: number): string => {
  const [scale, step] = defaultSeries[index % defaultSeries.length]!;
  return tokenColor(scale, step);
};
