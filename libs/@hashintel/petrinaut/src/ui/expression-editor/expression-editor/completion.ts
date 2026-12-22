/**
 * The completion source of the expression editor, and the hint above the
 * call the caret is in.
 */
import {
  insertBracket,
  type Completion,
  type CompletionContext,
  type CompletionResult,
} from "@codemirror/autocomplete";
import { showTooltip, type EditorView, type Tooltip } from "@codemirror/view";

import {
  expressionFunctions,
  functionNamed,
  parametersOf,
  signatureOf,
  valuesOfModel,
  walkExpression,
  windowBounds,
  writeName,
  type CallNode,
  type ExpressionAnalysis,
  type ExpressionFunction,
} from "@hashintel/petrinaut-core";

import {
  analysisField,
  contextField,
  focusedField,
  listOpenField,
  typingField,
} from "./state";
import { writeValue } from "./values";

/** Whether a position is between an opening parenthesis or bracket and the one that closes it. */
const isInside = (
  position: number,
  { from, to, closed }: { from: number; to: number; closed: boolean },
): boolean => position >= from && position <= (closed ? to - 1 : to);

/** What of a call the caret is on: a bound of its window, or one of its arguments. */
type HintPart = { of: "window" | "arguments"; index: number };

/**
 * The call the caret is in the window or the arguments of, innermost, with
 * the bound or the parameter the caret is on.
 */
const callAround = (
  analysis: ExpressionAnalysis,
  position: number,
): { call: CallNode; part: HintPart; overTokens: boolean } | null => {
  const inWindow = ({ window }: CallNode): boolean =>
    window !== undefined &&
    isInside(position, { ...window, from: window.from + 1 });
  const around: CallNode[] = [];
  if (analysis.tree) {
    walkExpression(analysis.tree, (node) => {
      if (
        node.kind === "call" &&
        (inWindow(node) || isInside(position, { ...node, from: node.argsFrom }))
      ) {
        around.push(node);
      }
    });
  }
  // A call inside another is visited after it: the last is the innermost.
  const call = around.at(-1);
  if (call === undefined) {
    return null;
  }
  const commasBefore = (separators: readonly number[]): number =>
    separators.filter((comma) => comma < position).length;
  return {
    call,
    part: inWindow(call)
      ? { of: "window", index: commasBefore(call.window?.separators ?? []) }
      : { of: "arguments", index: commasBefore(call.separators) },
    overTokens: analysis.overTokens.includes(call.calleeSpan.from),
  };
};

/** The height of the row under the field, with the gap above it. */
const rowClearance = 26;

/**
 * A function as the hint writes it, with what the caret is on marked: a
 * bound of the window or a parameter. A `?` follows a parameter that can be
 * left out.
 */
const hintDom = (
  entry: ExpressionFunction,
  part: HintPart,
  /** Whether the call is the form on a list of tokens. */
  overTokens: boolean,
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
  const names = [
    ...required.map((parameter) => parameter.name),
    ...(rest ? ["…"] : []),
    ...optional.map((parameter) => `${parameter.name}?`),
  ];
  /** A list of names between two delimiters, the one the caret is on marked. */
  const appendList = (
    [open, close]: [string, string],
    written: readonly string[],
    active: number | null,
  ): void => {
    signature.append(open);
    written.forEach((name, index) => {
      const named = document.createElement("span");
      named.textContent = name;
      if (index === active) {
        named.className = "cm-expression-hint-active";
      }
      signature.append(index === 0 ? "" : ", ", named);
    });
    signature.append(close);
  };
  signature.append(entry.name);
  if (entry.temporal) {
    appendList(
      ["[", "]"],
      windowBounds,
      part.of === "window" ? part.index : null,
    );
  }
  appendList(
    ["(", ")"],
    names,
    part.of !== "arguments"
      ? null
      : // Past the required ones every argument goes to the rest parameter.
        rest
        ? Math.min(part.index, names.length - 1)
        : part.index,
  );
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
export const argumentHint = showTooltip.compute(
  [analysisField, focusedField, typingField, listOpenField, "selection"],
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
    const compact =
      state.field(typingField) !== null || state.field(listOpenField);
    return {
      pos: around.call.calleeSpan.from,
      above: true,
      arrow: false,
      create: (view) => ({
        dom: hintDom(entry, around.part, around.overTokens, compact),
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

/**
 * A call, completed with its name and its parenthesis, or with the bracket
 * of its window where `pair` is those, and the caret after it. The bracket
 * opens as a typed one does: it is closed where a space, a closing bracket
 * or the end of the text follows, and the editor knows the closing one as
 * its own, so typing it steps over. Where a parenthesis or a bracket already
 * follows, only the name is written.
 */
const applyCall =
  (name: string, pair: "()" | "[]" = "()") =>
  (view: EditorView, _completion: Completion, from: number, to: number) => {
    const opens = ["(", "["].includes(view.state.sliceDoc(to, to + 1));
    const named = view.state.update({
      changes: { from, to, insert: name },
      selection: { anchor: from + name.length + (opens ? 1 : 0) },
    });
    const opening = pair.charAt(0);
    const bracket = opens
      ? null
      : (insertBracket(named.state, opening) ??
        named.state.update(named.state.replaceSelection(opening)));
    // One change, so that one undo takes the name and its bracket.
    view.dispatch({
      changes: bracket ? named.changes.compose(bracket.changes) : named.changes,
      selection: (bracket ?? named).selection,
      effects: bracket?.effects ?? [],
      userEvent: "input.complete",
    });
  };

/**
 * Where a typed word starts a word of a label, the first such word. A typed
 * word that runs on past the word, as `infection_r` does, matches where the
 * label from that word on starts with it.
 */
const matchIn = (label: string, typed: string): number | null => {
  const lower = label.toLowerCase();
  for (const word of lower.matchAll(/[a-z0-9]+/gu)) {
    if (word[0].startsWith(typed) || lower.startsWith(typed, word.index)) {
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
  const matchOf = (option: Completion) =>
    wanted === "" ? null : matchIn(option.displayLabel ?? option.label, wanted);
  const kept = options.filter(
    (option) => wanted === "" || matchOf(option) !== null,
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
      const at = matchOf(option);
      return at === null ? [] : [at, at + wanted.length];
    },
  };
};

/**
 * The completion source of the field. After a dot it lists what the thing
 * before it has, and between quotes nothing. Anywhere else it lists the
 * names of the model and the functions, and inside a function on a list the
 * attributes of its tokens.
 */
export const completeNames = (
  context: CompletionContext,
): CompletionResult | null => {
  const analysis = context.state.field(analysisField);
  // A name between double quotes and a text between single ones are typed
  // by hand: an option would be written inside the quotes, with its own.
  // One that lacks its closing quote runs to the end of the text.
  const betweenQuotes = analysis.tokens.some(
    (token) =>
      context.pos > token.from &&
      (token.kind === "quotedName" || token.kind === "text"
        ? context.pos < token.to
        : token.kind === "unknown" && /^["']/u.test(token.text)),
  );
  if (betweenQuotes) {
    return null;
  }
  const word = context.matchBefore(/[A-Za-z_]\w*/u);
  const typed = word?.text ?? "";
  const { model, target } = context.state.field(contextField);
  const from = word?.from ?? context.pos;
  const attributesOf = (
    place: string | null,
    /** What stands before the name where the attribute is written whole: `.`. */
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
      detail: attribute.type === "boolean" ? "condition" : attribute.type,
      section: { name: `Attributes of ${place}`, rank: 0 },
    }));

  // After a dot only what the thing before it has can stand: the list opens
  // on the dot.
  const member = analysis.memberScopes.find(
    (scope) => context.pos >= scope.from && context.pos <= scope.to,
  );
  if (member?.of === "token") {
    return matching(from, attributesOf(member.place), typed);
  }
  if (member) {
    const count: Completion = {
      label: "count",
      type: "property",
      detail: "number",
      info: "How many tokens the list holds.",
      section: { name: "Of the list", rank: 0 },
    };
    return matching(from, [count], typed);
  }
  if (!word && !context.explicit) {
    return null;
  }
  const values = valuesOfModel(model);
  // The innermost function computing per token around the caret.
  const row = analysis.rowScopes.findLast(
    (scope) => context.pos >= scope.from && context.pos <= scope.to,
  );
  const self = target.kind === "metric" ? target.self : undefined;
  const options: Completion[] = [
    // The attributes of the token at hand, written whole: `.wait`.
    ...(row ? attributesOf(row.place, ".") : []),
    ...model.places.map((place): Completion => ({
      label: place.name,
      apply: writeName(place.name),
      type: "place",
      detail: writeValue(values.place(place.name) ?? null) ?? undefined,
      section: { name: "Places", rank: 1 },
    })),
    ...model.parameters.map((parameter): Completion => ({
      label: parameter.name,
      apply: writeName(parameter.name),
      type: "parameter",
      detail: writeValue(parameter.value ?? null) ?? undefined,
      section: { name: "Parameters", rank: 2 },
    })),
    // Every metric but the one being written: one written in TypeScript is
    // read by its name too, and has no value here.
    ...model.metrics
      .filter((metric) => metric.name !== self)
      .map((metric): Completion => ({
        label: metric.name,
        apply: writeName(metric.name),
        type: "metric",
        detail: writeValue(values.metric(metric.name) ?? null) ?? undefined,
        section: { name: "Metrics", rank: 3 },
      })),
    ...expressionFunctions
      .filter(
        (candidate) => target.kind === "constraint" || !candidate.temporal,
      )
      .flatMap((candidate): Completion[] => {
        const { name } = candidate;
        const listOnly = candidate.required.length === 0;
        const option = (pair: "()" | "[]"): Completion => ({
          label: name,
          apply: applyCall(name, pair),
          type: `function ${candidate.group}`,
          detail: signatureOf(candidate, listOnly, pair === "[]").slice(
            name.length,
          ),
          info: candidate.description,
          section: { name: "Functions", rank: 4 },
        });
        // A function that reads a run is offered twice: over the rest of the
        // run, and over a window, which is written before the condition.
        return candidate.temporal
          ? [option("()"), option("[]")]
          : [option("()")];
      }),
  ];
  return matching(from, options, typed);
};
