/**
 * Split a PascalCase, camelCase or snake_case name into words: `Tank3` is
 * `Tank 3`, `ReservoirLevel` is `Reservoir Level` and `arrival_rate` is
 * `arrival rate`.
 */
export const identifierWords = (identifier: string): string =>
  identifier
    .replace(/([a-z\d])([A-Z])/g, "$1 $2")
    .replace(/([A-Za-z])(\d)/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
