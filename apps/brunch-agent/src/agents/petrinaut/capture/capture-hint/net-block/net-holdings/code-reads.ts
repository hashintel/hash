const quotes = new Set(["'", '"', "`"]);

/** The index just past the string or template literal that opens at `start`. */
const endOfString = (code: string, start: number): number => {
  const quote = code[start];
  for (let i = start + 1; i < code.length; i++) {
    if (code[i] === "\\") i++;
    else if (code[i] === quote) return i + 1;
    else if (quote !== "`" && code[i] === "\n") return i;
  }
  return code.length;
};

/** Code with its comments blanked out; string and template literals are kept whole. */
export const withoutComments = (code: string): string => {
  let bare = "";
  let i = 0;
  while (i < code.length) {
    const char = code[i] ?? "";
    const next = code[i + 1];
    if (quotes.has(char)) {
      const end = endOfString(code, i);
      bare += code.slice(i, end);
      i = end;
    } else if (char === "/" && next === "/") {
      const end = code.indexOf("\n", i);
      i = end === -1 ? code.length : end;
      bare += " ";
    } else if (char === "/" && next === "*") {
      const end = code.indexOf("*/", i + 2);
      i = end === -1 ? code.length : end + 2;
      bare += " ";
    } else {
      bare += char;
      i++;
    }
  }
  return bare;
};

/** `text` split at `separator` outside brackets, braces and parentheses. */
const splitTopLevel = (text: string, separator = ","): string[] => {
  const pieces: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === ")" || char === "]" || char === "}") depth--;
    else if (char === separator && depth === 0) {
      pieces.push(text.slice(start, i));
      start = i + 1;
    }
  }
  pieces.push(text.slice(start));
  return pieces.map((piece) => piece.trim());
};

/** The names a destructuring pattern's body takes, or `undefined` when it keeps a rest. */
const destructuredKeys = (pattern: string): string[] | undefined => {
  const keys = splitTopLevel(pattern).filter((key) => key !== "");
  if (keys.some((key) => key.startsWith("..."))) return undefined;
  return keys
    .map((key) => key.split(/[:=]/)[0]?.trim() ?? "")
    .filter((key) => /^[A-Za-z_$][\w$]*$/.test(key));
};

const header =
  /export\s+default\s+[A-Za-z_$][\w$]*\s*\(\s*(?:async\s+)?(?:function\b[^(]*)?\(/;

/**
 * The parameter list of the function a module exports through its wrapper
 * (`export default Lambda((input, parameters) => …)`): where it sits, and
 * its parameters.
 */
const exportedParameters = (
  code: string,
): { start: number; end: number; parameters: string[] } | undefined => {
  const match = header.exec(code);
  if (!match) return undefined;
  const start = match.index + match[0].length;
  let depth = 0;
  for (let i = start; i < code.length; i++) {
    const char = code[i];
    if (char === "(" || char === "[" || char === "{") depth++;
    else if (char === "]" || char === "}") depth--;
    else if (char === ")") {
      if (depth === 0)
        return {
          start,
          end: i,
          parameters: splitTopLevel(code.slice(start, i)),
        };
      depth--;
    }
  }
  return undefined;
};

interface ReferencePatterns {
  readonly member: RegExp;
  readonly bracket: RegExp;
  readonly destructured: RegExp;
  readonly occurrence: RegExp;
}

/** The most references whose patterns are kept compiled. */
const referencePatternsKept = 64;

const compiledPatterns = new Map<string, ReferencePatterns>();

/** The patterns that find reads of `reference`, compiled once per name. */
const referencePatterns = (reference: string): ReferencePatterns => {
  const kept = compiledPatterns.get(reference);
  if (kept !== undefined) return kept;
  const name = reference.replaceAll("$", String.raw`\$`);
  // Not a member of something else (`other.parameters`), though a spread may precede it.
  const notMember = String.raw`(?<![\w$])(?<!(?:^|[^.])\.)`;
  const patterns: ReferencePatterns = {
    member: new RegExp(
      String.raw`${notMember}${name}\s*\??\.\s*([A-Za-z_$][\w$]*)`,
      "gy",
    ),
    bracket: new RegExp(
      String.raw`${notMember}${name}\s*(?:\?\.)?\[\s*(["'\x60])([^"'\x60]+)\1\s*\]`,
      "gy",
    ),
    destructured: new RegExp(
      String.raw`\{([^{}]*)\}\s*=\s*${name}(?![\w$])`,
      "g",
    ),
    occurrence: new RegExp(String.raw`${notMember}${name}(?![\w$])`, "g"),
  };
  if (compiledPatterns.size >= referencePatternsKept) compiledPatterns.clear();
  compiledPatterns.set(reference, patterns);
  return patterns;
};

/** What code reads from an object in its scope. */
export interface NamesRead {
  readonly names: ReadonlySet<string>;
  /**
   * The code uses the object whole (an alias, a spread, a rest, passing it
   * on, a computed key), so any of its names may be read.
   */
  readonly whole: boolean;
}

/**
 * What code reads from an object in its scope (`parameters` or `scenario`):
 * `object.name`, `object?.name`, `object["name"]`, and names destructured
 * from it (`const { a, b: c } = object`). When the module's exported
 * function takes `parameters` as its second argument under another name,
 * that name is followed; when it destructures it, the names it takes are
 * read. Any other use of the object counts as using it whole.
 */
export const namesReadFrom = ({
  code,
  object,
}: {
  readonly code: string;
  readonly object: "parameters" | "scenario";
}): NamesRead => {
  const names = new Set<string>();
  // Without the object's name, or for `parameters` an export that could
  // rename it, the code cannot read it.
  if (
    !code.includes(object) &&
    !(object === "parameters" && code.includes("export"))
  )
    return { names, whole: false };
  let bare = withoutComments(code);
  let reference: string | undefined = object;
  const exported =
    object === "parameters" ? exportedParameters(bare) : undefined;
  if (exported) {
    const second = splitTopLevel(exported.parameters[1] ?? "", "=")[0] ?? "";
    if (/^[A-Za-z_$][\w$]*$/.test(second)) reference = second;
    else if (second.startsWith("{") && second.endsWith("}")) {
      const keys = destructuredKeys(second.slice(1, -1));
      if (keys === undefined) return { names, whole: true };
      for (const key of keys) names.add(key);
      reference = undefined;
    } else if (second !== "") return { names, whole: true };
    bare =
      bare.slice(0, exported.start) +
      " ".repeat(exported.end - exported.start) +
      bare.slice(exported.end);
  }
  if (reference === undefined) return { names, whole: false };
  const { member, bracket, destructured, occurrence } =
    referencePatterns(reference);
  const consumed = new Set<number>();
  for (const match of bare.matchAll(destructured)) {
    const keys = destructuredKeys(match[1] ?? "");
    if (keys === undefined) return { names, whole: true };
    for (const key of keys) names.add(key);
    consumed.add(match.index + match[0].length - reference.length);
  }
  for (const { index } of bare.matchAll(occurrence)) {
    if (consumed.has(index)) continue;
    member.lastIndex = index;
    bracket.lastIndex = index;
    const read = member.exec(bare)?.[1] ?? bracket.exec(bare)?.[2];
    if (read === undefined) return { names, whole: true };
    names.add(read);
  }
  return { names, whole: false };
};

/** Whether `read` lets `name` be read. */
export const mayRead = (read: NamesRead, name: string): boolean =>
  read.whole || read.names.has(name);

/** Whether code refers to the simulation state in its scope (`state`). */
export const readsState = (code: string): boolean =>
  /(?<![\w.$])state(?![\w$])/.test(withoutComments(code));
