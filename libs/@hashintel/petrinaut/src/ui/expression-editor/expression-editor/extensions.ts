/**
 * The CodeMirror state of the expression editor: the model and target it
 * checks against, the analysis of its text, the chips, function nodes and
 * marks drawn from it, the completion source and the argument hint.
 */
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  completionKeymap,
  completionStatus,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands";
import {
  EditorState,
  StateEffect,
  StateField,
  type Extension,
  type Range,
  type Transaction,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  keymap,
  placeholder,
  showTooltip,
  WidgetType,
  type DecorationSet,
  type Tooltip,
} from "@codemirror/view";

import {
  analyzeExpression,
  evaluateBindings,
  expressionFunctions,
  functionNamed,
  listFunctions,
  parameterAt,
  parametersOf,
  signatureOf,
  valuesOfModel,
  walkExpression,
  writeFunctionName,
  writeName,
  type CallNode,
  type ExpressionAnalysis,
  type ExpressionDiagnostic,
  type ExpressionDialect,
  type ExpressionFunction,
  type ExpressionModel,
  type ExpressionNode,
  type ExpressionTarget,
  type ExpressionValue,
  type FunctionGroup,
} from "@hashintel/petrinaut-core";

/** What the text is checked against, what it is for, and how it is written. */
export type EditorContext = {
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect: ExpressionDialect;
};

type ChipTarget = "place" | "parameter" | "metric" | "local" | "attribute";

/**
 * How an error touches a chip: `own` where the error is the name itself,
 * `within` where the name is part of a longer stretch in error.
 */
type ChipError = "own" | "within" | null;

/** Replaces the model and the target the text is checked against. */
export const setContext = StateEffect.define<EditorContext>();

const contextField = StateField.define<EditorContext>({
  create: () => ({
    model: { places: [], parameters: [], metrics: [] },
    target: { kind: "metric" },
    dialect: "formula",
  }),
  update: (context, transaction) =>
    transaction.effects.find((effect) => effect.is(setContext))?.value ??
    context,
});

/**
 * Where the caret stands right after typing: the end of the name being
 * written, which is not yet drawn as a chip or marked as an error. Null once
 * the caret moves or the field loses focus.
 */
const settleTyping = StateEffect.define<null>();

const wordCharacter = /\w/u;

/**
 * Whether a deletion took letters off a name and left the caret on what is
 * left of it: the name is as unfinished as one being typed.
 */
const shortensAName = (transaction: Transaction): boolean => {
  const { head } = transaction.newSelection.main;
  if (!wordCharacter.test(transaction.state.sliceDoc(head - 1, head))) {
    return false;
  }
  let tookLetters = false;
  transaction.changes.iterChanges((from, to) => {
    tookLetters ||= wordCharacter.test(
      transaction.startState.sliceDoc(from, to),
    );
  });
  return tookLetters;
};

const typingField = StateField.define<number | null>({
  create: () => null,
  update: (typingAt, transaction) => {
    if (transaction.effects.some((effect) => effect.is(settleTyping))) {
      return null;
    }
    if (transaction.docChanged) {
      return transaction.isUserEvent("input.type") ||
        (transaction.isUserEvent("delete") && shortensAName(transaction))
        ? transaction.newSelection.main.head
        : null;
    }
    return transaction.selection ? null : typingAt;
  },
});

const setFocused = StateEffect.define<boolean>();

/** Whether the field has the keyboard: the argument hint shows only then. */
const focusedField = StateField.define<boolean>({
  create: () => false,
  update: (focused, transaction) =>
    transaction.effects.find((effect) => effect.is(setFocused))?.value ??
    focused,
});

/**
 * Whether the completion list is open or about to be. A field of its own, so
 * that what is drawn around the list can depend on it.
 */
const listOpenField = StateField.define<boolean>({
  create: () => false,
  update: (_open, transaction) => completionStatus(transaction.state) !== null,
});

const analysisOf = (state: EditorState, text: string): ExpressionAnalysis => {
  const { model, target, dialect } = state.field(contextField);
  return analyzeExpression(text, model, target, dialect);
};

const analysisField = StateField.define<ExpressionAnalysis>({
  create: (state) => analysisOf(state, state.doc.toString()),
  update: (analysis, transaction) =>
    transaction.docChanged ||
    transaction.effects.some((effect) => effect.is(setContext))
      ? analysisOf(transaction.state, transaction.newDoc.toString())
      : analysis,
});

const chipTitles: Record<ChipTarget, string> = {
  place: "Place: the list of its tokens",
  parameter: "Parameter",
  metric: "Metric",
  local: "A value named in this expression",
  attribute: "An attribute of the token",
};

class ChipWidget extends WidgetType {
  readonly name: string;
  readonly target: ChipTarget;
  readonly error: ChipError;
  /** Whether `.count` is written straight after: the two are one pill. */
  readonly joined: boolean;

  constructor(
    name: string,
    target: ChipTarget,
    error: ChipError,
    joined: boolean,
  ) {
    super();
    this.name = name;
    this.target = target;
    this.error = error;
    this.joined = joined;
  }

  override eq(other: ChipWidget): boolean {
    return (
      other.name === this.name &&
      other.target === this.target &&
      other.error === this.error &&
      other.joined === this.joined
    );
  }

  override toDOM(): HTMLElement {
    const chip = document.createElement("span");
    chip.className = "cm-expression-chip";
    chip.dataset.target = this.target;
    if (this.error) {
      chip.dataset.error = this.error;
    }
    if (this.joined) {
      chip.dataset.joined = "true";
    }
    chip.textContent = this.name;
    chip.title = chipTitles[this.target];
    return chip;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/**
 * The errors drawn in the text: those that cover some of it, other than the
 * one that ends at the name being written.
 */
const markedErrors = (state: EditorState): ExpressionDiagnostic[] => {
  const typingAt = state.field(typingField);
  return state
    .field(analysisField)
    .diagnostics.filter(
      (diagnostic) =>
        diagnostic.severity === "error" &&
        diagnostic.to > diagnostic.from &&
        diagnostic.to !== typingAt,
    );
};

/**
 * Where `.count` is written straight after a name that is drawn as a chip:
 * the position the name ends at, with what the chip stands for. There the
 * chip and `.count` are drawn as the two halves of one pill.
 */
const countJoints = (state: EditorState): Map<number, ChipTarget> => {
  const typingAt = state.field(typingField);
  const { references, memberScopes } = state.field(analysisField);
  const joints = new Map<number, ChipTarget>();
  for (const scope of memberScopes) {
    const dot = scope.from - 1;
    if (
      scope.of !== "tokens" ||
      state.sliceDoc(scope.from, scope.to) !== "count" ||
      state.sliceDoc(dot, scope.from) !== "."
    ) {
      continue;
    }
    const reference = references.find(
      (candidate) => candidate.to === dot && candidate.to !== typingAt,
    );
    if (
      reference &&
      reference.target !== "unknown" &&
      reference.target !== "token" &&
      reference.target !== "accumulator"
    ) {
      joints.set(dot, reference.target);
    }
  }
  return joints;
};

const chipsOf = (state: EditorState): DecorationSet => {
  const typingAt = state.field(typingField);
  const { references, tree, memberScopes } = state.field(analysisField);
  const errors = markedErrors(state);
  const joints = countJoints(state);
  // The underline of an error is drawn on text, and a chip is not text: it
  // is told of the error, and draws it itself.
  const errorOn = (from: number, to: number): ChipError => {
    // The dot before an attribute is part of what the chip stands for.
    const dotted = state.sliceDoc(from - 1, from) === "." ? from - 1 : from;
    if (
      errors.some(
        (error) =>
          error.to === to && (error.from === from || error.from === dotted),
      )
    ) {
      return "own";
    }
    return errors.some((error) => error.from <= from && error.to >= to)
      ? "within"
      : null;
  };
  const chip = (
    name: string,
    target: ChipTarget,
    from: number,
    to: number,
  ): Range<Decoration> =>
    Decoration.replace({
      widget: new ChipWidget(name, target, errorOn(from, to), joints.has(to)),
    }).range(from, to);
  const { model } = state.field(contextField);
  const chips = references.flatMap((reference): Range<Decoration>[] =>
    reference.target === "unknown" ||
    reference.target === "token" ||
    reference.target === "accumulator" ||
    reference.to === typingAt
      ? []
      : [chip(reference.name, reference.target, reference.from, reference.to)],
  );
  // An attribute a token has is a chip wherever it is read.
  for (const scope of memberScopes) {
    const name = state.sliceDoc(scope.from, scope.to);
    if (
      scope.of === "token" &&
      scope.to !== typingAt &&
      model.places
        .find((place) => place.name === scope.place)
        ?.attributes?.some((attribute) => attribute.name === name)
    ) {
      chips.push(chip(name, "attribute", scope.from, scope.to));
    }
  }
  // The name a `let` gives is drawn as the chip its uses are drawn as.
  if (tree) {
    walkExpression(tree, (node) => {
      if (
        node.kind === "let" &&
        node.name !== "" &&
        node.nameSpan.to !== typingAt
      ) {
        chips.push(
          chip(node.name, "local", node.nameSpan.from, node.nameSpan.to),
        );
      }
    });
  }
  return Decoration.set(chips, true);
};

/** The chips, as a field of their own: they are also the ranges the caret skips. */
const chipField = StateField.define<DecorationSet>({
  create: chipsOf,
  update: (chips, transaction) =>
    transaction.docChanged ||
    transaction.effects.length > 0 ||
    transaction.startState.field(typingField) !==
      transaction.state.field(typingField)
      ? chipsOf(transaction.state)
      : chips,
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
});

const errorMark = Decoration.mark({ class: "cm-expression-error" });
const keywordMark = Decoration.mark({ class: "cm-expression-keyword" });
const bindingWordMark = Decoration.mark({ class: "cm-expression-binding" });
const numberMark = Decoration.mark({ class: "cm-expression-number" });

const parameterMark = Decoration.mark({ class: "cm-expression-parameter" });
const propertyMark = Decoration.mark({ class: "cm-expression-property" });

const joinedPropertyMarks = new Map<ChipTarget, Decoration>();

/** `.count` as the second half of the pill of the chip before it. */
const joinedPropertyMark = (target: ChipTarget): Decoration => {
  const known = joinedPropertyMarks.get(target);
  if (known) {
    return known;
  }
  const mark = Decoration.mark({
    class: "cm-expression-property cm-expression-property-joined",
    attributes: { "data-target": target },
  });
  joinedPropertyMarks.set(target, mark);
  return mark;
};
const pathDotMark = Decoration.mark({ class: "cm-expression-path-dot" });
const arrowMark = Decoration.mark({ class: "cm-expression-arrow" });

/**
 * The words of a condition, the words of a `let`, numbers, the names a
 * function gives its token and its result so far, `.count` and the dot of a
 * path, each in its own style.
 */
const syntaxMarks = EditorView.decorations.compute(
  [analysisField, typingField],
  (state) => {
    const { tokens, tree, references, memberScopes } =
      state.field(analysisField);
    const joints = countJoints(state);
    const marks: Range<Decoration>[] = tokens.flatMap((token) => {
      if (token.kind === "number") {
        return [numberMark.range(token.from, token.to)];
      }
      if (token.kind === "operator" && token.text === "=>") {
        return [arrowMark.range(token.from, token.to)];
      }
      if (token.kind !== "keyword") {
        return [];
      }
      const word = token.text.toLowerCase();
      return [
        (word === "let" || word === "in" ? bindingWordMark : keywordMark).range(
          token.from,
          token.to,
        ),
      ];
    });
    for (const reference of references) {
      if (reference.target === "token" || reference.target === "accumulator") {
        marks.push(parameterMark.range(reference.from, reference.to));
      }
    }
    for (const scope of memberScopes) {
      if (
        scope.of === "tokens" &&
        state.sliceDoc(scope.from, scope.to) === "count"
      ) {
        // With its dot, where the two are written together.
        const dotted = state.sliceDoc(scope.from - 1, scope.from) === ".";
        const joinedTo = joints.get(scope.from - 1);
        marks.push(
          (joinedTo ? joinedPropertyMark(joinedTo) : propertyMark).range(
            scope.from - (dotted ? 1 : 0),
            scope.to,
          ),
        );
      }
    }
    if (tree) {
      walkExpression(tree, (node) => {
        if (node.kind === "path" && node.attributeSpan.from > node.from) {
          marks.push(pathDotMark.range(node.from, node.attributeSpan.from));
        }
      });
    }
    return Decoration.set(marks, true);
  },
);

type NodePart = "head" | "body" | "tail";
type NodeGroup = FunctionGroup | "unknown";

/**
 * How many calls deep a node still gets a frame of its own height. The
 * lowest frame is still taller than a chip: a chip that reached the edge of
 * its frame would hide the line of it.
 */
const deepestFrame = 2;

const nodeMarks = new Map<string, Decoration>();

/** The mark of one part of a function node: one per part, group and depth. */
const nodeMark = (
  part: NodePart,
  group: NodeGroup,
  depth: number,
): Decoration => {
  const framed = Math.min(depth, deepestFrame);
  const key = `${part} ${group} ${framed}`;
  const known = nodeMarks.get(key);
  if (known) {
    return known;
  }
  const mark = Decoration.mark({
    class: `cm-expression-node cm-expression-node-${part}`,
    attributes: { "data-group": group, "data-depth": String(framed) },
    // A chip at either end of the arguments is inside the frame: a mark
    // that is not inclusive starts after a chip that starts where it does.
    inclusive: part === "body",
  });
  nodeMarks.set(key, mark);
  return mark;
};

/**
 * A call drawn as a node: its name and opening parenthesis as the head, its
 * arguments on a tint of the same colour, its closing parenthesis as the
 * tail. The colour says what kind of function it is, and a call inside
 * another sits in a lower frame.
 */
const functionNodes = EditorView.decorations.compute(
  [analysisField],
  (state) => {
    const { tree, overTokens } = state.field(analysisField);
    const marks: Range<Decoration>[] = [];
    const visit = (node: ExpressionNode, depth: number): void => {
      if (node.kind === "call") {
        // Every function on a list has the colour of lists, whatever it
        // computes: MAX of two numbers is arithmetic, MAX of a list is not.
        const group = overTokens.includes(node.calleeSpan.from)
          ? "tokens"
          : (functionNamed(node.callee)?.group ?? "unknown");
        const bodyTo = node.closed ? node.to - 1 : node.to;
        const [receiver, ...written] = node.args;
        marks.push(
          nodeMark("head", group, depth).range(
            node.method ? node.method.dot : node.calleeSpan.from,
            node.argsFrom,
          ),
        );
        if (bodyTo > node.argsFrom) {
          marks.push(
            nodeMark("body", group, depth).range(node.argsFrom, bodyTo),
          );
        }
        if (node.closed) {
          marks.push(nodeMark("tail", group, depth).range(bodyTo, node.to));
        }
        // A method stands beside the list it is called on, not around it.
        if (node.method && receiver) {
          visit(receiver, depth);
        }
        for (const arg of node.method ? written : node.args) {
          visit(arg, depth + 1);
        }
        return;
      }
      switch (node.kind) {
        case "unary":
          visit(node.operand, depth);
          break;
        case "binary":
          visit(node.left, depth);
          visit(node.right, depth);
          break;
        case "group":
          visit(node.inner, depth);
          break;
        case "access":
          visit(node.target, depth);
          break;
        case "lambda":
          visit(node.body, depth);
          break;
        case "let":
          visit(node.value, depth);
          visit(node.body, depth);
          break;
        case "number":
        case "boolean":
        case "reference":
        case "path":
        case "missing":
          break;
      }
    };
    if (tree) {
      visit(tree, 0);
    }
    // A node that starts where another does is the outer one if it ends later.
    marks.sort((left, right) => left.from - right.from || right.to - left.to);
    return Decoration.set(marks);
  },
);

class BindingValueWidget extends WidgetType {
  readonly text: string;

  constructor(text: string) {
    super();
    this.text = text;
  }

  override eq(other: BindingValueWidget): boolean {
    return other.text === this.text;
  }

  override toDOM(): HTMLElement {
    const value = document.createElement("span");
    value.className = "cm-expression-binding-value";
    value.textContent = this.text;
    return value;
  }
}

const plural = (count: number, one: string): string =>
  `${count} ${one}${count === 1 ? "" : "s"}`;

/** A value as the end of a `let` line shows it: a list by how many tokens it holds. */
const writeValue = (
  value: ExpressionValue,
  dialect: ExpressionDialect = "formula",
): string | null => {
  if (typeof value === "boolean") {
    return dialect === "fluent" ? String(value) : value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? String(Number(value.toPrecision(6))) : null;
  }
  if (value === null) {
    return null;
  }
  if ("token" in value) {
    return null;
  }
  return value.count === null ? null : plural(value.count, "token");
};

/**
 * The value of each `let` the expression opens with, at the end of its line.
 * A `let` that shares its line with what follows shows none: there is no
 * place for it that reads as its own.
 */
const bindingValues = EditorView.decorations.compute(
  [analysisField, contextField],
  (state) => {
    const { tree, references, diagnostics } = state.field(analysisField);
    if (
      !tree ||
      diagnostics.some((diagnostic) => diagnostic.severity === "error")
    ) {
      return Decoration.none;
    }
    const { model, dialect } = state.field(contextField);
    const values = valuesOfModel(model);
    return Decoration.set(
      evaluateBindings(tree, references, values).flatMap(
        ({ binding, value }): Range<Decoration>[] => {
          const lineEnd = state.doc.lineAt(binding.value.to).to;
          const text = writeValue(value, dialect);
          return text === null || lineEnd > binding.body.from
            ? []
            : [
                Decoration.widget({
                  widget: new BindingValueWidget(`= ${text}`),
                  side: 1,
                }).range(lineEnd),
              ];
        },
      ),
      true,
    );
  },
);

const errorMarks = EditorView.decorations.compute(
  [analysisField, typingField],
  (state) =>
    Decoration.set(
      markedErrors(state).map((diagnostic) =>
        errorMark.range(diagnostic.from, diagnostic.to),
      ),
      true,
    ),
);

/**
 * The call the caret is in the arguments of, innermost, with the parameter
 * the caret is on: a method's first parameter is the list before its dot.
 */
const callAround = (
  analysis: ExpressionAnalysis,
  position: number,
): { call: CallNode; argument: number; overTokens: boolean } | null => {
  let found: CallNode | null = null;
  if (analysis.tree) {
    walkExpression(analysis.tree, (node) => {
      if (
        node.kind === "call" &&
        position >= node.argsFrom &&
        position <= (node.closed ? node.to - 1 : node.to)
      ) {
        // A call inside another is visited after it: the last one found wins.
        found = node;
      }
    });
  }
  const call = found as CallNode | null;
  return call === null
    ? null
    : {
        call,
        argument:
          call.separators.filter((comma) => comma < position).length +
          (call.method ? 1 : 0),
        overTokens: analysis.overTokens.includes(call.calleeSpan.from),
      };
};

/** The height of the row under the field, with the gap above it. */
const rowClearance = 26;

/** A function as the hint writes it, with the parameter the caret is on marked. */
const hintDom = (
  entry: ExpressionFunction,
  argument: number,
  /** Whether the call is the form on a list of tokens. */
  overTokens: boolean,
  dialect: ExpressionDialect,
  /** Whether the hint is its signature alone, on one line. */
  compact: boolean,
): HTMLElement => {
  const dom = document.createElement("div");
  dom.className = compact
    ? "cm-expression-hint cm-expression-hint-compact"
    : "cm-expression-hint";
  const signature = document.createElement("div");
  signature.className = "cm-expression-hint-signature";
  const { required, optional, rest } = parametersOf(entry, overTokens);
  const asMethod = overTokens && dialect === "fluent";
  const names = [
    ...required.map((parameter) => parameter.name),
    ...(rest ? ["…"] : []),
    ...optional.map((parameter) => `[${parameter.name}]`),
  ];
  // Past the required ones every argument goes to the rest parameter.
  const active = rest ? Math.min(argument, names.length - 1) : argument;
  const name = writeFunctionName(entry.name, dialect);
  names.forEach((written, index) => {
    const parameter = document.createElement("span");
    parameter.textContent = written;
    if (index === active) {
      parameter.className = "cm-expression-hint-active";
    }
    if (index === 0) {
      // The list a method is called on stands before its name.
      signature.append(
        ...(asMethod ? [parameter, `.${name}(`] : [`${name}(`, parameter]),
      );
      return;
    }
    signature.append(index === 1 && asMethod ? "" : ", ", parameter);
  });
  signature.append(")");
  dom.append(signature);
  if (!compact) {
    const description = document.createElement("div");
    description.className = "cm-expression-hint-description";
    description.textContent =
      (overTokens ? entry.overTokensDescription : undefined) ??
      entry.description;
    dom.append(description);
  }
  return dom;
};

/**
 * The hint above a call while the caret is in its arguments, as a
 * spreadsheet shows one. It says what the function does on arriving in the
 * call, and is its signature alone while the text is typed or the completion
 * list is open: the line above the text is then the only room it takes.
 */
const argumentHint = showTooltip.compute(
  [
    analysisField,
    contextField,
    focusedField,
    typingField,
    listOpenField,
    "selection",
  ],
  (state): Tooltip | null => {
    const { main } = state.selection;
    if (!state.field(focusedField) || !main.empty) {
      return null;
    }
    const around = callAround(state.field(analysisField), main.head);
    const entry = around ? functionNamed(around.call.callee) : undefined;
    if (!around || !entry) {
      return null;
    }
    const { dialect } = state.field(contextField);
    const compact =
      state.field(typingField) !== null || state.field(listOpenField);
    return {
      pos: around.call.calleeSpan.from,
      above: true,
      arrow: false,
      create: (view) => ({
        dom: hintDom(
          entry,
          around.argument,
          around.overTokens,
          dialect,
          compact,
        ),
        // Above, the hint stands on the line of the call. Where there is no
        // room for that it goes under the field and the row below it, which
        // says what the text gives and stays readable.
        getCoords: (position) => {
          const { left, right, top } = view.coordsAtPos(position) ?? {
            left: 0,
            right: 0,
            top: 0,
          };
          return {
            left,
            right,
            top,
            bottom: view.dom.getBoundingClientRect().bottom + rowClearance,
          };
        },
      }),
    };
  },
);

const valueLabel = (
  value: number | null | undefined,
  unit: string,
): string | undefined =>
  typeof value === "number" && Number.isFinite(value)
    ? `${Number(value.toPrecision(6))}${unit}`
    : undefined;

/** A function, completed with its parentheses and the caret between them. */
const applyFunction =
  (name: string) =>
  (view: EditorView, _completion: Completion, from: number, to: number) => {
    const opens = view.state.sliceDoc(to, to + 1) === "(";
    view.dispatch({
      changes: { from, to, insert: opens ? name : `${name}()` },
      selection: { anchor: from + name.length + 1 },
      userEvent: "input.complete",
    });
  };

/**
 * A method of a list as the list of completions writes it: its parentheses,
 * the arguments after the first as values to change, and the caret where
 * what it computes per token goes.
 */
const methodTemplate = (
  entry: ExpressionFunction,
): { text: string; caret: number } => {
  const head = `${entry.name.toLowerCase()}(`;
  const tail = (entry.overTokens?.required ?? [])
    .slice(1)
    .map((parameter) => `, ${parameter.name === "share" ? "0.9" : "0"}`)
    .join("");
  return { text: `${head}${tail})`, caret: head.length };
};

const applyMethod =
  (entry: ExpressionFunction) =>
  (view: EditorView, _completion: Completion, from: number, to: number) => {
    const { text, caret } = methodTemplate(entry);
    const opens = view.state.sliceDoc(to, to + 1) === "(";
    const name = entry.name.toLowerCase();
    view.dispatch({
      changes: { from, to, insert: opens ? name : text },
      selection: { anchor: from + (opens ? name.length + 1 : caret) },
      userEvent: "input.complete",
    });
  };

/** Where a typed word starts a word of a label, the first such word. */
const matchIn = (label: string, typed: string): number | null => {
  for (const word of label.toLowerCase().matchAll(/[a-z0-9]+/gu)) {
    if (word[0].startsWith(typed)) {
      return word.index;
    }
  }
  return null;
};

/**
 * The options a typed word starts a word of, those it starts first. A list
 * matched letter by letter anywhere would put a place before the function
 * being typed: "red" is in "Served" too.
 */
const matching = (
  from: number,
  options: readonly Completion[],
  typed: string,
): CompletionResult => {
  const wanted = typed.toLowerCase();
  const shown = (option: Completion) => option.displayLabel ?? option.label;
  const kept = options.filter(
    (option) => wanted === "" || matchIn(shown(option), wanted) !== null,
  );
  const starts = (option: Completion) =>
    option.label.toLowerCase().startsWith(wanted);
  return {
    from,
    options: [
      ...kept.filter(starts),
      ...kept.filter((option) => !starts(option)),
    ],
    filter: false,
    getMatch: (option) => {
      const at = wanted === "" ? null : matchIn(shown(option), wanted);
      return at === null ? [] : [at, at + wanted.length];
    },
  };
};

const completeNames = (context: CompletionContext): CompletionResult | null => {
  const word = context.matchBefore(/[A-Za-z_]\w*/u);
  const typed = word?.text ?? "";
  const { model, target, dialect } = context.state.field(contextField);
  const analysis = context.state.field(analysisField);
  const from = word?.from ?? context.pos;
  const fluent = dialect === "fluent";
  const attributesOf = (
    place: string | null,
    /** What stands before the name where the attribute is written whole: `.` or `token.`. */
    prefix = "",
  ): Completion[] =>
    (
      model.places.find((candidate) => candidate.name === place)?.attributes ??
      []
    ).map((attribute) => ({
      label: attribute.name,
      ...(prefix === ""
        ? {}
        : {
            displayLabel: `${prefix}${attribute.name}`,
            apply: `${prefix}${attribute.name}`,
          }),
      type: "attribute",
      detail: attribute.type === "boolean" ? "condition" : "number",
      section: { name: `Attributes of ${place}`, rank: 0 },
    }));

  // After a dot only what the thing before it has can stand: the list opens
  // on the dot.
  const member = analysis.memberScopes.find(
    (scope) => context.pos >= scope.from && context.pos <= scope.to,
  );
  if (member) {
    return matching(
      from,
      member.of === "token"
        ? attributesOf(member.place)
        : [
            {
              label: "count",
              type: "property",
              detail: "number",
              info: "How many tokens the list holds.",
              section: { name: "Of the list", rank: 0 },
            },
            ...(fluent
              ? listFunctions.map((entry): Completion => ({
                  label: entry.name.toLowerCase(),
                  apply: applyMethod(entry),
                  type: "function tokens",
                  detail: signatureOf(entry, true, dialect).slice(
                    `tokens.${entry.name}`.length,
                  ),
                  info: entry.overTokensDescription ?? entry.description,
                  section: { name: "Methods", rank: 1 },
                }))
              : []),
          ],
      typed,
    );
  }
  // An argument that takes one of a few words lists those words.
  const around = callAround(analysis, context.pos);
  const entry = around ? functionNamed(around.call.callee) : undefined;
  const expected =
    around && entry
      ? parameterAt(entry, around.argument, around.overTokens)
      : undefined;
  if (expected?.type === "choice" && (word || context.explicit)) {
    return matching(
      from,
      (expected.choices ?? []).map((choice) => ({
        label: choice,
        type: "keyword",
        section: { name: expected.name, rank: 0 },
      })),
      typed,
    );
  }
  if (!word && !context.explicit) {
    return null;
  }
  const values = valuesOfModel(model);
  const locals: string[] = [];
  const { tree } = analysis;
  if (tree) {
    walkExpression(tree, (node) => {
      if (
        node.kind === "let" &&
        node.name !== "" &&
        context.pos >= node.body.from &&
        context.pos <= node.body.to
      ) {
        locals.push(node.name);
      }
    });
  }
  // The functions computing per token around the caret, innermost first.
  const rows = analysis.rowScopes
    .filter((scope) => context.pos >= scope.from && context.pos <= scope.to)
    .toReversed();
  const [row] = rows;
  const self = target.kind === "metric" ? target.self : undefined;
  const options: Completion[] = [
    // The attributes of the token at hand, written whole: `.wait`.
    ...(row
      ? attributesOf(
          row.place,
          // After the name of the token, where a function gives it one.
          row.token === null ? "." : `${row.token}.`,
        )
      : []),
    ...rows.flatMap((scope) =>
      scope.names.map((name): Completion => ({
        label: name,
        type: "parameter-name",
        section: { name: "Named here", rank: 0 },
      })),
    ),
    ...locals.map((name): Completion => ({
      label: name,
      type: "local",
      section: { name: "Named here", rank: 0 },
    })),
    {
      label: "let",
      apply: "let ",
      type: "keyword",
      detail: "name = value in …",
      info: "Gives a value a name, to use in the expression after in.",
      section: { name: "Functions", rank: 4 },
    },
    ...model.places.map((place): Completion => ({
      label: place.name,
      apply: writeName(place.name),
      type: "place",
      detail: writeValue(values.place(place.name) ?? null) ?? undefined,
      section: { name: "Places", rank: 1 },
    })),
    ...model.parameters.map((parameter): Completion => ({
      label: parameter.variableName,
      type: "parameter",
      detail: valueLabel(parameter.value, ""),
      section: { name: "Parameters", rank: 2 },
    })),
    ...model.metrics
      .filter((metric) => metric.name !== self && metric.expression !== null)
      .map((metric): Completion => ({
        label: metric.name,
        apply: writeName(metric.name),
        type: "metric",
        detail: valueLabel(values.metric(metric.name), ""),
        section: { name: "Metrics", rank: 3 },
      })),
    ...expressionFunctions
      .filter(
        (candidate) =>
          (target.kind === "constraint" || !candidate.temporal) &&
          // What works on a list only is a method of it in the fluent style.
          !(fluent && candidate.required.length === 0),
      )
      .map((candidate): Completion => {
        const name = writeFunctionName(candidate.name, dialect);
        const listOnly = candidate.required.length === 0;
        return {
          label: name,
          apply: applyFunction(name),
          type: `function ${candidate.group}`,
          detail: signatureOf(candidate, listOnly, dialect).slice(name.length),
          info: candidate.description,
          section: { name: "Functions", rank: 4 },
        };
      }),
  ];
  return matching(from, options, typed);
};

const surface = "var(--colors-neutral-s00, #ffffff)";
const textColor = "var(--colors-neutral-s120, #202020)";

/**
 * The colours of a chip, as the custom properties its parts read. `solid` is
 * the hue at full strength and `dark` its text tone. The fill and the line
 * are mixed with the surface, so a chip looks the same on a frame of any
 * colour, and the ink is drawn towards the colour of the text.
 */
const chipColors = (color: string, [solid, dark]: [string, string]) => ({
  "--chip-mark": `var(--colors-${color}-s100, ${solid})`,
  "--chip-fill": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 9%, ${surface})`,
  "--chip-line": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 32%, ${surface})`,
  "--chip-ink": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 70%, ${textColor})`,
});

/**
 * The colours of a function node, by the kind of function. The tint and the
 * line let through what is behind them: a node inside another of its kind is
 * a shade deeper.
 */
const nodeColors = (color: string, [solid, dark]: [string, string]) => ({
  "--node-tint": `color-mix(in oklab, var(--colors-${color}-s100, ${solid}) 8%, transparent)`,
  "--node-line": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 26%, transparent)`,
  "--node-ink": `color-mix(in oklab, var(--colors-${color}-s110, ${dark}) 60%, ${textColor})`,
});

/** The line under what is in error, on text and on a chip alike. */
const errorLine = {
  textDecoration: "underline wavy var(--colors-red-s90, #dc2626)",
  textDecorationThickness: "1.5px",
  textDecorationSkipInk: "none",
  textUnderlineOffset: "3px",
};

const floatingBox = {
  border: "1px solid var(--colors-neutral-a40)",
  borderRadius: "8px",
  backgroundColor: "var(--colors-neutral-s00)",
  boxShadow: "0 8px 24px rgba(0, 0, 0, 0.12)",
  fontFamily: "var(--fonts-body, inherit)",
  fontSize: "12px",
};

// CodeMirror mounts its styles ahead of the page's, so the field's own box
// is styled through `&.cm-editor`, which outweighs a reset of one class.
const theme = EditorView.theme({
  "&.cm-editor": {
    fontFamily: "var(--fonts-mono, 'JetBrains Mono Variable', monospace)",
    fontSize: "13px",
    borderRadius: "8px",
    border: "1px solid var(--colors-neutral-a40)",
    backgroundColor: "var(--colors-neutral-s00)",
    color: "var(--colors-neutral-s120)",
  },
  // The line the inputs of the design system take when focused.
  "&.cm-focused": {
    outline: "1px solid var(--colors-neutral-s80, #bbbbbb)",
    outlineOffset: "-1px",
  },
  ".cm-scroller": { lineHeight: "30px" },
  ".cm-content": { padding: "6px 8px", caretColor: "currentColor" },
  ".cm-line": { padding: "0" },
  ".cm-placeholder": { color: "var(--colors-neutral-s70)" },
  // A chip, and `.count` where it is the second half of one: the two read
  // the same colours.
  ".cm-expression-chip, .cm-expression-property-joined": {
    display: "inline-block",
    // Lower than the lowest frame of a function node, by a pixel on each
    // side, and raised to sit in the middle of it.
    position: "relative",
    top: "-0.5px",
    lineHeight: "18px",
    fontFamily: "var(--fonts-body, inherit)",
    fontSize: "12px",
    fontWeight: "500",
    whiteSpace: "nowrap",
    backgroundColor: "var(--chip-fill)",
    color: "var(--chip-ink)",
    ...chipColors("blue", ["#0588f0", "#0d74ce"]),
  },
  ".cm-expression-chip": {
    padding: "0 7px",
    margin: "0 1px",
    borderRadius: "999px",
    cursor: "default",
    boxShadow: "inset 0 0 0 1px var(--chip-line)",
  },
  // The chip ends square where `.count` follows, and its right edge is the
  // line that splits the pill.
  ".cm-expression-chip[data-joined]": {
    marginRight: "0",
    paddingRight: "6px",
    borderRadius: "999px 0 0 999px",
  },
  ".cm-expression-property.cm-expression-property-joined": {
    // The ink of the chip, a little lighter: the name is what is read first.
    color: "color-mix(in oklab, var(--chip-ink) 78%, transparent)",
    padding: "0 7px 0 5px",
    marginRight: "1px",
    borderRadius: "0 999px 999px 0",
    boxShadow:
      "inset 0 1px var(--chip-line), inset 0 -1px var(--chip-line), inset -1px 0 var(--chip-line)",
  },
  ".cm-expression-chip::before": {
    content: '""',
    display: "inline-block",
    width: "6px",
    height: "6px",
    marginRight: "5px",
    borderRadius: "50%",
    backgroundColor: "var(--chip-mark)",
    verticalAlign: "1px",
  },
  '.cm-expression-chip[data-target="parameter"]': chipColors("purple", [
    "#8347b9",
    "#8145b5",
  ]),
  '.cm-expression-chip[data-target="parameter"]::before': {
    borderRadius: "1px",
    transform: "rotate(45deg)",
  },
  '.cm-expression-chip[data-target="metric"]': chipColors("green", [
    "#2b9a66",
    "#218358",
  ]),
  '.cm-expression-chip[data-target="metric"]::before': {
    width: "7px",
    height: "2px",
    borderRadius: "1px",
    verticalAlign: "3px",
  },
  // A name the expression gives itself: neutral, with no mark.
  '.cm-expression-chip[data-target="local"], .cm-expression-property-joined[data-target="local"]':
    {
      "--chip-fill": "var(--colors-neutral-a30, rgba(0, 0, 0, 0.06))",
      "--chip-line": "var(--colors-neutral-a50, rgba(0, 0, 0, 0.12))",
      "--chip-ink": textColor,
    },
  '.cm-expression-chip[data-target="local"]::before': { display: "none" },
  // An attribute belongs to the tokens of a place: the place's colour, unfilled.
  '.cm-expression-chip[data-target="attribute"]': {
    "--chip-fill": "transparent",
  },
  '.cm-expression-chip[data-target="attribute"]::before': { display: "none" },
  // A chip in a stretch in error carries the line on, and the chip that is
  // the error itself also takes its colour.
  ".cm-expression-chip[data-error]": errorLine,
  '.cm-expression-chip[data-error="own"][data-target]': chipColors("red", [
    "#dc3e42",
    "#ce2c31",
  ]),
  // A function node: one frame around the name, the arguments and the
  // closing parenthesis, in a wash of the colour of its kind. A node inside
  // another is a lower frame, by its padding.
  ".cm-expression-node": {
    "--node-inset": "6px",
    // Set on every node: a node of no known kind inside another does not
    // take its colours.
    "--node-tint": "var(--colors-neutral-a30, rgba(0, 0, 0, 0.06))",
    "--node-line": "var(--colors-neutral-a40, rgba(0, 0, 0, 0.09))",
    "--node-ink": textColor,
    paddingBlock: "var(--node-inset)",
    backgroundColor: "var(--node-tint)",
    // The top and bottom edges of the frame, drawn by every part of it.
    boxShadow: "inset 0 1px var(--node-line), inset 0 -1px var(--node-line)",
  },
  '.cm-expression-node[data-depth="1"]': { "--node-inset": "4px" },
  '.cm-expression-node[data-depth="2"]': { "--node-inset": "2.5px" },
  '.cm-expression-node[data-group="math"]': nodeColors("orange", [
    "#ef5f00",
    "#cc4e00",
  ]),
  '.cm-expression-node[data-group="logic"]': nodeColors("pink", [
    "#cf3897",
    "#c2298a",
  ]),
  '.cm-expression-node[data-group="tokens"]': nodeColors("blue", [
    "#0588f0",
    "#0d74ce",
  ]),
  '.cm-expression-node[data-group="time"]': nodeColors("yellow", [
    "#ffdc00",
    "#9e6c00",
  ]),
  // The name and the closing parenthesis are written in the ink of the kind.
  ".cm-expression-node-head, .cm-expression-node-tail": {
    color: "var(--node-ink)",
    fontWeight: "500",
  },
  ".cm-expression-node-head": {
    paddingLeft: "6px",
    marginLeft: "1px",
    borderRadius: "7px 0 0 7px",
    boxShadow:
      "inset 0 1px var(--node-line), inset 0 -1px var(--node-line), inset 1px 0 var(--node-line)",
  },
  ".cm-expression-node-tail": {
    paddingRight: "6px",
    marginRight: "1px",
    borderRadius: "0 7px 7px 0",
    boxShadow:
      "inset 0 1px var(--node-line), inset 0 -1px var(--node-line), inset -1px 0 var(--node-line)",
  },
  ".cm-expression-keyword": { fontWeight: "500" },
  ".cm-expression-binding": { color: "var(--colors-neutral-s90, #52525b)" },
  ".cm-expression-binding-value": {
    marginLeft: "12px",
    padding: "1px 7px",
    borderRadius: "999px",
    backgroundColor: "var(--colors-neutral-a10, rgba(0, 0, 0, 0.04))",
    color: "var(--colors-neutral-s90, #52525b)",
    fontSize: "12px",
  },
  ".cm-expression-number": { color: "var(--colors-neutral-s120)" },
  // The names a function gives its token and its result so far.
  ".cm-expression-parameter": {
    fontStyle: "italic",
    color: "var(--colors-neutral-s100, #52525b)",
  },
  ".cm-expression-arrow": { color: "var(--colors-neutral-s80, #a1a1aa)" },
  // What a list has after its dot, and the dot an attribute is read by.
  ".cm-expression-property": {
    color: "var(--colors-neutral-s110, #646464)",
  },
  ".cm-expression-path-dot": {
    fontWeight: "600",
    color: "var(--colors-neutral-s110, #646464)",
  },
  ".cm-expression-error": errorLine,
  // The completion list. The selectors repeat CodeMirror's own, which a
  // shorter one would lose to.
  ".cm-tooltip.cm-tooltip-autocomplete": {
    ...floatingBox,
    borderRadius: "10px",
    padding: "4px",
    overflow: "hidden",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul": {
    minWidth: "264px",
    maxHeight: "280px",
    fontFamily: "var(--fonts-body, inherit)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section": {
    display: "block",
    padding: "8px 8px 4px",
    borderBottom: "none",
    fontSize: "10px",
    fontWeight: "600",
    lineHeight: "14px",
    letterSpacing: "0.08em",
    textTransform: "uppercase",
    color: "var(--colors-neutral-s90, #71717a)",
    opacity: "1",
  },
  // A rule between two sections, in place of one under every heading.
  ".cm-tooltip.cm-tooltip-autocomplete > ul > completion-section:not(:first-child)":
    {
      marginTop: "4px",
      paddingTop: "10px",
      borderTop: "1px solid var(--colors-neutral-a20, rgba(0, 0, 0, 0.08))",
    },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": {
    display: "flex",
    alignItems: "center",
    gap: "8px",
    padding: "5px 8px",
    borderRadius: "6px",
    fontSize: "13px",
    lineHeight: "18px",
    color: "var(--colors-neutral-s120, #18181b)",
  },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: "var(--colors-blue-a20, rgba(59, 130, 246, 0.14))",
    color: "var(--colors-neutral-s120, #18181b)",
  },
  ".cm-completionLabel": {
    flex: "1",
    minWidth: "0",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  ".cm-completionMatchedText": { textDecoration: "none", fontWeight: "700" },
  ".cm-completionDetail": {
    marginLeft: "16px",
    fontFamily: "var(--fonts-mono, monospace)",
    fontSize: "11px",
    fontStyle: "normal",
    color: "var(--colors-neutral-s90, #71717a)",
  },
  // The mark before a name is the one its chip carries, and a function's is
  // the colour of its node.
  ".cm-completionIcon": {
    display: "inline-flex",
    flex: "0 0 14px",
    alignItems: "center",
    justifyContent: "center",
    width: "14px",
    height: "14px",
    padding: "0",
    fontFamily: "var(--fonts-mono, monospace)",
    fontSize: "12px",
    fontWeight: "600",
    color: "var(--colors-neutral-s90, #71717a)",
    opacity: "1",
  },
  ".cm-completionIcon::after": { content: '""', display: "block" },
  ".cm-completionIcon-place::after": {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    backgroundColor: "var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-parameter::after": {
    width: "7px",
    height: "7px",
    borderRadius: "1px",
    transform: "rotate(45deg)",
    backgroundColor: "var(--colors-purple-s100, #6d28d9)",
  },
  ".cm-completionIcon-metric::after": {
    width: "9px",
    height: "2px",
    borderRadius: "1px",
    backgroundColor: "var(--colors-green-s100, #047857)",
  },
  ".cm-completionIcon-attribute::after": {
    width: "8px",
    height: "8px",
    borderRadius: "50%",
    boxShadow: "inset 0 0 0 1.5px var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-local::after": {
    width: "9px",
    height: "9px",
    borderRadius: "3px",
    boxShadow: "inset 0 0 0 1.5px var(--colors-neutral-s90, #71717a)",
  },
  ".cm-completionIcon-property::after": {
    content: '"#"',
    color: "var(--colors-blue-s100, #1d4ed8)",
  },
  ".cm-completionIcon-parameter-name::after": {
    content: '"x"',
    fontStyle: "italic",
  },
  ".cm-completionIcon-function::after": { content: '"ƒ"' },
  ".cm-completionIcon-math": { color: "var(--colors-orange-s100, #9a3412)" },
  ".cm-completionIcon-logic": { color: "var(--colors-pink-s100, #9d174d)" },
  ".cm-completionIcon-time": { color: "var(--colors-yellow-s100, #854d0e)" },
  ".cm-completionIcon-tokens": { color: "var(--colors-blue-s100, #1d4ed8)" },
  ".cm-completionIcon-keyword::after": { content: '"="' },
  // CodeMirror sets the width left beside the list on the element itself.
  ".cm-tooltip.cm-completionInfo": {
    ...floatingBox,
    maxWidth: "260px !important",
    margin: "0 6px",
    padding: "8px 12px",
    lineHeight: "1.45",
  },
  ".cm-tooltip.cm-expression-hint": {
    ...floatingBox,
    maxWidth: "340px",
    padding: "6px 10px",
    lineHeight: "1.4",
    whiteSpace: "normal",
  },
  ".cm-tooltip.cm-expression-hint-compact": {
    maxWidth: "none",
    padding: "3px 8px",
    whiteSpace: "nowrap",
    boxShadow: "0 2px 8px rgba(0, 0, 0, 0.08)",
  },
  // The completion list has the side of the text it opens on to itself.
  "&:has(.cm-tooltip-autocomplete.cm-tooltip-below) .cm-expression-hint.cm-tooltip-below":
    { visibility: "hidden" },
  "&:has(.cm-tooltip-autocomplete.cm-tooltip-above) .cm-expression-hint.cm-tooltip-above":
    { visibility: "hidden" },
  ".cm-expression-hint-signature": {
    fontFamily: "var(--fonts-mono, monospace)",
    color: "var(--colors-neutral-s90)",
  },
  ".cm-expression-hint-active": {
    fontWeight: "700",
    color: "var(--colors-neutral-s120)",
  },
  ".cm-expression-hint-description": {
    marginTop: "2px",
    color: "var(--colors-neutral-s90)",
  },
});

const placeholders: Record<
  ExpressionDialect,
  Record<ExpressionTarget["kind"], string>
> = {
  formula: {
    metric: "RATIO(Infected.count, Susceptible.count + Infected.count)",
    constraint: "ALWAYS(Infected.count < 500, 0, 100)",
  },
  fluent: {
    metric: "Queue.filter(.wait > 10).count",
    constraint: "always(Infected.count < 500, 0, 100)",
  },
};

/**
 * Sets the caret of the page again where it already is. A key that changes
 * the frames around the caret has them redrawn, and the selection the page
 * reports then moves with the redrawn nodes while the caret the browser
 * types at stays behind: the next key would land a node too early. Setting
 * the selection brings the two together.
 */
const settleCaret = (view: EditorView): void => {
  const selection = view.dom.ownerDocument.getSelection();
  const { anchorNode } = selection ?? {};
  if (
    selection?.isCollapsed &&
    anchorNode &&
    view.contentDOM.contains(anchorNode)
  ) {
    selection.collapse(anchorNode, selection.anchorOffset);
  }
};

/** The analysis of the text an editor holds now. */
export const readAnalysis = (state: EditorState): ExpressionAnalysis =>
  state.field(analysisField);

export const expressionExtensions = ({
  context,
  readOnly,
  label,
  onChange,
  onTypingChange,
  onFocusChange,
}: {
  context: EditorContext;
  readOnly: boolean;
  label: string;
  onChange: (text: string) => void;
  /** Told where the name being typed ends, and null once it is judged. */
  onTypingChange: (typingAt: number | null) => void;
  onFocusChange: (focused: boolean) => void;
}): Extension[] => [
  contextField.init(() => context),
  typingField,
  focusedField,
  listOpenField,
  analysisField,
  chipField,
  // Ahead of the nodes, so that its marks are the inner ones: `.count` as
  // half of a pill is a box of its own, and has to sit whole inside a frame.
  syntaxMarks,
  functionNodes,
  errorMarks,
  bindingValues,
  argumentHint,
  EditorView.lineWrapping,
  history(),
  closeBrackets(),
  autocompletion({ override: [completeNames] }),
  keymap.of([
    ...closeBracketsKeymap,
    ...completionKeymap,
    ...historyKeymap,
    ...defaultKeymap,
  ]),
  placeholder(placeholders[context.dialect][context.target.kind]),
  EditorState.readOnly.of(readOnly),
  EditorView.editable.of(!readOnly),
  EditorView.contentAttributes.of({
    "aria-label": label,
    "aria-multiline": "true",
  }),
  EditorView.updateListener.of((update) => {
    if (update.docChanged) {
      onChange(update.state.doc.toString());
      if (update.view.hasFocus && !update.view.composing) {
        settleCaret(update.view);
      }
    }
    const typingAt = update.state.field(typingField);
    if (typingAt !== update.startState.field(typingField)) {
      onTypingChange(typingAt);
    }
    const focused = update.state.field(focusedField);
    if (focused !== update.startState.field(focusedField)) {
      onFocusChange(focused);
    }
  }),
  EditorView.domEventHandlers({
    focus: (_event, view) => {
      view.dispatch({ effects: setFocused.of(true) });
    },
    // Leaving the field ends the typing: every name it holds is judged, and
    // a text that parses is left formatted, as a spreadsheet leaves a formula.
    blur: (_event, view) => {
      closeCompletion(view);
      const text = view.state.doc.toString();
      const { formatted } = view.state.field(analysisField);
      view.dispatch({
        effects: [settleTyping.of(null), setFocused.of(false)],
        ...(formatted !== null && formatted !== text && !readOnly
          ? {
              changes: { from: 0, to: text.length, insert: formatted },
              userEvent: "format",
            }
          : {}),
      });
    },
  }),
  theme,
];
