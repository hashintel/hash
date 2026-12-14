/**
 * Split a PascalCase, camelCase or snake_case name into words, in the forms
 * a person may write it: `ReservoirLevel` is `Reservoir Level` and
 * `arrival_rate` is `arrival rate`. A digit after a letter is written both
 * apart and together, so `Tank3` is `Tank3` and `Tank 3`, and `CO2Level` is
 * `CO2 Level` and `CO 2 Level`. One form when the two are the same.
 */
export const identifierWords = (identifier: string): string[] => {
  const together = identifier
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  const apart = together.replace(/([A-Za-z])(\d)/g, "$1 $2");
  return apart === together ? [together] : [together, apart];
};
