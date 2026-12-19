/** Words Python does not allow as a name. */
const pythonKeywords = new Set([
  "False",
  "None",
  "True",
  "and",
  "as",
  "assert",
  "async",
  "await",
  "break",
  "class",
  "continue",
  "def",
  "del",
  "elif",
  "else",
  "except",
  "finally",
  "for",
  "from",
  "global",
  "if",
  "import",
  "in",
  "is",
  "lambda",
  "nonlocal",
  "not",
  "or",
  "pass",
  "raise",
  "return",
  "try",
  "while",
  "with",
  "yield",
]);

/** `name` in snake case, with every character Python refuses replaced. */
const snakeCase = (name: string): string => {
  const snake = name
    .replaceAll(/([a-z0-9])([A-Z])/gu, "$1_$2")
    .replaceAll(/[^A-Za-z0-9_]+/gu, "_")
    .replaceAll(/^_+|_+$/gu, "")
    .toLowerCase();
  if (snake === "") {
    return "unnamed";
  }
  return /^[0-9]/u.test(snake) ? `_${snake}` : snake;
};

/** Hands out Python names, each once. */
export type PythonNamer = (name: string) => string;

/** A namer that never returns a keyword, one of `reserved`, or a name twice. */
export const createPythonNamer = (reserved: readonly string[]): PythonNamer => {
  const taken = new Set(reserved);
  return (name) => {
    const base = snakeCase(name);
    let candidate = pythonKeywords.has(base) ? `${base}_` : base;
    for (let suffix = 2; taken.has(candidate); suffix++) {
      candidate = `${base}_${suffix}`;
    }
    taken.add(candidate);
    return candidate;
  };
};

/** `text` as a Python string literal. JSON's escapes are all Python's. */
export const pythonString = (text: string): string => JSON.stringify(text);

/** How wide a line may be before a call is broken over several. */
const lineWidth = 88;

/** `target = callee(arguments)`, on one line when it fits and one argument a line otherwise. */
export const pythonAssignment = (
  target: string,
  callee: string,
  callArguments: readonly string[],
): string => {
  const line = `${target} = ${callee}(${callArguments.join(", ")})`;
  return line.length <= lineWidth
    ? line
    : `${target} = ${callee}(\n${callArguments.map((argument) => `    ${argument},\n`).join("")})`;
};

/** `text` as comment lines. */
export const pythonComment = (text: string): string =>
  text
    .split("\n")
    .map((line) => (line === "" ? "#" : `# ${line}`))
    .join("\n");
