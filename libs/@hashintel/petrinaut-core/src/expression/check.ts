import {
  accumulatorWord,
  expressionFunctions,
  functionNamed,
  listFunctions,
  parameterAt,
  parametersOf,
  signatureOf,
  writeFunctionName,
  type ExpressionFunction,
  type ValueType,
} from "./functions";
import {
  resolveName,
  type ExpressionModel,
  type ExpressionTarget,
  type ReferenceTarget,
} from "./model";
import {
  isArithmetic,
  writeName,
  type AccessNode,
  type CallNode,
  type ExpressionDiagnostic,
  type ExpressionDialect,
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
 * has `.count` and its methods, a token has its attributes. The editor
 * completes from it.
 */
export type MemberScope = Span & {
  of: "tokens" | "token";
  /** Null where the place is not known. */
  place: string | null;
};

/**
 * The argument a function computes per token: where the attributes of the
 * tokens of `place` can be read, and the names that can be read there
 * beside those of the model.
 */
export type RowScope = Span & {
  place: string;
  names: string[];
};

/** The edits that turn one word into another, capped: beyond `limit` it answers `limit + 1`. */
const editDistance = (left: string, right: string, limit: number): number => {
  if (Math.abs(left.length - right.length) > limit) {
    return limit + 1;
  }
  let previous = Array.from(
    { length: right.length + 1 },
    (_, column) => column,
  );
  for (let row = 1; row <= left.length; row += 1) {
    const current = [row];
    for (let column = 1; column <= right.length; column += 1) {
      current.push(
        Math.min(
          previous[column]! + 1,
          current[column - 1]! + 1,
          previous[column - 1]! +
            (left.charAt(row - 1) === right.charAt(column - 1) ? 0 : 1),
        ),
      );
    }
    previous = current;
  }
  return previous[right.length]!;
};

/**
 * The fix that writes the name nearest to a word nobody has, if one is near.
 * `write` gives the name as the text writes it.
 */
const suggestion = (
  word: string,
  names: readonly string[],
  write: (name: string) => string = (name) => name,
): ExpressionDiagnostic["fix"] => {
  const lowered = word.toLowerCase();
  let best: string | null = null;
  let bestDistance = 3;
  for (const name of names) {
    const distance = editDistance(lowered, name.toLowerCase(), 2);
    if (distance < bestDistance) {
      best = name;
      bestDistance = distance;
    }
  }
  return best === null
    ? undefined
    : { label: `Use ${write(best)}`, replacement: write(best) };
};

/**
 * The chain of metrics from `start` back to one already on the chain, or to
 * `self`: the proof that reading `start` never ends. Null where it does end.
 * `readsOf` gives the metrics a metric's expression reads.
 */
const circularChain = (
  start: string,
  self: string | undefined,
  readsOf: (name: string) => readonly string[],
): string[] | null => {
  /** The metrics whose reading is known to end. */
  const ends = new Set<string>();
  const visit = (name: string, chain: string[]): string[] | null => {
    if (name === self || chain.includes(name)) {
      return [...chain, name];
    }
    if (ends.has(name)) {
      return null;
    }
    for (const read of readsOf(name)) {
      const found = visit(read, [...chain, name]);
      if (found) {
        return found;
      }
    }
    ends.add(name);
    return null;
  };
  return visit(start, self === undefined ? [] : [self]);
};

const articles: Record<ValueType, string> = {
  number: "a number",
  boolean: "a condition",
  tokens: "a list of tokens",
};

/** How a message names a logical operator, in each style. */
const logicalInFormula = { and: "AND", or: "OR", "=>": "=>" };
const logicalInFluent = { and: "&&", or: "||", "=>": "=>" };

const unknown: ExpressionType = { type: "unknown", temporal: false };
const number: ExpressionType = { type: "number", temporal: false };

/** The tokens a function is computing on, one at a time. */
type Row = {
  /** Null where the list is not known to be the tokens of a place. */
  place: string | null;
  attributes: ReadonlyMap<string, "number" | "boolean">;
  /** Whether the function is a REDUCE, where `acc` is the result so far. */
  accumulator: boolean;
  /** Set once the argument reads an attribute of the token. */
  read: boolean;
};

/**
 * Resolves each name of a tree against the model, gives every part its type,
 * and reports what does not fit: a name nobody has, a metric that reads
 * itself, a function given the wrong arguments, and a result that is not
 * what the target is. A list of tokens where a number is needed is how many
 * tokens it holds. A chain of metrics that never ends is looked for where
 * `metricsReadBy` is given.
 */
export const checkExpression = (
  tree: ExpressionNode,
  model: ExpressionModel,
  target: ExpressionTarget,
  dialect: ExpressionDialect,
  metricsReadBy?: (name: string) => readonly string[],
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
  /** The values named by the `let`s around the part being checked. */
  const locals = new Map<string, { type: ExpressionType; depth: number }>();
  /** The functions computing per token around the part, outermost first. */
  const rows: Row[] = [];
  const self = target.kind === "metric" ? target.self : undefined;
  const allNames = [
    ...model.places.map((place) => place.name),
    ...model.parameters.map((parameter) => parameter.variableName),
    ...model.metrics
      .map((metric) => metric.name)
      .filter((name) => name !== self),
  ];
  const fluent = dialect === "fluent";

  const attributesOf = (
    place: string,
  ): ReadonlyMap<string, "number" | "boolean"> =>
    new Map(
      model.places
        .find((candidate) => candidate.name === place)
        ?.attributes?.map((attribute) => [attribute.name, attribute.type]),
    );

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

  /** A function as a text of this style names it: a method has its dot. */
  const shown = (entry: ExpressionFunction, asMethod: boolean): string =>
    `${asMethod ? "." : ""}${writeFunctionName(entry.name, dialect)}`;

  /** One way to read an attribute of each token of a place, as an example. */
  const exampleOf = (place: string, attribute: string): string =>
    fluent
      ? `${writeName(place)}.sum(.${attribute})`
      : `SUM(${writeName(place)}, .${attribute})`;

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
    error(
      node,
      `${owner} takes ${articles[wanted]}, and this is ${articles[found.type]}.`,
    );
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
        suggestion(attribute, [...attributes.keys()]),
      );
      return unknown;
    }
    return { type, temporal: false };
  };

  const checkReference = (node: ReferenceNode): ExpressionType => {
    const { name, from, to } = node;
    // The innermost binding wins: a `let` inside a REDUCE, or the `acc` of a
    // REDUCE inside the `let`. `depth` is how many functions were around the `let`.
    const local = locals.get(name);
    if (
      name === accumulatorWord &&
      rows.slice(local?.depth ?? 0).some((row) => row.accumulator)
    ) {
      references.push({ name, from, to, target: "accumulator" });
      return number;
    }
    if (local) {
      references.push({ name, from, to, target: "local" });
      return local.type;
    }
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
      const asFunction = writeFunctionName(name.toUpperCase(), dialect);
      error(
        node,
        functionNamed(name)
          ? `${asFunction} is a function: write ${asFunction}(…).`
          : `No place, parameter or metric named "${name}".`,
        suggestion(
          name,
          [
            ...locals.keys(),
            ...(rows.some((around) => around.accumulator)
              ? [accumulatorWord]
              : []),
            ...allNames,
          ],
          writeName,
        ),
      );
      return unknown;
    }
    if (resolved === "place") {
      return { type: "tokens", temporal: false, place: name };
    }
    if (resolved === "metric") {
      const metric = model.metrics.find((entry) => entry.name === name)!;
      if (name === self) {
        error(node, "A metric cannot read itself.");
      } else if (metric.expression !== null && metricsReadBy) {
        const chain = circularChain(name, self, metricsReadBy);
        if (chain) {
          error(
            node,
            `This never ends: ${chain.map((entry) => `"${entry}"`).join(" reads ")}.`,
          );
        }
      }
    }
    return number;
  };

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
    const method = functionNamed(node.attribute);
    if (fluent && method?.overTokens) {
      error(
        node.attributeSpan,
        `${shown(method, true)} is a method: write ${signatureOf(method, true, dialect).replace(/^tokens/u, "")}.`,
      );
    } else if (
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
        fluent
          ? `A list of tokens has .count and its methods, and "${node.attribute}" is neither.`
          : `A list of tokens has .count and nothing else.`,
        suggestion(node.attribute === "length" ? "count" : node.attribute, [
          "count",
          ...(fluent
            ? listFunctions.map((entry) => entry.name.toLowerCase())
            : []),
        ]),
      );
    }
    return unknown;
  };

  /**
   * Checks the argument a function computes per token, with the tokens of
   * the list in reach of it. Answers what the argument is, and whether it
   * reads the token.
   */
  const checkPerToken = (
    node: CallNode,
    index: number,
    entry: ExpressionFunction,
    list: ExpressionType,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): { found: ExpressionType; readsToken: boolean } => {
    const arg = node.args[index]!;
    const parameter = parameterAt(entry, index, true)!;
    const owner = shown(entry, node.method !== undefined);
    const place = list.type === "tokens" ? (list.place ?? null) : null;
    const row: Row = {
      place,
      attributes: place === null ? new Map() : attributesOf(place),
      accumulator: parameter.accumulator === true,
      read: false,
    };
    // Where the argument can be written, whether or not it is yet.
    const written = node.method ? index - 1 : index;
    const from =
      written === 0 ? node.argsFrom : node.separators[written - 1]! + 1;
    const to =
      node.separators[written] ?? (node.closed ? node.to - 1 : node.to);
    if (place !== null) {
      rowScopes.push({
        from,
        to,
        place,
        names: row.accumulator ? [accumulatorWord] : [],
      });
    }
    rows.push(row);
    const found = typeOf(arg);
    rows.pop();
    expectType(arg, found, parameter.type as ValueType, owner);
    return { found, readsToken: row.read };
  };

  const checkCall = (
    node: CallNode,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): ExpressionType => {
    const asMethod = node.method !== undefined;
    const entry = functionNamed(node.callee);
    const [first, ...others] = node.args;
    if (!entry || (asMethod && !entry.overTokens)) {
      const written = writeFunctionName(node.callee, dialect);
      error(
        node.calleeSpan,
        asMethod
          ? `A list of tokens has no method named ${written}.`
          : `No function named ${written}.`,
        suggestion(
          node.callee,
          (asMethod ? listFunctions : expressionFunctions).map(
            (candidate) => candidate.name,
          ),
          (name) => writeFunctionName(name, dialect),
        ),
      );
      node.args.forEach(typeOf);
      return unknown;
    }

    const firstType = first ? typeOf(first) : unknown;
    const listOnly = entry.required.length === 0;
    const [second] = others;
    const owner = shown(entry, asMethod);
    const isList = firstType.type === "tokens" || firstType.type === "unknown";
    const carriesAttributes =
      firstType.place === undefined || attributesOf(firstType.place).size > 0;

    // The argument after a list is computed per token, and is checked with
    // the token in reach before the form of the call is known.
    const perToken =
      entry.overTokens !== undefined &&
      second !== undefined &&
      parameterAt(entry, 1, true)?.perToken === true &&
      (listOnly || asMethod || firstType.type === "tokens")
        ? checkPerToken(node, 1, entry, isList ? firstType : unknown, typeOf)
        : null;
    // A function of lists only and a method are the form on a list. A
    // function with both forms is that form where the argument after the
    // list reads the token: MAX(Queue, .wait) is over the tokens of Queue,
    // and MAX(Queue, Served) is the larger of two counts. An argument not
    // written yet is waited for as the value per token.
    const listForm =
      entry.overTokens !== undefined &&
      (listOnly ||
        asMethod ||
        (perToken !== null &&
          (perToken.readsToken ||
            (second?.kind === "missing" && carriesAttributes))));
    if (listForm) {
      overTokens.push(node.calleeSpan.from);
    }
    const { required, optional, rest } = parametersOf(entry, listForm);
    const given = node.args.length;
    const most = required.length + optional.length;
    let fits = given === required.length;
    if (rest) {
      fits = given >= required.length;
    } else if (entry.optionalInOrder || listForm) {
      fits ||= given > required.length && given <= most;
    } else {
      fits ||= optional.length > 0 && given === most;
    }
    const whole = node.args.every((arg) => arg.kind !== "missing");
    if (!fits && whole) {
      diagnostics.push({
        // A call may yet be given the arguments it lacks.
        severity: given < required.length ? "incomplete" : "error",
        message: `${owner} is written ${signatureOf(entry, listForm, dialect)}.`,
        from: asMethod ? node.method!.dot : node.from,
        to: node.to,
      });
    }

    if (listForm && first) {
      if (firstType.type !== "tokens" && firstType.type !== "unknown") {
        error(
          asMethod ? node.calleeSpan : first,
          asMethod
            ? `Only a list of tokens has methods, and this is ${articles[firstType.type]}.`
            : `${owner} takes a list of tokens first, and this is ${articles[firstType.type]}.`,
        );
      } else if (!carriesAttributes) {
        error(
          first,
          `The tokens of "${firstType.place}" carry no attributes: there is nothing to compute from them but how many there are.`,
        );
      } else if (fluent && !asMethod && firstType.type === "tokens") {
        error(
          node.calleeSpan,
          `What works on a list is a method of it here: ${signatureOf(entry, true, dialect)}.`,
        );
      } else if (
        !listOnly &&
        perToken !== null &&
        !perToken.readsToken &&
        second?.kind !== "missing"
      ) {
        // A method is the form on a list whatever it is given, and the same
        // text as a function would be a function of numbers.
        error(
          second!,
          `${owner} computes on each token, and this reads none: an attribute of the token is written after a dot, as in .${
            firstType.place === undefined
              ? "name"
              : [...attributesOf(firstType.place).keys()][0]
          }.`,
        );
      }
    }
    if (listForm && perToken?.found.temporal) {
      error(
        second!,
        `${owner} computes on the tokens of one instant, and this reads a whole run.`,
      );
    }

    let temporal = entry.temporal === true;
    const literals: number[] = [];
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
      if (parameter.literal) {
        if (arg.kind === "number") {
          literals.push(arg.value);
        } else if (arg.kind !== "missing") {
          typeOf(arg);
          error(arg, "A window bound is a number written out, such as 10.");
        }
        return;
      }
      if (parameter.type === "choice") {
        const choices = parameter.choices ?? [];
        if (
          arg.kind !== "missing" &&
          !(
            arg.kind === "reference" && choices.includes(arg.name.toLowerCase())
          )
        ) {
          error(
            arg,
            `The ${parameter.name} of ${owner} is one of ${choices.join(", ")}.`,
          );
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
      temporal = temporal || (found.temporal && entry.result === "boolean");
    });
    const [from, to] = literals;
    if (from !== undefined && to !== undefined && from > to) {
      error(node, "A window runs forward: from is at most to.");
    }
    const share = entry.name === "PERCENTILE" ? others[1] : undefined;
    if (share?.kind === "number" && (share.value < 0 || share.value > 1)) {
      error(share, "A share is from 0 to 1: 0.95 is the 95th percentile.");
    }

    if (entry.temporal && target.kind === "metric") {
      error(
        node.calleeSpan,
        `${owner} reads a whole run: it belongs in a constraint, and a metric is computed at one instant.`,
      );
    }
    const result = listForm ? entry.overTokens!.result : entry.result;
    return {
      type: result,
      temporal,
      ...(result === "tokens" && firstType.place !== undefined
        ? { place: firstType.place }
        : {}),
    };
  };

  const typeOfKind = (
    node: ExpressionNode,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): ExpressionType => {
    switch (node.kind) {
      case "number":
        return number;
      case "boolean":
        return { type: "boolean", temporal: false };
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
      case "let": {
        const value = typeOf(node.value);
        const shadowed = locals.get(node.name);
        if (node.name !== "") {
          locals.set(node.name, { type: value, depth: rows.length });
        }
        const body = typeOf(node.body);
        if (shadowed) {
          locals.set(node.name, shadowed);
        } else {
          locals.delete(node.name);
        }
        return body;
      }
      case "call":
        return checkCall(node, typeOf);
      case "unary": {
        const operand = typeOf(node.operand);
        if (node.operator === "-") {
          expectType(node.operand, operand, "number", "-");
          return number;
        }
        expectType(node.operand, operand, "boolean", fluent ? "!" : "NOT");
        return { type: "boolean", temporal: operand.temporal };
      }
      case "binary": {
        const { operator } = node;
        const left = typeOf(node.left);
        const right = typeOf(node.right);
        if (operator === "and" || operator === "or" || operator === "=>") {
          const owner = (fluent ? logicalInFluent : logicalInFormula)[operator];
          expectType(node.left, left, "boolean", owner);
          expectType(node.right, right, "boolean", owner);
          return {
            type: "boolean",
            temporal: left.temporal || right.temporal,
          };
        }
        expectType(node.left, left, "number", operator);
        expectType(node.right, right, "number", operator);
        return isArithmetic(operator)
          ? number
          : { type: "boolean", temporal: false };
      }
    }
  };

  const types = new Map<ExpressionNode, ExpressionType>();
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
      `A metric is a number, and this is a condition. ${writeFunctionName("IF", dialect)}(…, 1, 0) makes a number of it.`,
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
