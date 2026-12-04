/**
 * The edits of the slot editor, on the text: each takes the text and a node
 * of its tree and answers the text after the edit, with where to go next.
 * The text stays the value, so an edit of the tree is an edit of the text
 * that reads back as the tree wanted.
 */
import {
  functionNamed,
  parametersOf,
  walkExpression,
  type CallNode,
  type ExpressionAnalysis,
  type ExpressionNode,
} from "@hashintel/petrinaut-core";

export type Span = { from: number; to: number };

export type TreeEdit = {
  text: string;
  /** What the edit leaves to select or to fill: empty where a value is now missing. */
  focus: Span;
};

/** The nodes a node is made of, in the order of the text. */
export const partsOf = (node: ExpressionNode): ExpressionNode[] => {
  switch (node.kind) {
    case "unary":
      return [node.operand];
    case "binary":
      return [node.left, node.right];
    case "call":
      return node.args;
    case "access":
      return [node.target];
    case "let":
      return [node.value, node.body];
    case "group":
      return [node.inner];
    case "number":
    case "boolean":
    case "reference":
    case "path":
    case "missing":
      return [];
  }
};

/** The node each node of a tree is part of. */
export const parentsOf = (
  tree: ExpressionNode,
): Map<ExpressionNode, ExpressionNode> => {
  const parents = new Map<ExpressionNode, ExpressionNode>();
  const visit = (node: ExpressionNode, children: ExpressionNode[]) => {
    for (const child of children) {
      parents.set(child, node);
    }
  };
  walkExpression(tree, (node) => visit(node, partsOf(node)));
  return parents;
};

/**
 * The node a span stands for: the outermost one with exactly that span, or
 * the smallest one that holds it.
 */
export const nodeAt = (
  tree: ExpressionNode,
  { from, to }: Span,
): ExpressionNode | null => {
  const nodes: ExpressionNode[] = [];
  walkExpression(tree, (node) => nodes.push(node));
  return (
    nodes.find((node) => node.from === from && node.to === to) ??
    // A node comes after the nodes around it: the last one is the smallest.
    nodes.findLast((node) => node.from <= from && node.to >= to) ??
    null
  );
};

const cut = (text: string, from: number, to: number): string =>
  text.slice(0, from) + text.slice(to);

/**
 * Removes a node. The last argument of a call goes with its comma, and any
 * other argument leaves its place empty, so the ones after it keep theirs.
 * An operand takes its operator with it, and what is left stands in place
 * of the operation.
 */
export const removeNode = (
  text: string,
  tree: ExpressionNode,
  node: ExpressionNode,
): TreeEdit => {
  const parent = parentsOf(tree).get(node);
  if (!parent) {
    return { text: "", focus: { from: 0, to: 0 } };
  }
  switch (parent.kind) {
    case "call": {
      const index = parent.args.indexOf(node);
      const written = parent.method ? index - 1 : index;
      if (written < 0) {
        // A method has nothing to be called on without its list.
        return removeNode(text, tree, parent);
      }
      const previous = parent.args[index - 1];
      const comma = parent.separators[written - 1];
      if (
        index === parent.args.length - 1 &&
        written > 0 &&
        previous &&
        comma !== undefined
      ) {
        return {
          text: cut(text, comma, node.to),
          focus: { from: previous.from, to: previous.to },
        };
      }
      return {
        text: cut(text, node.from, node.to),
        focus: { from: node.from, to: node.from },
      };
    }
    case "binary": {
      const kept = node === parent.left ? parent.right : parent.left;
      const written = text.slice(kept.from, kept.to);
      return {
        text: text.slice(0, parent.from) + written + text.slice(parent.to),
        focus: { from: parent.from, to: parent.from + written.length },
      };
    }
    case "unary":
    case "group":
    case "access":
      return removeNode(text, tree, parent);
    case "let":
      return {
        text: cut(text, node.from, node.to),
        focus: { from: node.from, to: node.from },
      };
    case "number":
    case "boolean":
    case "reference":
    case "path":
    case "missing":
      return { text, focus: { from: node.from, to: node.to } };
  }
};

/** Opens an empty argument after an argument of a call. */
export const addArgumentAfter = (
  text: string,
  node: ExpressionNode,
): TreeEdit => ({
  text: `${text.slice(0, node.to)}, ${text.slice(node.to)}`,
  focus: { from: node.to + 2, to: node.to + 2 },
});

/**
 * Writes an operator after a node, with the place of its right operand
 * empty. A node an operator would take apart goes in parentheses first.
 */
export const addOperator = (
  text: string,
  node: ExpressionNode,
  operator: string,
): TreeEdit => {
  const written = text.slice(node.from, node.to);
  const grouped = ["binary", "unary", "let"].includes(node.kind)
    ? `(${written})`
    : written;
  const before = `${text.slice(0, node.from)}${grouped} ${operator} `;
  return {
    text: before + text.slice(node.to),
    focus: { from: before.length, to: before.length },
  };
};

/** A place a value is still to be written. */
export type Hole = {
  /** Where its text goes. */
  at: number;
  /** What the value is for: the name of a parameter, or `value`. */
  name: string;
  /**
   * For a parameter the call has no argument for yet, even an empty one:
   * the call, which gets a comma first where it already has arguments.
   */
  absentIn?: CallNode;
};

/** Whether a call is read as the form of its function on a list of tokens. */
const onList = (analysis: ExpressionAnalysis, call: CallNode): boolean => {
  const entry = functionNamed(call.callee);
  return (
    analysis.overTokens.includes(call.calleeSpan.from) ||
    (entry?.required.length === 0 && entry.overTokens !== undefined)
  );
};

/** The names of the parameters of a call, the required ones, in order. */
export const requiredOf = (
  analysis: ExpressionAnalysis,
  call: CallNode,
): string[] => {
  const entry = functionNamed(call.callee);
  return entry
    ? parametersOf(entry, onList(analysis, call)).required.map(
        (parameter) => parameter.name,
      )
    : [];
};

/** What an argument of a call is for, by its place among them. */
export const parameterNameAt = (
  analysis: ExpressionAnalysis,
  call: CallNode,
  index: number,
): string => {
  const entry = functionNamed(call.callee);
  if (!entry) {
    return "value";
  }
  const { required, optional, rest } = parametersOf(
    entry,
    onList(analysis, call),
  );
  return (
    (required[index] ?? rest ?? optional[index - required.length])?.name ??
    "value"
  );
};

/** Every place a value is still to be written, in the order of the text. */
export const holesOf = (analysis: ExpressionAnalysis): Hole[] => {
  const { tree } = analysis;
  if (!tree) {
    return [];
  }
  const parents = parentsOf(tree);
  const holes: Hole[] = [];
  walkExpression(tree, (node) => {
    if (node.kind === "missing") {
      const parent = parents.get(node);
      holes.push({
        at: node.from,
        name:
          parent?.kind === "call"
            ? parameterNameAt(analysis, parent, parent.args.indexOf(node))
            : "value",
      });
    } else if (node.kind === "call") {
      const [absent] = requiredOf(analysis, node).slice(node.args.length);
      if (absent !== undefined) {
        holes.push({
          at: node.closed ? node.to - 1 : node.to,
          name: absent,
          absentIn: node,
        });
      }
    }
  });
  return holes.toSorted((left, right) => left.at - right.at);
};

/** Makes the place of a hole in the text: a comma first, for a parameter a call has no argument for. */
export const openHole = (text: string, hole: Hole): TreeEdit => {
  const call = hole.absentIn;
  if (!call || call.args.length <= (call.method ? 1 : 0)) {
    return { text, focus: { from: hole.at, to: hole.at } };
  }
  return {
    text: `${text.slice(0, hole.at)}, ${text.slice(hole.at)}`,
    focus: { from: hole.at + 2, to: hole.at + 2 },
  };
};

/**
 * Where in the tree a stretch being written is drawn: at the node that has
 * its span, and for an empty stretch at the place to fill it leads to
 * through spaces. Null where the tree has neither.
 */
export const writtenAt = (
  analysis: ExpressionAnalysis,
  text: string,
  { from, to }: Span,
): Span | null => {
  const { tree } = analysis;
  if (!tree) {
    return null;
  }
  const nodes: ExpressionNode[] = [];
  walkExpression(tree, (node) => nodes.push(node));
  if (nodes.some((node) => node.from === from && node.to === to)) {
    return { from, to };
  }
  const hole =
    from === to
      ? holesOf(analysis).find(
          ({ at }) => at >= from && text.slice(from, at).trim() === "",
        )
      : undefined;
  return hole ? { from: hole.at, to: hole.at } : null;
};
