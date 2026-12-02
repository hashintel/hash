import { use } from "react";

import { css } from "@hashintel/ds-helpers/css";
import { functionNamed, type ExpressionNode } from "@hashintel/petrinaut-core";

import { SlotTreeContext, type SlotTree } from "./tree-context";

import type { Hole } from "./operations";

/** What every node shares: it can be selected, and shows that it is. */
const nodeStyle = css({
  display: "inline-flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: "[5px]",
  rowGap: "[4px]",
  minWidth: "[0]",
  borderRadius: "[6px]",
  cursor: "default",
  outlineOffset: "[2px]",
  '&[data-selected="true"]': {
    outline: "[2px solid var(--colors-blue-s80, #5eb1ef)]",
    backgroundColor:
      "[color-mix(in oklab, var(--colors-blue-s100, #0588f0) 10%, transparent)]",
  },
  '&[data-error="true"]': {
    textDecoration: "[underline wavy var(--colors-red-s90, #dc2626)]",
    textUnderlineOffset: "[3px]",
  },
});

const chipStyle = css({
  "--hue": "var(--colors-blue-s100, #0588f0)",
  "--ink": "var(--colors-blue-s110, #0d74ce)",
  display: "inline-flex",
  alignItems: "center",
  gap: "[5px]",
  height: "[20px]",
  paddingX: "[7px]",
  borderRadius: "full",
  fontWeight: "medium",
  whiteSpace: "nowrap",
  backgroundColor: "[color-mix(in oklab, var(--hue) 9%, white)]",
  boxShadow: "[inset 0 0 0 1px color-mix(in oklab, var(--hue) 32%, white)]",
  color: "[color-mix(in oklab, var(--ink) 70%, #202020)]",
  cursor: "default",
  outlineOffset: "[2px]",
  _before: {
    content: '""',
    width: "[6px]",
    height: "[6px]",
    borderRadius: "full",
    backgroundColor: "[var(--hue)]",
  },
  '&[data-selected="true"]': {
    outline: "[2px solid var(--colors-blue-s80, #5eb1ef)]",
  },
  '&[data-error="true"]': {
    textDecoration: "[underline wavy var(--colors-red-s90, #dc2626)]",
    textUnderlineOffset: "[3px]",
  },
  '&[data-target="parameter"]': {
    "--hue": "var(--colors-purple-s100, #8347b9)",
    "--ink": "var(--colors-purple-s110, #8145b5)",
  },
  '&[data-target="parameter"]::before': {
    borderRadius: "[1px]",
    transform: "rotate(45deg)",
  },
  '&[data-target="metric"]': {
    "--hue": "var(--colors-green-s100, #2b9a66)",
    "--ink": "var(--colors-green-s110, #218358)",
  },
  '&[data-target="metric"]::before': { width: "[7px]", height: "[2px]" },
  '&[data-target="local"]': {
    "--hue": "var(--colors-neutral-s90, #71717a)",
    "--ink": "var(--colors-neutral-s120, #202020)",
  },
  '&[data-target="local"]::before': { display: "none" },
  // An attribute of a token: unfilled, with the dot it is read by.
  '&[data-target="attribute"]': { backgroundColor: "[transparent]" },
  '&[data-target="attribute"]::before': {
    width: "[3px]",
    height: "[3px]",
    backgroundColor: "[currentColor]",
  },
  // A name nothing has, and the result so far of a REDUCE: plain text.
  '&[data-target="unknown"], &[data-target="accumulator"]': {
    paddingX: "[0]",
    backgroundColor: "[transparent]",
    boxShadow: "[none]",
    color: "neutral.s120",
    fontWeight: "normal",
  },
  '&[data-target="unknown"]::before, &[data-target="accumulator"]::before': {
    display: "none",
  },
});

/** `.count` beside the list it counts. */
const propertyStyle = css({ color: "neutral.s100" });

const boxStyle = css({
  "--hue": "var(--colors-neutral-s90, #71717a)",
  "--ink": "var(--colors-neutral-s120, #202020)",
  display: "inline-flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: "[5px]",
  rowGap: "[4px]",
  minWidth: "[0]",
  paddingX: "[7px]",
  paddingY: "[3px]",
  borderRadius: "[7px]",
  backgroundColor: "[color-mix(in oklab, var(--hue) 8%, transparent)]",
  boxShadow:
    "[inset 0 0 0 1px color-mix(in oklab, var(--ink) 26%, transparent)]",
  '&[data-group="math"]': {
    "--hue": "var(--colors-orange-s100, #ef5f00)",
    "--ink": "var(--colors-orange-s110, #cc4e00)",
  },
  '&[data-group="logic"]': {
    "--hue": "var(--colors-pink-s100, #cf3897)",
    "--ink": "var(--colors-pink-s110, #c2298a)",
  },
  '&[data-group="tokens"]': {
    "--hue": "var(--colors-blue-s100, #0588f0)",
    "--ink": "var(--colors-blue-s110, #0d74ce)",
  },
  '&[data-group="time"]': {
    "--hue": "var(--colors-yellow-s100, #ffdc00)",
    "--ink": "var(--colors-yellow-s110, #9e6c00)",
  },
});

const nameStyle = css({
  fontWeight: "medium",
  color: "[color-mix(in oklab, var(--ink) 60%, #202020)]",
});

/** An argument with the comma after it: the two stay on one line. */
const argumentStyle = css({
  display: "inline-flex",
  alignItems: "center",
  minWidth: "[0]",
});

const wordStyle = css({ fontWeight: "medium" });

const mutedStyle = css({ color: "neutral.s90" });

/** The rest of a `let` starts a line of its own. */
const lineBreakStyle = css({ flexBasis: "full", height: "[0]" });

const slotStyle = css({
  display: "inline-flex",
  alignItems: "center",
  height: "[20px]",
  paddingX: "[6px]",
  borderRadius: "[5px]",
  borderWidth: "[1px]",
  borderStyle: "dashed",
  borderColor: "neutral.a60",
  fontSize: "xs",
  color: "neutral.s80",
  whiteSpace: "nowrap",
  cursor: "text",
  _hover: { borderColor: "blue.s80", color: "blue.s100" },
  '&[data-selected="true"]': {
    borderStyle: "solid",
    borderColor: "blue.s80",
    color: "blue.s100",
  },
});

/** What a node carries so that a click selects it and two open it. */
const handlesOf = (tree: SlotTree, node: ExpressionNode) => ({
  "data-selected": tree.selected === node,
  "data-error": tree.errors.some(
    (error) => error.from === node.from && error.to === node.to,
  ),
  onClick: (event: React.MouseEvent) => {
    event.stopPropagation();
    tree.onSelect(node);
  },
  onDoubleClick: (event: React.MouseEvent) => {
    event.stopPropagation();
    tree.onEdit(node);
  },
});

/** The place of a parameter a call has no argument for: a slot, or the field that writes it. */
const AbsentSlot: React.FC<{ hole: Hole; writing: boolean }> = ({
  hole,
  writing,
}) => {
  const tree = use(SlotTreeContext);
  if (!tree) {
    return null;
  }
  return writing ? (
    tree.editor
  ) : (
    // The field is one stop of the keyboard: Enter on a call fills its slots.
    <button
      type="button"
      tabIndex={-1}
      className={slotStyle}
      onClick={(event) => {
        event.stopPropagation();
        tree.onFill(hole);
      }}
    >
      {hole.name}
    </button>
  );
};

/** One node of the tree, drawn with the nodes it is made of. */
export const NodeView: React.FC<{ node: ExpressionNode }> = ({ node }) => {
  const tree = use(SlotTreeContext);
  if (!tree) {
    return null;
  }
  // The node being written is the field that writes it.
  if (
    tree.editing &&
    tree.editing.from === node.from &&
    tree.editing.to === node.to
  ) {
    return tree.editor;
  }
  const { text, analysis } = tree;
  const handles = handlesOf(tree, node);
  switch (node.kind) {
    case "number":
    case "boolean":
      return (
        <span className={nodeStyle} {...handles}>
          {text.slice(node.from, node.to)}
        </span>
      );
    case "reference":
      return (
        <span
          className={chipStyle}
          data-target={
            analysis.references.find(
              (reference) => reference.from === node.from,
            )?.target ?? "unknown"
          }
          {...handles}
        >
          {node.name}
        </span>
      );
    case "path":
      return (
        <span className={chipStyle} data-target="attribute" {...handles}>
          {node.attribute}
        </span>
      );
    case "access":
      return (
        <span className={nodeStyle} {...handles} style={{ columnGap: 2 }}>
          <NodeView node={node.target} />
          <span className={propertyStyle}>.{node.attribute}</span>
        </span>
      );
    case "unary":
      return (
        <span className={nodeStyle} {...handles}>
          <span className={wordStyle}>
            {text.slice(node.from, node.operand.from).trim()}
          </span>
          <NodeView node={node.operand} />
        </span>
      );
    case "binary":
      return (
        <span className={nodeStyle} {...handles}>
          <NodeView node={node.left} />
          <span className={mutedStyle}>
            {text.slice(node.left.to, node.right.from).trim()}
          </span>
          <NodeView node={node.right} />
        </span>
      );
    case "group":
      return (
        <span className={nodeStyle} {...handles}>
          <span className={mutedStyle}>(</span>
          <NodeView node={node.inner} />
          <span className={mutedStyle}>)</span>
        </span>
      );
    case "let":
      return (
        <span className={nodeStyle} {...handles}>
          <span className={mutedStyle}>let</span>
          <span className={chipStyle} data-target="local">
            {node.name}
          </span>
          <span className={mutedStyle}>=</span>
          <NodeView node={node.value} />
          <span className={mutedStyle}>in</span>
          <span className={lineBreakStyle} />
          <NodeView node={node.body} />
        </span>
      );
    case "call": {
      const [receiver, ...rest] = node.args;
      const written = node.method ? rest : node.args;
      const absent = tree.holes.find((hole) => hole.absentIn === node);
      const name = text.slice(node.calleeSpan.from, node.calleeSpan.to);
      const box = (
        <span
          className={boxStyle}
          data-group={
            analysis.overTokens.includes(node.calleeSpan.from)
              ? "tokens"
              : (functionNamed(node.callee)?.group ?? "unknown")
          }
        >
          <span className={nameStyle}>
            {node.method ? `.${name}(` : `${name}(`}
          </span>
          {written.map((argument, index) => (
            <span
              key={`${argument.from}:${argument.to}`}
              className={argumentStyle}
            >
              <NodeView node={argument} />
              {index < written.length - 1 || absent ? (
                <span className={mutedStyle}>,</span>
              ) : null}
            </span>
          ))}
          {absent ? (
            <AbsentSlot
              hole={absent}
              // A call with no argument yet has no node where its first goes.
              writing={
                tree.editing?.from === absent.at &&
                tree.editing.to === absent.at
              }
            />
          ) : null}
          <span className={nameStyle}>)</span>
        </span>
      );
      return (
        <span className={nodeStyle} {...handles} style={{ columnGap: 1 }}>
          {node.method && receiver ? <NodeView node={receiver} /> : null}
          {box}
        </span>
      );
    }
    case "missing":
      return (
        <button
          type="button"
          tabIndex={-1}
          className={slotStyle}
          data-selected={tree.selected === node}
          onClick={(event) => {
            event.stopPropagation();
            tree.onEdit(node);
          }}
        >
          {tree.holes.find((hole) => !hole.absentIn && hole.at === node.from)
            ?.name ?? "value"}
        </button>
      );
  }
};
