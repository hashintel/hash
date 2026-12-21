/**
 * What the expression editor draws over its text: names as chips, calls as
 * function nodes, the marks of keywords, numbers and `.count`, and the line
 * under what is in error.
 */
import { StateField, type EditorState, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";

import {
  functionNamed,
  walkExpression,
  type ExpressionDiagnostic,
  type ExpressionNode,
  type ReferenceTarget,
} from "@hashintel/petrinaut-core";

import { analysisField, contextField, setContext, typingField } from "./state";
import { endsWhereTyped } from "./typing";

type ChipTarget = "place" | "parameter" | "metric" | "attribute";

/**
 * How an error touches a chip: `own` where the error is the name itself,
 * `within` where the name is part of a longer stretch in error.
 */
type ChipError = "own" | "within" | null;

/** What a name is drawn as a chip for. */
const chipTargetOf = (target: ReferenceTarget): ChipTarget | null =>
  target === "unknown" ? null : target;

const chipTitles: Record<ChipTarget, string> = {
  place: "Place: the list of its tokens",
  parameter: "Parameter",
  metric: "Metric",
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
  const text = state.doc.toString();
  return state
    .field(analysisField)
    .diagnostics.filter(
      (diagnostic) =>
        diagnostic.severity === "error" &&
        diagnostic.to > diagnostic.from &&
        !endsWhereTyped(text, diagnostic.to, typingAt),
    );
};

/**
 * Whether the name from `start` to `to` is left as text: it is the one being
 * typed, or the caret stands in it. A chip is one step of the caret, so one
 * drawn around the caret would leave Backspace taking the letters before the
 * caret and no more.
 */
const leftAsText = (state: EditorState) => {
  const typingAt = state.field(typingField);
  const text = state.doc.toString();
  const { empty, head } = state.selection.main;
  return (start: number, to: number): boolean =>
    endsWhereTyped(text, to, typingAt) || (empty && start < head && head < to);
};

/**
 * Where `.count` is written straight after a name that is drawn as a chip:
 * the position the name ends at, with what the chip stands for. There the
 * chip and `.count` are drawn as the two halves of one pill.
 */
const countJoints = (state: EditorState): Map<number, ChipTarget> => {
  const asText = leftAsText(state);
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
      (candidate) =>
        candidate.to === dot && !asText(candidate.from, candidate.to),
    );
    const target = reference ? chipTargetOf(reference.target) : null;
    if (target) {
      joints.set(dot, target);
    }
  }
  return joints;
};

/**
 * A chip over every name the model has and every attribute a token has, but
 * the one being typed and the one the caret stands in.
 */
const chipsOf = (state: EditorState): DecorationSet => {
  const asText = leftAsText(state);
  const { references, memberScopes } = state.field(analysisField);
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
    const start = dotted ? from - 1 : from;
    if (asText(start, to)) {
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
      Decoration.replace({ widget: new ChipWidget(chip) }).range(start, to),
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
  return Decoration.set(chips, true);
};

/** The chips, as a field of their own: they are also the ranges the caret skips. */
export const chipField = StateField.define<DecorationSet>({
  create: chipsOf,
  update: (chips, transaction) =>
    transaction.docChanged ||
    transaction.selection !== undefined ||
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

/** A mark that gives a stretch of text a class. */
const markOf = (className: string) => Decoration.mark({ class: className });

const keywordMark = markOf("cm-expression-keyword");
const numberMark = markOf("cm-expression-number");
const textMark = markOf("cm-expression-text");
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

/** The words of a condition, numbers, texts, `.count` and the dot of a path, each in its own style. */
export const syntaxMarks = EditorView.decorations.compute(
  [analysisField, typingField, "selection"],
  (state) => {
    const { tokens, tree, memberScopes } = state.field(analysisField);
    const joints = countJoints(state);
    const marks: Range<Decoration>[] = [];
    for (const token of tokens) {
      if (token.kind === "number") {
        marks.push(numberMark.range(token.from, token.to));
      } else if (token.kind === "text") {
        marks.push(textMark.range(token.from, token.to));
      } else if (token.kind === "keyword") {
        marks.push(keywordMark.range(token.from, token.to));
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
          marks.push(
            nodeMark("head", group, depth).range(
              node.calleeSpan.from,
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
          for (const arg of node.args) {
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

/** Underlines each error {@link markedErrors} gives, where it is on text and not on a chip. */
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
