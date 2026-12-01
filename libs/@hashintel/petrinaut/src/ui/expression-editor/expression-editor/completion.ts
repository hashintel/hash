/**
 * The completion source of the expression editor, and the hint above the
 * call the caret is in.
 */
import { showTooltip, type EditorView, type Tooltip } from "@codemirror/view";

import {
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
  type ExpressionDialect,
  type ExpressionFunction,
} from "@hashintel/petrinaut-core";

import { writeValue } from "./decorations";
import {
  analysisField,
  contextField,
  focusedField,
  listOpenField,
  typingField,
} from "./state";

import type {
  Completion,
  CompletionContext,
  CompletionResult,
} from "@codemirror/autocomplete";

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
  // Assigned in the callback, which narrowing does not follow.
  const call = found as CallNode | null;
  if (call === null) {
    return null;
  }
  return {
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
export const argumentHint = showTooltip.compute(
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

/**
 * A call, completed with its parentheses and the caret after the opening
 * one. `rest` is what is written after the first argument. Where a
 * parenthesis already follows, only the name is written.
 */
const applyCall =
  (name: string, rest = "") =>
  (view: EditorView, _completion: Completion, from: number, to: number) => {
    const opens = view.state.sliceDoc(to, to + 1) === "(";
    view.dispatch({
      changes: { from, to, insert: opens ? name : `${name}(${rest})` },
      selection: { anchor: from + name.length + 1 },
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

export const completeNames = (
  context: CompletionContext,
): CompletionResult | null => {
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
    const methods = listFunctions.map((entry): Completion => {
      const name = entry.name.toLowerCase();
      // The arguments after the first are values to change, and the caret
      // goes where what the method computes per token is written.
      const rest = (entry.overTokens?.required ?? [])
        .slice(1)
        .map((parameter) => `, ${parameter.name === "share" ? "0.9" : "0"}`)
        .join("");
      return {
        label: name,
        apply: applyCall(name, rest),
        type: "function tokens",
        detail: signatureOf(entry, true, dialect).slice(
          `tokens.${entry.name}`.length,
        ),
        info: entry.overTokensDescription ?? entry.description,
        section: { name: "Methods", rank: 1 },
      };
    });
    return matching(from, fluent ? [count, ...methods] : [count], typed);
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
  if (analysis.tree) {
    walkExpression(analysis.tree, (node) => {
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
    // The attributes of the token at hand, written whole: `.wait`, or
    // `token.wait` where a function names its token.
    ...(row
      ? attributesOf(row.place, row.token === null ? "." : `${row.token}.`)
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
      detail: writeValue(parameter.value ?? null) ?? undefined,
      section: { name: "Parameters", rank: 2 },
    })),
    ...model.metrics
      .filter((metric) => metric.name !== self && metric.expression !== null)
      .map((metric): Completion => ({
        label: metric.name,
        apply: writeName(metric.name),
        type: "metric",
        detail: writeValue(values.metric(metric.name) ?? null) ?? undefined,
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
          apply: applyCall(name),
          type: `function ${candidate.group}`,
          detail: signatureOf(candidate, listOnly, dialect).slice(name.length),
          info: candidate.description,
          section: { name: "Functions", rank: 4 },
        };
      }),
  ];
  return matching(from, options, typed);
};
