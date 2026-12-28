import type { NetStructure } from "@hashintel/brunch-agent";

/**
 * A read-back is not validated, so a collection may be missing or not a list,
 * and an item may not be an object; those contribute nothing.
 */
const recordsOf = (items: unknown): Readonly<Record<string, unknown>>[] =>
  Array.isArray(items)
    ? items.filter(
        (item): item is Readonly<Record<string, unknown>> =>
          typeof item === "object" && item !== null,
      )
    : [];

/**
 * The strings anywhere in a value; anything else, a missing code field
 * included, contributes none. It visits each node once without recursion, so
 * the work stays linear in the read-back's size however deeply it nests.
 */
const stringsIn = (value: unknown): string[] => {
  const strings: string[] = [];
  const pending: unknown[] = [value];
  while (pending.length > 0) {
    const next = pending.pop();
    if (typeof next === "string") strings.push(next);
    else if (Array.isArray(next)) for (const item of next) pending.push(item);
    else if (typeof next === "object" && next !== null)
      for (const item of Object.values(next)) pending.push(item);
  }
  return strings;
};

/**
 * Every code string that can read the root net's parameters as
 * `parameters.<name>`. Code inside component definitions reads the
 * component's own parameters, so it is left out, as are an instance's
 * parameter values: Petrinaut reads each as a literal number or boolean, not
 * as an expression.
 */
const rootCodeOf = (net: NetStructure): string[] =>
  stringsIn([
    ...recordsOf(net.transitions).map((transition) => [
      transition.lambdaCode,
      transition.transitionKernelCode,
    ]),
    ...recordsOf(net.differentialEquations).map((equation) => equation.code),
    ...recordsOf(net.metrics).map((metric) => metric.code),
    ...recordsOf(net.scenarios).map((scenario) => [
      scenario.parameterOverrides,
      scenario.initialState,
    ]),
  ]);

/**
 * The expression of each metric and of each constraint of the root net. An
 * expression reads a parameter by its name alone.
 */
const rootExpressionsOf = (net: NetStructure): string[] =>
  stringsIn([
    ...recordsOf(net.metrics).map((metric) => metric.expression),
    ...recordsOf(net.constraints).map((constraint) => constraint.expression),
  ]);

/**
 * Every name an expression holds outside an attribute read such as `.price`.
 * It holds the names of places and functions too, which is harmless: a
 * parameter that shares one of them is taken as read.
 */
const expressionNamesOf = (expression: string): string[] =>
  [...expression.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)].map(
    (match) => match[0],
  );

const withoutComments = (code: string): string =>
  code
    .replaceAll(/\/\*[\s\S]*?(?:\*\/|$)/g, " ")
    .replaceAll(/\/\/[^\n]*/g, " ");

/** The parameter names code reads, or `"all"` where a rest pattern takes them all. */
const readNamesOf = (code: string): Set<string> | "all" => {
  const names = new Set<string>();
  const add = (name: string | undefined) => {
    if (name) names.add(name);
  };
  for (const match of code.matchAll(
    /(?<![\w$]|(?<!\.\.)\.)parameters\s*\??\.\s*([\w$]+)/g,
  ))
    add(match[1]);
  for (const match of code.matchAll(
    /(?<![\w$]|(?<!\.\.)\.)parameters\s*(?:\?\.)?\[\s*(["'`])([^"'`]+)\1\s*\]/g,
  ))
    add(match[2]);
  for (const match of code.matchAll(/\{([^{}]*)\}\s*=\s*parameters\b/g)) {
    for (const entry of (match[1] ?? "").split(",")) {
      const key = entry.split(/[:=]/)[0]?.trim() ?? "";
      if (key.startsWith("...")) return "all";
      add(key.replaceAll(/["'`]/g, ""));
    }
  }
  return names;
};

/**
 * The root net's declared parameters that no root code and no expression
 * reads, by name.
 */
export const unreadParametersOf = (net: NetStructure): readonly string[] => {
  const readNames = readNamesOf(
    rootCodeOf(net).map(withoutComments).join("\n"),
  );
  if (readNames !== "all")
    for (const expression of rootExpressionsOf(net))
      for (const name of expressionNamesOf(expression)) readNames.add(name);
  return readNames === "all"
    ? []
    : [
        ...new Set(
          recordsOf(net.parameters)
            .map((parameter) => parameter.name)
            .filter(
              (name): name is string =>
                typeof name === "string" && !readNames.has(name),
            ),
        ),
      ];
};
