import type { Parser, Plugin } from "prettier";

/** The width a formatted line keeps to when the caller gives none. */
export const DEFAULT_PRINT_WIDTH = 80;

type PrettierModules = {
  formatWithCursor: typeof import("prettier/standalone").formatWithCursor;
  parser: Parser;
  plugins: Plugin[];
};

// Prettier and its parser are about 185 KB gzipped, so they load on the first
// format rather than with the editor.
let prettierModules: Promise<PrettierModules> | undefined;

const loadPrettier = (): Promise<PrettierModules> => {
  prettierModules ??= Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
  ]).then(
    ([standalone, babel, estree]) => ({
      formatWithCursor: standalone.formatWithCursor,
      parser: babel.parsers["babel-ts"],
      plugins: [babel, estree],
    }),
    (error: unknown) => {
      // A failed chunk load is retried on the next format.
      prettierModules = undefined;
      throw error;
    },
  );
  return prettierModules;
};

type AstNode = { type: string; [key: string]: unknown };

const isAstNode = (value: unknown): value is AstNode =>
  typeof value === "object" &&
  value !== null &&
  typeof (value as { type?: unknown }).type === "string";

/** Keys that hold positions, comments or parser bookkeeping, not child nodes. */
const nonChildKeys = new Set([
  "loc",
  "range",
  "extra",
  "comments",
  "leadingComments",
  "trailingComments",
  "innerComments",
  "tokens",
  "errors",
]);

const isFunctionBoundary = (node: AstNode) => /Function|Method/.test(node.type);

/** The expression under type assertions and parentheses. */
const unwrapExpression = (node: unknown): unknown => {
  let current = node;
  while (
    isAstNode(current) &&
    (current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSTypeAssertion" ||
      current.type === "ParenthesizedExpression")
  ) {
    current = current.expression;
  }
  return current;
};

const asObjectExpression = (node: unknown): AstNode | undefined => {
  const expression = unwrapExpression(node);
  return isAstNode(expression) && expression.type === "ObjectExpression"
    ? expression
    : undefined;
};

const objectsInArray = (node: unknown): AstNode[] => {
  const expression = unwrapExpression(node);
  if (
    !isAstNode(expression) ||
    expression.type !== "ArrayExpression" ||
    !Array.isArray(expression.elements)
  ) {
    return [];
  }
  return expression.elements.flatMap((element: unknown) => {
    const object = asObjectExpression(element);
    return object ? [object] : [];
  });
};

/**
 * The object literals that the code's own `return` statements return: a token
 * value map and the token objects in its arrays, a record, or the records of a
 * returned array. Returns inside nested functions belong to those functions
 * and are skipped.
 */
const returnedObjects = (root: unknown): AstNode[] => {
  const found: AstNode[] = [];

  const visit = (node: AstNode) => {
    if (node.type === "ReturnStatement") {
      const returnedObject = asObjectExpression(node.argument);
      if (returnedObject) {
        found.push(returnedObject);
        for (const property of Array.isArray(returnedObject.properties)
          ? returnedObject.properties
          : []) {
          if (isAstNode(property) && property.type === "ObjectProperty") {
            found.push(...objectsInArray(property.value));
          }
        }
      } else {
        found.push(...objectsInArray(node.argument));
      }
    }
    for (const [key, child] of Object.entries(node)) {
      if (nonChildKeys.has(key)) {
        continue;
      }
      for (const candidate of Array.isArray(child) ? child : [child]) {
        if (isAstNode(candidate) && !isFunctionBoundary(candidate)) {
          visit(candidate);
        }
      }
    }
  };

  if (isAstNode(root)) {
    visit(root);
  }
  return found;
};

/**
 * Puts a line break after the opening brace of every returned object, so
 * Prettier keeps each of its fields on a line of its own however short the
 * object is: Prettier leaves an object expanded when its first key starts on
 * a new line. The cursor offset moves with the text.
 */
const expandReturnedObjects = async (
  text: string,
  cursorOffset: number,
  parser: Parser,
): Promise<{ text: string; cursorOffset: number }> => {
  const ast: unknown = await parser.parse(text, {} as never);
  const insertAt = [
    ...new Set(returnedObjects(ast).map((node) => parser.locStart(node) + 1)),
  ].sort((left, right) => right - left);

  let expanded = text;
  let movedCursor = cursorOffset;
  for (const offset of insertAt) {
    expanded = `${expanded.slice(0, offset)}\n${expanded.slice(offset)}`;
    // A cursor at the brace's inner edge stays with the first field.
    if (offset <= cursorOffset) {
      movedCursor += 1;
    }
  }
  return { text: expanded, cursorOffset: movedCursor };
};

export type FormattedCode = {
  text: string;
  /** Where the cursor lands in `text`. */
  cursorOffset: number;
};

/**
 * Formats TypeScript user code with Prettier, keeping lines within
 * `printWidth` and every field of a returned token value map on its own line.
 * Resolves to `undefined` when the code does not parse or Prettier cannot
 * load, so the caller keeps the text as it is.
 */
export const formatCode = async (
  text: string,
  {
    printWidth = DEFAULT_PRINT_WIDTH,
    cursorOffset = 0,
  }: { printWidth?: number; cursorOffset?: number } = {},
): Promise<FormattedCode | undefined> => {
  try {
    const { formatWithCursor, parser, plugins } = await loadPrettier();
    const expanded = await expandReturnedObjects(text, cursorOffset, parser);
    const result = await formatWithCursor(expanded.text, {
      parser: "babel-ts",
      plugins,
      printWidth,
      tabWidth: 2,
      useTabs: false,
      cursorOffset: expanded.cursorOffset,
    });
    return {
      text: result.formatted,
      cursorOffset: Math.max(0, result.cursorOffset),
    };
  } catch {
    // Code mid-edit often does not parse. The formatter stays silent; the
    // language server already reports the error.
    return undefined;
  }
};
