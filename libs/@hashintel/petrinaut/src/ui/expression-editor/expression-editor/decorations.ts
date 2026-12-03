/**
 * What the expression editor draws over its text: names as chips, calls as
 * function nodes, the marks of keywords, numbers and `.count`, the value of
 * each `let`, and the line under what is in error.
 */
import { StateField, type EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";

import {
  evaluateBindings,
  functionNamed,
  valuesOfModel,
  walkExpression,
  type ExpressionDiagnostic,
  type ExpressionDialect,
  type ExpressionNode,
  type ExpressionValue,
  type ReferenceTarget,
} from "@hashintel/petrinaut-core";

import { analysisField, contextField, setContext, typingField } from "./state";

type ChipTarget = "place" | "parameter" | "metric" | "local" | "attribute";

/**
 * How an error touches a chip: `own` where the error is the name itself,
 * `within` where the name is part of a longer stretch in error.
 */
type ChipError = "own" | "within" | null;

/** What a name is drawn as a chip for. The result so far of a REDUCE is not. */
const chipTargetOf = (target: ReferenceTarget): ChipTarget | null =>
  target === "unknown" || target === "accumulator" ? null : target;

const chipTitles: Record<ChipTarget, string> = {
  place: "Place: the list of its tokens",
  parameter: "Parameter",
  metric: "Metric",
  local: "A value named in this expression",
  attribute: "An attribute of the token",
};

type Chip = {
  name: string;
  target: ChipTarget;
  error: ChipError;
  /** Whether `.count` is written straight after: the two are one pill. */
  joined: boolean;
  /** Whether the chip also stands for the dot written straight before the name. */
  dotted: boolean;
};

class ChipWidget extends WidgetType {
  readonly chip: Chip;

  constructor(chip: Chip) {
    super();
    this.chip = chip;
  }

  override eq(other: ChipWidget): boolean {
    const { name, target, error, joined, dotted } = this.chip;
    return (
      other.chip.name === name &&
      other.chip.target === target &&
      other.chip.error === error &&
      other.chip.joined === joined &&
      other.chip.dotted === dotted
    );
  }

  override toDOM(): HTMLElement {
    const { name, target, error, joined, dotted } = this.chip;
    const dom = document.createElement("span");
    dom.className = "cm-expression-chip";
    dom.dataset.target = target;
    if (error) {
      dom.dataset.error = error;
    }
    if (joined) {
      dom.dataset.joined = "true";
    }
    if (dotted) {
      dom.dataset.dotted = "true";
    }
    dom.textContent = name;
    dom.title = chipTitles[target];
    return dom;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

/**
 * The errors drawn in the text: those that cover some of it, other than the
 * one that ends at the name being written.
 */
export const markedErrors = (state: EditorState): ExpressionDiagnostic[] => {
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
    const target = reference ? chipTargetOf(reference.target) : null;
    if (target) {
      joints.set(dot, target);
    }
  }
  return joints;
};

const chipsOf = (state: EditorState): DecorationSet => {
  const typingAt = state.field(typingField);
  const { references, tree, memberScopes } = state.field(analysisField);
  const { model } = state.field(contextField);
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
  const chips: Range<Decoration>[] = [];
  /** `from` and `to` are where the name is. A dotted chip also covers the dot before it. */
  const addChip = (
    name: string,
    target: ChipTarget,
    from: number,
    to: number,
    dotted = false,
  ) => {
    if (to === typingAt) {
      return;
    }
    const chip = {
      name,
      target,
      error: errorOn(from, to),
      joined: joints.has(to),
      dotted,
    };
    chips.push(
      Decoration.replace({ widget: new ChipWidget(chip) }).range(
        dotted ? from - 1 : from,
        to,
      ),
    );
  };
  for (const reference of references) {
    const target = chipTargetOf(reference.target);
    if (target) {
      addChip(reference.name, target, reference.from, reference.to);
    }
  }
  // An attribute a token has is a chip wherever it is read, and the dot it
  // is read by is drawn in the chip where the two are written together.
  for (const scope of memberScopes) {
    const name = state.sliceDoc(scope.from, scope.to);
    if (
      scope.of === "token" &&
      model.places
        .find((place) => place.name === scope.place)
        ?.attributes?.some((attribute) => attribute.name === name)
    ) {
      addChip(
        name,
        "attribute",
        scope.from,
        scope.to,
        state.sliceDoc(scope.from - 1, scope.from) === ".",
      );
    }
  }
  // The name a `let` gives is drawn as the chip its uses are drawn as.
  if (tree) {
    walkExpression(tree, (node) => {
      if (node.kind === "let" && node.name !== "") {
        addChip(node.name, "local", node.nameSpan.from, node.nameSpan.to);
      }
    });
  }
  return Decoration.set(chips, true);
};

/** The chips, as a field of their own: they are also the ranges the caret skips. */
export const chipField = StateField.define<DecorationSet>({
  create: chipsOf,
  update: (chips, transaction) =>
    transaction.docChanged ||
    transaction.effects.some((effect) => effect.is(setContext)) ||
    transaction.startState.field(typingField) !==
      transaction.state.field(typingField)
      ? chipsOf(transaction.state)
      : chips,
  provide: (field) => [
    EditorView.decorations.from(field),
    EditorView.atomicRanges.of((view) => view.state.field(field)),
  ],
});

const markOf = (className: string) => Decoration.mark({ class: className });

const keywordMark = markOf("cm-expression-keyword");
const bindingWordMark = markOf("cm-expression-binding");
const numberMark = markOf("cm-expression-number");
const arrowMark = markOf("cm-expression-arrow");
const parameterMark = markOf("cm-expression-parameter");
const propertyMark = markOf("cm-expression-property");
const pathDotMark = markOf("cm-expression-path-dot");
const errorMark = markOf("cm-expression-error");

/**
 * `.count` as the second half of the pill of the chip before it, in two
 * marks side by side: its dot, drawn as the dot of an attribute is, and its
 * name.
 */
const joinedPropertyMark = (
  target: ChipTarget,
  part: "dot" | "name",
): Decoration =>
  Decoration.mark({
    class: "cm-expression-property cm-expression-property-joined",
    attributes: { "data-target": target, "data-part": part },
  });

/**
 * The words of a condition, the words of a `let`, numbers, the names a
 * function gives its token and its result so far, `.count` and the dot of a
 * path, each in its own style.
 */
export const syntaxMarks = EditorView.decorations.compute(
  [analysisField, typingField],
  (state) => {
    const { tokens, tree, references, memberScopes } =
      state.field(analysisField);
    const joints = countJoints(state);
    const marks: Range<Decoration>[] = [];
    for (const token of tokens) {
      if (token.kind === "number") {
        marks.push(numberMark.range(token.from, token.to));
      } else if (token.kind === "operator" && token.text === "=>") {
        marks.push(arrowMark.range(token.from, token.to));
      } else if (token.kind === "keyword") {
        const word = token.text.toLowerCase();
        const mark =
          word === "let" || word === "in" ? bindingWordMark : keywordMark;
        marks.push(mark.range(token.from, token.to));
      }
    }
    for (const reference of references) {
      if (reference.target === "accumulator") {
        marks.push(parameterMark.range(reference.from, reference.to));
      }
    }
    for (const scope of memberScopes) {
      if (
        scope.of === "tokens" &&
        state.sliceDoc(scope.from, scope.to) === "count"
      ) {
        const dot = scope.from - 1;
        const joinedTo = joints.get(dot);
        if (joinedTo) {
          marks.push(
            joinedPropertyMark(joinedTo, "dot").range(dot, scope.from),
            joinedPropertyMark(joinedTo, "name").range(scope.from, scope.to),
          );
        } else {
          // With its dot, where the two are written together.
          const dotted = state.sliceDoc(dot, scope.from) === ".";
          marks.push(propertyMark.range(dotted ? dot : scope.from, scope.to));
        }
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

/**
 * How many calls deep a node still gets a frame of its own height. The
 * lowest frame is still taller than a chip: a chip that reached the edge of
 * its frame would hide the line of it.
 */
const deepestFrame = 2;

/** The mark of one part of a function node. */
const nodeMark = (
  part: "head" | "body" | "tail",
  group: string,
  depth: number,
): Decoration =>
  Decoration.mark({
    class: `cm-expression-node cm-expression-node-${part}`,
    attributes: {
      "data-group": group,
      "data-depth": String(Math.min(depth, deepestFrame)),
    },
    // A chip at either end of the arguments is inside the frame: a mark
    // that is not inclusive starts after a chip that starts where it does.
    inclusive: part === "body",
  });

/**
 * A call drawn as a node: its name and opening parenthesis as the head, its
 * arguments on a tint of the same colour, its closing parenthesis as the
 * tail. The colour says what kind of function it is, and a call inside
 * another sits in a lower frame.
 */
export const functionNodes = EditorView.decorations.compute(
  [analysisField],
  (state) => {
    const { tree, overTokens } = state.field(analysisField);
    const marks: Range<Decoration>[] = [];
    const visit = (node: ExpressionNode, depth: number): void => {
      switch (node.kind) {
        case "call": {
          // Every function on a list has the colour of lists, whatever it
          // computes: MAX of two numbers is arithmetic, MAX of a list is not.
          const group = overTokens.includes(node.calleeSpan.from)
            ? "tokens"
            : (functionNamed(node.callee)?.group ?? "unknown");
          const bodyTo = node.closed ? node.to - 1 : node.to;
          const headFrom = node.method ? node.method.dot : node.calleeSpan.from;
          marks.push(
            nodeMark("head", group, depth).range(headFrom, node.argsFrom),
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
          const [receiver, ...written] = node.args;
          if (node.method && receiver) {
            visit(receiver, depth);
          }
          for (const arg of node.method ? written : node.args) {
            visit(arg, depth + 1);
          }
          break;
        }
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

export const errorMarks = EditorView.decorations.compute(
  [analysisField, typingField],
  (state) =>
    Decoration.set(
      markedErrors(state).map((diagnostic) =>
        errorMark.range(diagnostic.from, diagnostic.to),
      ),
      true,
    ),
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
    const dom = document.createElement("span");
    dom.className = "cm-expression-binding-value";
    dom.textContent = this.text;
    return dom;
  }
}

/** A number as the editor writes it: six significant digits at most. */
export const formatNumber = (value: number): string =>
  String(Number(value.toPrecision(6)));

/** A value as the editor writes it beside a name: a list by how many tokens it holds. */
export const writeValue = (
  value: ExpressionValue,
  dialect: ExpressionDialect = "formula",
): string | null => {
  if (typeof value === "boolean") {
    if (dialect === "fluent") {
      return String(value);
    }
    return value ? "TRUE" : "FALSE";
  }
  if (typeof value === "number") {
    return Number.isFinite(value) ? formatNumber(value) : null;
  }
  if (value === null || value.count === null) {
    return null;
  }
  return `${value.count} token${value.count === 1 ? "" : "s"}`;
};

/**
 * The value of each `let` the expression opens with, at the end of its line.
 * A `let` that shares its line with what follows shows none: there is no
 * place for it that reads as its own.
 */
export const bindingValues = EditorView.decorations.compute(
  [analysisField, contextField],
  (state) => {
    const analysis = state.field(analysisField);
    const { tree, diagnostics } = analysis;
    if (
      !tree ||
      diagnostics.some((diagnostic) => diagnostic.severity === "error")
    ) {
      return Decoration.none;
    }
    const { model, dialect } = state.field(contextField);
    const widgets: Range<Decoration>[] = [];
    for (const { binding, value } of evaluateBindings(
      tree,
      analysis,
      valuesOfModel(model),
    )) {
      const lineEnd = state.doc.lineAt(binding.value.to).to;
      const text = writeValue(value, dialect);
      if (text !== null && lineEnd <= binding.body.from) {
        widgets.push(
          Decoration.widget({
            widget: new BindingValueWidget(`= ${text}`),
            side: 1,
          }).range(lineEnd),
        );
      }
    }
    return Decoration.set(widgets, true);
  },
);
