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

/** What lowering reads of a tree that checks: what each name stands for, and the type of each part. */
export type CheckedTree = {
  references: readonly ResolvedReference[];
  types: ReadonlyMap<ExpressionNode, ExpressionType>;
};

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
  /** `token` is the token a function of the fluent style names: only its attributes are values. */
  type: ValueType | "token" | "unknown";
  temporal: boolean;
  /** For a list of tokens and for one token: the place they are of. */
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
 * tokens of `place` can be read, and the names that stand for the token and
 * for the result so far there.
 */
export type RowScope = Span & {
  place: string;
  /** The name a function gives the token. Null where it is read as `.name`. */
  token: string | null;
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

const articles: Record<ValueType | "token", string> = {
  number: "a number",
  boolean: "a condition",
  tokens: "a list of tokens",
  token: "one token",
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
  /** The name the token has. Null in a formula, which reads it as `.name`. */
  token: string | null;
  /** The name the result so far has, in a REDUCE. */
  accumulator: string | null;
};

/**
 * Resolves each name of a tree against the model, gives every part its type,
 * and reports what does not fit: a name nobody has, a metric that reads
 * itself, a function given the wrong arguments, a list where a number is
 * needed, and a result that is not what the target is. A chain of metrics
 * that never ends is looked for where `metricsReadBy` is given.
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

  /** The fix that counts a place written where one number is needed. */
  const countFix = (
    node: ExpressionNode,
  ): ExpressionDiagnostic["fix"] | undefined =>
    node.kind === "reference" && resolveName(model, node.name) === "place"
      ? {
          label: `Use ${node.name}.count`,
          replacement: `${writeName(node.name)}.count`,
        }
      : undefined;

  /** What to add to a message about a part that is no number. */
  const numberHint = (found: ExpressionType): string => {
    if (found.type === "tokens") {
      return " Its .count is how many there are.";
    }
    return found.type === "token"
      ? " Read one of its attributes, after a dot."
      : "";
  };

  const expectType = (
    node: ExpressionNode,
    found: ExpressionType,
    wanted: ValueType,
    owner: string,
  ): void => {
    if (found.type === "unknown" || found.type === wanted) {
      return;
    }
    error(
      node,
      `${owner} takes ${articles[wanted]}, and this is ${articles[found.type]}.${
        wanted === "number" ? numberHint(found) : ""
      }`,
      wanted === "number" && found.type === "tokens"
        ? countFix(node)
        : undefined,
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
    // The innermost binding wins: a `let` inside a function, or a name the
    // function gives inside the `let`. `depth` is how many functions were around the `let`.
    const local = locals.get(name);
    for (
      let level = rows.length - 1;
      level >= (local?.depth ?? 0);
      level -= 1
    ) {
      const row = rows[level]!;
      if (row.token === name) {
        references.push({ name, from, to, target: "token" });
        return {
          type: "token",
          temporal: false,
          ...(row.place === null ? {} : { place: row.place }),
        };
      }
      if (row.accumulator === name) {
        references.push({ name, from, to, target: "accumulator" });
        return number;
      }
    }
    if (local) {
      references.push({ name, from, to, target: "local" });
      return local.type;
    }
    const resolved = resolveName(model, name);
    references.push({ name, from, to, target: resolved });
    if (resolved === "unknown") {
      const row = rows.at(-1);
      // A bare attribute name: what it lacks is its dot, or the name of
      // the token where a function gives it one.
      if (row?.attributes.has(name)) {
        const written = `${row.token ?? ""}.${name}`;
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
            ...rows
              .flatMap((around) => [around.token, around.accumulator])
              .filter((candidate) => candidate !== null),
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
      } else if (metric.expression === null) {
        error(
          node,
          `"${name}" is written in TypeScript: an expression reads metrics written as expressions.`,
        );
      } else if (metricsReadBy) {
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
    if (found.type === "token") {
      memberScopes.push({
        ...node.attributeSpan,
        of: "token",
        place: found.place ?? null,
      });
      return attributeOf(
        found.place ?? null,
        node.attribute,
        node.attributeSpan,
      );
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
   * the list in reach of it.
   */
  const checkPerToken = (
    node: CallNode,
    index: number,
    entry: ExpressionFunction,
    list: ExpressionType,
    typeOf: (node: ExpressionNode) => ExpressionType,
  ): void => {
    const arg = node.args[index]!;
    const parameter = parameterAt(entry, index, true)!;
    const owner = shown(entry, node.method !== undefined);
    const place = list.type === "tokens" ? (list.place ?? null) : null;
    const row: Row = {
      place,
      attributes: place === null ? new Map() : attributesOf(place),
      token: null,
      accumulator: null,
    };
    let body = arg;
    if (arg.kind === "lambda") {
      const wanted = parameter.accumulator ? 2 : 1;
      if (arg.params.length !== wanted) {
        error(
          arg.params.length === 0
            ? arg
            : { from: arg.params[0]!.from, to: arg.params.at(-1)!.to },
          parameter.accumulator
            ? `${owner} takes a function of the result so far and the token: (${accumulatorWord}, token) => …`
            : `${owner} takes a function of one token: token => …`,
        );
      }
      // The last name is the token, whatever the count: the body still
      // resolves where the names are too few or too many.
      const [first] = arg.params;
      const reduces = parameter.accumulator === true && arg.params.length > 1;
      row.token = arg.params.at(-1)?.name ?? null;
      row.accumulator = reduces ? (first?.name ?? null) : null;
      for (const param of arg.params) {
        references.push({
          name: param.name,
          from: param.from,
          to: param.to,
          target: reduces && param === first ? "accumulator" : "token",
        });
      }
      body = arg.body;
    } else {
      row.accumulator = parameter.accumulator ? accumulatorWord : null;
    }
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
        token: row.token,
        names: [row.accumulator, row.token].filter((name) => name !== null),
      });
    }
    rows.push(row);
    const found = typeOf(body);
    rows.pop();
    expectType(body, found, parameter.type as ValueType, owner);
    if (found.temporal) {
      error(
        body,
        `${owner} computes on the tokens of one instant, and this reads a whole run.`,
      );
    }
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
      for (const arg of node.args) {
        typeOf(arg.kind === "lambda" ? arg.body : arg);
      }
      return unknown;
    }

    // Every function takes a plain value first, and some are read by it.
    const firstType = first ? typeOf(first) : unknown;
    const listOnly = entry.required.length === 0;
    const listForm =
      entry.overTokens !== undefined &&
      (listOnly || asMethod || firstType.type === "tokens");
    if (listForm) {
      overTokens.push(node.calleeSpan.from);
    }
    const owner = shown(entry, asMethod);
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

    let listFits = true;
    if (listForm && first) {
      if (firstType.type !== "tokens" && firstType.type !== "unknown") {
        listFits = false;
        error(
          asMethod ? node.calleeSpan : first,
          asMethod
            ? `Only a list of tokens has methods, and this is ${articles[firstType.type]}.`
            : `${owner} takes a list of tokens first, and this is ${articles[firstType.type]}.`,
        );
      } else if (
        firstType.place !== undefined &&
        attributesOf(firstType.place).size === 0
      ) {
        error(
          first,
          `The tokens of "${firstType.place}" carry no attributes: there is nothing to compute from them, and .count is all the list has.`,
        );
      } else if (fluent && !asMethod && firstType.type === "tokens") {
        error(
          node.calleeSpan,
          `What works on a list is a method of it here: ${signatureOf(entry, true, dialect)}.`,
        );
      }
    }

    let temporal = entry.temporal === true;
    const literals: number[] = [];
    node.args.forEach((arg, index) => {
      if (index === 0 && listForm) {
        return;
      }
      const parameter = parameterAt(entry, index, listForm);
      if (!parameter) {
        if (index > 0) {
          typeOf(arg.kind === "lambda" ? arg.body : arg);
        }
        return;
      }
      if (parameter.perToken) {
        checkPerToken(
          node,
          index,
          entry,
          listFits ? firstType : unknown,
          typeOf,
        );
        return;
      }
      if (arg.kind === "lambda") {
        typeOf(arg.body);
        error(
          arg,
          `The ${parameter.name} of ${owner} is a value, not a function.`,
        );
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
      case "lambda":
        // A function that is no argument computed per token: its body is
        // still read, so the names in it resolve.
        typeOf(node.body);
        error(
          node,
          "A function of a token is the argument of a method of a list.",
        );
        return unknown;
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

  const type = typeOf(tree);
  if (target.kind === "metric" && type.type === "boolean") {
    error(
      tree,
      `A metric is a number, and this is a condition. ${writeFunctionName("IF", dialect)}(…, 1, 0) makes a number of it.`,
    );
  }
  if (type.type === "tokens" || type.type === "token") {
    error(
      tree,
      target.kind === "metric"
        ? `A metric is one number, and this is ${articles[type.type]}.${numberHint(type)}`
        : `A constraint is a condition, and this is ${articles[type.type]}.`,
      target.kind === "metric" && type.type === "tokens"
        ? countFix(tree)
        : undefined,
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
