import { formatExpression } from "./format";
import {
  expressionFunctions,
  functionNamed,
  parameterAt,
  parametersOf,
  signatureOf,
  windowedFunctions,
  type ExpressionFunction,
  type ValueType,
} from "./functions";
import { type MetricChains } from "./metric-chains";
import {
  metricNamed,
  parameterNamed,
  perModel,
  placeNamed,
  resolveName,
  type ExpressionModel,
  type ExpressionTarget,
  type ReferenceTarget,
} from "./model";
import {
  isArithmetic,
  walkExpression,
  writeName,
  writeText,
  type AccessNode,
  type CallNode,
  type ExpressionDiagnostic,
  type ExpressionNode,
  type PathNode,
  type ReferenceNode,
  type Span,
} from "./syntax";

export type ResolvedReference = {
  name: string;
  from: number;
  to: number;
  target: ReferenceTarget;
};

/**
 * What lowering reads of a tree that checks: what each name stands for, the
 * type of each part, and where the name of each call of the form on a list
 * of tokens starts.
 */
export type CheckedTree = {
  references: readonly ResolvedReference[];
  types: ReadonlyMap<ExpressionNode, ExpressionType>;
  overTokens: readonly number[];
};

/** What computing reads of a tree that checks. */
export type CheckedNames = Pick<CheckedTree, "references" | "overTokens">;

/** Whether the check read a call as the form on a list of tokens. */
export const isOverTokens = (
  checked: Pick<CheckedTree, "overTokens">,
  node: CallNode,
): boolean => checked.overTokens.includes(node.calleeSpan.from);

/** What the name a node reads was resolved to. */
export const targetOf = (
  references: readonly ResolvedReference[],
  node: { from: number; name: string },
): ReferenceTarget | undefined =>
  references.find(
    (reference) => reference.from === node.from && reference.name === node.name,
  )?.target;

/** What an expression is: its type at one instant, and whether it reads a whole run. */
export type ExpressionType = {
  type: ValueType | "unknown";
  temporal: boolean;
  /** For a list of tokens: the place they are of. */
  place?: string;
};

/**
 * Where a name can be written after a dot, and what it is read from: a list
 * has `.count`, a token has its attributes. An editor completes from it.
 */
export type MemberScope = Span & {
  of: "tokens" | "token";
  /** Null where the place is not known. */
  place: string | null;
};

/**
 * The argument a function computes per token: where the attributes of the
 * tokens of `place` can be read.
 */
export type RowScope = Span & { place: string };

/** The most edits between a word and the name suggested in its place. */
const maxEdits = 2;

/**
 * The edits that turn one word into another, or `maxEdits + 1` for words
 * further apart than `maxEdits`.
 *
 * Two words within `maxEdits` of each other line up within `maxEdits`
 * letters, so only that band of each row is computed, and a row with nothing
 * near enough ends the count: the work grows with the length of the words,
 * and never with the product of the two lengths.
 */
const editDistance = (left: string, right: string): number => {
  const beyond = maxEdits + 1;
  if (Math.abs(left.length - right.length) > maxEdits) {
    return beyond;
  }
  const width = 2 * maxEdits + 1;
  /** The letter of `right` a place in the band of a row stands at. */
  const columnAt = (row: number, place: number) => row + place - maxEdits;
  let previous = Array.from({ length: width }, (_, place) => {
    const column = columnAt(0, place);
    return column >= 0 && column <= right.length ? column : beyond;
  });
  for (let row = 1; row <= left.length; row += 1) {
    const current: number[] = [];
    let nearest = beyond;
    for (let place = 0; place < width; place += 1) {
      const column = columnAt(row, place);
      let edits = beyond;
      if (column === 0) {
        edits = row;
      } else if (column > 0 && column <= right.length) {
        edits = Math.min(
          beyond,
          (previous[place + 1] ?? beyond) + 1,
          (current[place - 1] ?? beyond) + 1,
          (previous[place] ?? beyond) +
            (left.charAt(row - 1) === right.charAt(column - 1) ? 0 : 1),
        );
      }
      current.push(edits);
      nearest = Math.min(nearest, edits);
    }
    if (nearest > maxEdits) {
      return beyond;
    }
    previous = current;
  }
  return previous[right.length - left.length + maxEdits] ?? beyond;
};

/** Whether a tree lacks no operand. One that lacks any has no format. */
const isWhole = (tree: ExpressionNode): boolean => {
  let whole = true;
  walkExpression(tree, (node) => {
    whole = whole && node.kind !== "missing";
  });
  return whole;
};

/**
 * The names looked at and the letters compared, for the suggestions of one
 * model object. A model of many texts that each write many words nobody has
 * would otherwise look at every name for every such word.
 */
const maxSuggestionWork = 5_000_000;

/** What is left of the work that suggesting names for one model object may take. */
const suggestionBudgetOf = perModel(() => ({ left: maxSuggestionWork }));

/**
 * The fix that writes the name nearest to a word nobody has, if one is near
 * and the budget is not spent. `names` lists the names to look at, and
 * `write` gives a name as the text writes it.
 */
const suggestion = (
  budget: { left: number },
  word: string,
  names: () => readonly string[],
  write: (name: string) => string = (name) => name,
): ExpressionDiagnostic["fix"] => {
  if (budget.left <= 0) {
    return undefined;
  }
  const candidates = names();
  let work = candidates.length;
  const lowered = word.toLowerCase();
  let best: string | null = null;
  let bestDistance = maxEdits + 1;
  for (const name of candidates) {
    // A name of another length is never near enough: skip its lower-casing.
    if (Math.abs(name.length - word.length) > maxEdits) {
      continue;
    }
    work += word.length;
    const distance = editDistance(lowered, name.toLowerCase());
    if (distance < bestDistance) {
      best = name;
      bestDistance = distance;
    }
  }
  // oxlint-disable-next-line no-param-reassign -- the budget is shared, and spent here
  budget.left -= work;
  return best === null
    ? undefined
    : { label: `Use ${write(best)}`, replacement: write(best) };
};

/** What an attribute of a token is. */
type AttributeType = "number" | "boolean" | "text";

type AttributeTypes = ReadonlyMap<string, AttributeType>;

const noAttributes: AttributeTypes = new Map();

const attributeTypesCache = new WeakMap<object, AttributeTypes>();

/**
 * The attributes of a list, each with its type. Kept for the list, which the
 * places of one token type share.
 */
const attributeTypesOf = (
  attributes: NonNullable<ExpressionModel["places"][number]["attributes"]>,
): AttributeTypes => {
  let types = attributeTypesCache.get(attributes);
  if (!types) {
    types = new Map(
      attributes.map((attribute) => [attribute.name, attribute.type]),
    );
    attributeTypesCache.set(attributes, types);
  }
  return types;
};

const articles: Record<ValueType, string> = {
  number: "a number",
  boolean: "a condition",
  text: "a text",
  tokens: "a list of tokens",
};

const unknown: ExpressionType = { type: "unknown", temporal: false };
const number: ExpressionType = { type: "number", temporal: false };

/** The tokens a function is computing on, one at a time. */
type Row = {
  /** Null where the list is not known to be the tokens of a place. */
  place: string | null;
  attributes: ReadonlyMap<string, AttributeType>;
  /** Set once the argument reads an attribute of the token. */
  read: boolean;
};

/**
 * Resolves each name of a tree against the model, gives every part its type,
 * and reports what does not fit: a name nobody has, a metric that reads
 * itself, a function given the wrong arguments, a text that is not compared
 * with a text, and a result that is not what the target is. A list of tokens where a number is needed is how many
 * tokens it holds. A chain of metrics that never ends is reported where
 * `chainFrom` is given: `metricChains` gives one for the metrics of a model.
 */
export const checkExpression = (
  tree: ExpressionNode,
  model: ExpressionModel,
  target: ExpressionTarget,
  chainFrom?: MetricChains["chainFrom"],
): {
  references: ResolvedReference[];
  diagnostics: ExpressionDiagnostic[];
  type: ExpressionType;
  memberScopes: MemberScope[];
  rowScopes: RowScope[];
  /** Where the name of each call of the form on a list of tokens starts. */
  overTokens: number[];
  types: Map<ExpressionNode, ExpressionType>;
} => {
  const diagnostics: ExpressionDiagnostic[] = [];
  const references: ResolvedReference[] = [];
  const memberScopes: MemberScope[] = [];
  const rowScopes: RowScope[] = [];
  const overTokens: number[] = [];
  /** The functions computing per token around the part, outermost first. */
  const rows: Row[] = [];
  const self = target.kind === "metric" ? target.self : undefined;
  /** Every name the text can read. Listed only where a name is unknown. */
  const allNames = () => [
    ...model.places.map((place) => place.name),
    ...model.parameters.map((parameter) => parameter.name),
    ...model.metrics
      .map((metric) => metric.name)
      .filter((name) => name !== self),
  ];

  /** The attributes the tokens of a place carry, each with its type. */
  const attributesOf = (place: string): AttributeTypes => {
    const attributes = placeNamed(model, place)?.attributes;
    return attributes ? attributeTypesOf(attributes) : noAttributes;
  };
  const suggestions = suggestionBudgetOf(model);

  /** Reports an error on a part of the text, with the edit that resolves it where there is one. */
  const error = (
    node: Span,
    message: string,
    fix?: ExpressionDiagnostic["fix"],
  ) => {
    diagnostics.push({
      severity: "error",
      message,
      from: node.from,
      to: node.to,
      ...(fix ? { fix } : {}),
    });
  };

  /** One way to read an attribute of each token of a place, as an example. */
  const exampleOf = (place: string, attribute: string): string =>
    `SUM(${writeName(place)}, .${attribute})`;

  /**
   * Reports a part that is not what its place takes. A list of tokens where
   * a number is needed is none: it is how many tokens the list holds.
   */
  const expectType = (
    node: ExpressionNode,
    found: ExpressionType,
    wanted: ValueType,
    owner: string,
  ): void => {
    if (
      found.type === "unknown" ||
      found.type === wanted ||
      (wanted === "number" && found.type === "tokens")
    ) {
      return;
    }
    // The one name that is a condition is a parameter of type boolean.
    const given =
      node.kind === "reference" && found.type === "boolean"
        ? `the parameter "${node.name}" is true or false`
        : `this is ${articles[found.type]}`;
    error(node, `${owner} takes ${articles[wanted]}, and ${given}.`);
  };

  /** The type of one attribute of the tokens of a place, reported where the place has none by that name. */
  const attributeOf = (
    place: string | null,
    attribute: string,
    span: Span,
  ): ExpressionType => {
    if (place === null || attribute === "") {
      return unknown;
    }
    const attributes = attributesOf(place);
    const type = attributes.get(attribute);
    if (type === undefined) {
      error(
        span,
        attributes.size === 0
          ? `The tokens of "${place}" carry no attributes.`
          : `The tokens of "${place}" have no attribute "${attribute}".`,
        suggestion(suggestions, attribute, () => [...attributes.keys()]),
      );
      return unknown;
    }
    return { type, temporal: false };
  };

  /**
   * Resolves a name against the model: a place is the list of its tokens, a
   * metric a number, and a parameter a number or a condition by its type.
   * Reports a name nobody has.
   */
  const checkReference = (node: ReferenceNode): ExpressionType => {
    const { name, from, to } = node;
    const resolved = resolveName(model, name);
    references.push({ name, from, to, target: resolved });
    if (resolved === "unknown") {
      const row = rows.at(-1);
      // A bare attribute name: what it lacks is its dot.
      if (row?.attributes.has(name)) {
        row.read = true;
        const written = `.${name}`;
        error(node, `An attribute of the token is written ${written}.`, {
          label: `Use ${written}`,
          replacement: written,
        });
        return unknown;
      }
      const asFunction = name.toUpperCase();
      error(
        node,
        functionNamed(name)
          ? `${asFunction} is a function: write ${asFunction}(…).`
          : `No place, parameter or metric named "${name}".`,
        suggestion(suggestions, name, allNames, writeName),
      );
      return unknown;
    }
    if (resolved === "place") {
      return { type: "tokens", temporal: false, place: name };
    }
    if (resolved === "parameter") {
      const { type } = parameterNamed(model, name)!;
      return { type, temporal: false };
    }
    const metric = metricNamed(model, name)!;
    if (name === self) {
      error(node, "A metric cannot read itself.");
    } else if (metric.expression !== null && chainFrom) {
      const chain = chainFrom(name, self);
      if (chain) {
        error(
          node,
          `This never ends: ${chain.names.map((entry) => `"${entry}"`).join(" reads ")}${chain.cut ? ", and so on" : ""}.`,
        );
      }
    }
    return number;
  };

  /** The type of an attribute of the token at hand. Reports one read outside a function on a list. */
  const checkPath = (node: PathNode): ExpressionType => {
    const row = rows.at(-1);
    if (!row) {
      error(
        node,
        `A name after a dot is an attribute of one token: it is read inside a function on a list, as in ${exampleOf("Queue", "wait")}.`,
      );
      return unknown;
    }
    row.read = true;
    memberScopes.push({ ...node.attributeSpan, of: "token", place: row.place });
    return attributeOf(row.place, node.attribute, node.attributeSpan);
  };

  /** The type of a name after a dot on a part: a number for `.count` on a list, an error for anything else. */
  const checkAccess = (
    node: AccessNode,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): ExpressionType => {
    const found = typeOf(node.target);
    if (found.type === "unknown") {
      return unknown;
    }
    if (found.type !== "tokens") {
      error(
        node.attributeSpan,
        `Only a list of tokens has something after a dot, and this is ${articles[found.type]}.`,
      );
      return unknown;
    }
    memberScopes.push({
      ...node.attributeSpan,
      of: "tokens",
      place: found.place ?? null,
    });
    if (node.attribute === "") {
      return unknown;
    }
    if (node.attribute === "count") {
      return number;
    }
    if (
      found.place !== undefined &&
      attributesOf(found.place).has(node.attribute)
    ) {
      error(
        node.attributeSpan,
        `"${node.attribute}" belongs to one token, and this is the whole list: read it inside a function, as in ${exampleOf(found.place, node.attribute)}.`,
      );
    } else {
      error(
        node.attributeSpan,
        "A list of tokens has .count and nothing else.",
        suggestion(
          suggestions,
          node.attribute === "length" ? "count" : node.attribute,
          () => ["count"],
        ),
      );
    }
    return unknown;
  };

  /**
   * Checks the argument after a list, which a function computes per token,
   * with the tokens of the list in reach of it. Answers what the argument
   * is, and whether it reads the token.
   */
  const checkPerToken = (
    node: CallNode,
    entry: ExpressionFunction,
    list: ExpressionType,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): { found: ExpressionType; readsToken: boolean } => {
    const arg = node.args[1]!;
    const parameter = parameterAt(entry, 1, true)!;
    const place = list.type === "tokens" ? (list.place ?? null) : null;
    const row: Row = {
      place,
      attributes: place === null ? new Map() : attributesOf(place),
      read: false,
    };
    // Where the argument can be written, whether or not it is yet.
    const from = node.separators[0]! + 1;
    const to = node.separators[1] ?? (node.closed ? node.to - 1 : node.to);
    if (place !== null) {
      rowScopes.push({ from, to, place });
    }
    rows.push(row);
    const found = typeOf(arg);
    rows.pop();
    expectType(arg, found, parameter.type, entry.name);
    return { found, readsToken: row.read };
  };

  /** Checks the window of a call: two numbers written out, the first at most the second. */
  const checkWindow = (
    { window }: CallNode,
    entry: ExpressionFunction,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): void => {
    if (!window) {
      return;
    }
    if (!entry.temporal) {
      window.bounds.forEach(typeOf);
      error(
        window,
        `${entry.name} takes no time window: only ${windowedFunctions} read a stretch of a run.`,
      );
      return;
    }
    for (const bound of window.bounds) {
      typeOf(bound);
      if (bound.kind !== "number" && bound.kind !== "missing") {
        error(bound, "A window bound is a number written out, such as 10.");
      }
    }
    const [from, to] = window.bounds;
    if (window.bounds.some((bound) => bound.kind === "missing")) {
      return;
    }
    if (window.bounds.length !== 2) {
      diagnostics.push({
        // A window may yet be given the bound it lacks.
        severity: window.bounds.length < 2 ? "incomplete" : "error",
        message: "A window is two numbers: [from, to].",
        from: window.from,
        to: window.to,
      });
    } else if (
      from?.kind === "number" &&
      to?.kind === "number" &&
      from.value > to.value
    ) {
      error(window, "A window runs forward: from is at most to.");
    }
  };

  /**
   * Checks a call against its function: its form, how many arguments it
   * takes, what each one is, and its window. Answers what the call gives.
   */
  const checkCall = (
    node: CallNode,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): ExpressionType => {
    const entry = functionNamed(node.callee);
    const [first, second] = node.args;
    if (!entry) {
      node.window?.bounds.forEach(typeOf);
      error(
        node.calleeSpan,
        `No function named ${node.callee}.`,
        suggestion(suggestions, node.callee, () =>
          expressionFunctions.map((candidate) => candidate.name),
        ),
      );
      node.args.forEach(typeOf);
      return unknown;
    }

    const firstType = first ? typeOf(first) : unknown;
    const listOnly = entry.required.length === 0;
    const owner = entry.name;
    const isList = firstType.type === "tokens" || firstType.type === "unknown";
    const carriesAttributes =
      firstType.place === undefined || attributesOf(firstType.place).size > 0;

    // The argument after a list is computed per token, and is checked with
    // the token in reach before the form of the call is known.
    const perToken =
      entry.overTokens !== undefined &&
      second !== undefined &&
      parameterAt(entry, 1, true)?.perToken === true &&
      (listOnly || isList)
        ? checkPerToken(node, entry, isList ? firstType : unknown, typeOf)
        : null;
    // A function of lists only is the form on a list. A function with both
    // forms is that form where the argument after the list reads the token:
    // MAX(Queue, .wait) is over the tokens of Queue, and MAX(Queue, Served)
    // is the larger of two counts. An argument not written yet is waited
    // for as the value per token.
    const listForm =
      entry.overTokens !== undefined &&
      (listOnly ||
        (perToken !== null &&
          (perToken.readsToken ||
            (second?.kind === "missing" && carriesAttributes))));
    if (listForm) {
      overTokens.push(node.calleeSpan.from);
    }
    const { required, optional, rest } = parametersOf(entry, listForm);
    const given = node.args.length;
    const most = required.length + optional.length;
    const fits = rest
      ? given >= required.length
      : given === required.length || given === most;
    const whole = node.args.every((arg) => arg.kind !== "missing");
    checkWindow(node, entry, typeOf);
    // The window given as two more arguments, the way a spreadsheet function
    // would take it: the text is rewritten with the window where it belongs.
    if (entry.temporal && !node.window && given === 3 && whole) {
      // An argument still being written has no format: the rewrite waits for it.
      const [condition, from, to] = node.args.every(isWhole)
        ? node.args.map(formatExpression)
        : [];
      const written =
        condition === undefined
          ? null
          : `${owner}[${from}, ${to}](${condition})`;
      error(
        node,
        `A time window is written in square brackets after the name: ${written ?? signatureOf(entry)}.`,
        written === null
          ? undefined
          : { label: `Write ${written}`, replacement: written },
      );
    } else if (!fits && whole && (node.closed || given > 0)) {
      // A call with no parenthesis yet is reported where the parenthesis goes.
      diagnostics.push({
        // A call may yet be given the arguments it lacks.
        severity: given < required.length ? "incomplete" : "error",
        message: entry.temporal
          ? `${owner} is written ${signatureOf(entry, false, false)}, or ${signatureOf(entry)} over a window.`
          : `${owner} is written ${signatureOf(entry, listForm)}.`,
        from: node.from,
        to: node.to,
      });
    }

    if (listForm && first) {
      if (firstType.type !== "tokens" && firstType.type !== "unknown") {
        error(
          first,
          `${owner} takes a list of tokens first, and this is ${articles[firstType.type]}.`,
        );
      } else if (!carriesAttributes) {
        error(
          first,
          `The tokens of "${firstType.place}" carry no attributes: there is nothing to compute from them but how many there are.`,
        );
      }
    }
    if (listForm && perToken?.found.temporal) {
      error(
        second!,
        `${owner} computes on the tokens of one instant, and this reads a whole run.`,
      );
    }

    node.args.forEach((arg, index) => {
      // The list is checked, and so is the argument after it where it was
      // read with the token in reach.
      if ((index === 0 && listForm) || (index === 1 && perToken !== null)) {
        return;
      }
      const parameter = parameterAt(entry, index, listForm);
      if (!parameter) {
        if (index > 0) {
          typeOf(arg);
        }
        return;
      }
      const found = index === 0 ? firstType : typeOf(arg);
      expectType(arg, found, parameter.type, owner);
      // In a metric the function that reads the run is reported by itself.
      if (
        found.temporal &&
        entry.result === "number" &&
        target.kind === "constraint"
      ) {
        error(
          arg,
          `${owner} chooses at one instant, and this condition reads a whole run.`,
        );
      }
    });

    if (entry.temporal && target.kind === "metric") {
      error(
        node.calleeSpan,
        `${owner} reads a whole run: it belongs in a constraint, and a metric is computed at one instant.`,
      );
    }
    const result = listForm ? entry.overTokens!.result : entry.result;
    return {
      type: result,
      temporal: entry.temporal === true,
      ...(result === "tokens" && firstType.place !== undefined
        ? { place: firstType.place }
        : {}),
    };
  };

  /**
   * Whether a side of a comparison is a name between double quotes that
   * nothing has: beside a text, it is a text written with the wrong quotes.
   */
  const isQuotedUnknown = (side: ExpressionNode): side is ReferenceNode =>
    side.kind === "reference" &&
    side.to - side.from === side.name.length + 2 &&
    resolveName(model, side.name) === "unknown";

  /**
   * Checks a comparison that has a text on one side: both sides are texts,
   * and the operator says whether they are the same. `left` and `right` are
   * null for a side that `isQuotedUnknown`, which is not read as a name.
   */
  const checkTextComparison = (
    node: ExpressionNode & { kind: "binary" },
    left: ExpressionType | null,
    right: ExpressionType | null,
  ): void => {
    if (node.operator !== "=" && node.operator !== "<>") {
      error(
        node,
        `Texts are compared with = and <>: ${node.operator} puts numbers in order.`,
      );
    }
    for (const [side, found] of [
      [node.left, left],
      [node.right, right],
    ] as const) {
      if (found === null && side.kind === "reference") {
        const written = writeText(side.name);
        error(side, `A text is written between single quotes: ${written}.`, {
          label: `Use ${written}`,
          replacement: written,
        });
      } else if (
        found !== null &&
        found.type !== "text" &&
        found.type !== "unknown"
      ) {
        error(
          side,
          `A text is compared with a text, and this is ${articles[found.type]}.`,
        );
      }
    }
  };

  /** The type of one node by its kind. `typeOf` gives the type of each part of it. */
  const typeOfKind = (
    node: ExpressionNode,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): ExpressionType => {
    switch (node.kind) {
      case "number":
        return number;
      case "boolean":
        return { type: "boolean", temporal: false };
      case "text":
        return { type: "text", temporal: false };
      case "missing":
        return unknown;
      case "reference":
        return checkReference(node);
      case "group":
        return typeOf(node.inner);
      case "path":
        return checkPath(node);
      case "access":
        return checkAccess(node, typeOf);
      case "call":
        return checkCall(node, typeOf);
      case "unary": {
        const operand = typeOf(node.operand);
        if (node.operator === "-") {
          expectType(node.operand, operand, "number", "-");
          return number;
        }
        expectType(node.operand, operand, "boolean", "NOT");
        return { type: "boolean", temporal: operand.temporal };
      }
      case "binary": {
        const { operator } = node;
        if (
          !isArithmetic(operator) &&
          operator !== "and" &&
          operator !== "or"
        ) {
          // A name in double quotes that nothing has is read as a name
          // unless the other side is a text.
          const leftQuoted = isQuotedUnknown(node.left);
          const rightQuoted = isQuotedUnknown(node.right);
          const leftRead = leftQuoted ? null : typeOf(node.left);
          const rightRead = rightQuoted ? null : typeOf(node.right);
          if (leftRead?.type === "text" || rightRead?.type === "text") {
            checkTextComparison(node, leftRead, rightRead);
            return { type: "boolean", temporal: false };
          }
          const left = leftRead ?? typeOf(node.left);
          const right = rightRead ?? typeOf(node.right);
          expectType(node.left, left, "number", operator);
          expectType(node.right, right, "number", operator);
          return { type: "boolean", temporal: false };
        }
        const left = typeOf(node.left);
        const right = typeOf(node.right);
        if (operator === "and" || operator === "or") {
          const owner = operator.toUpperCase();
          expectType(node.left, left, "boolean", owner);
          expectType(node.right, right, "boolean", owner);
          return {
            type: "boolean",
            temporal: left.temporal || right.temporal,
          };
        }
        expectType(node.left, left, "number", operator);
        expectType(node.right, right, "number", operator);
        return number;
      }
    }
  };

  const types = new Map<ExpressionNode, ExpressionType>();
  /** The type of a node, which it records in `types`. */
  const typeOf = (node: ExpressionNode): ExpressionType => {
    const found = typeOfKind(node, typeOf);
    types.set(node, found);
    return found;
  };

  const whole = typeOf(tree);
  // A list of tokens as the whole expression is how many tokens it holds.
  const type = whole.type === "tokens" ? number : whole;
  if (target.kind === "metric" && type.type === "boolean") {
    error(
      tree,
      "A metric is a number, and this is a condition. IF(…, 1, 0) makes a number of it.",
    );
  }
  if (type.type === "text") {
    error(
      tree,
      target.kind === "metric"
        ? "A metric is a number, and this is a text."
        : "A constraint is a condition, and this is a text: compare it, as in = 'open'.",
    );
  }
  if (target.kind === "constraint" && type.type === "number") {
    diagnostics.push({
      // A number is where every comparison starts: unfinished, not wrong.
      severity: "incomplete",
      message: "A constraint is a condition: compare this number, as in > 0.",
      from: tree.to,
      to: tree.to,
    });
  }

  return {
    references,
    diagnostics,
    type,
    memberScopes,
    rowScopes,
    overTokens,
    types,
  };
};
