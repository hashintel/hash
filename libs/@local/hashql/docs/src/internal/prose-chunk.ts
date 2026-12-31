import { DocNodeKind } from "@microsoft/tsdoc";
import { Array, Option, Result } from "effect";

import type * as Tree from "../Tree/index.js";
import type * as TSDoc from "@microsoft/tsdoc";

type Node = {
  readonly [K in DocNodeKind]: InstanceType<(typeof TSDoc)[`Doc${K}`]> & {
    readonly kind: K;
  };
}[DocNodeKind];

interface Line {
  readonly nodes: readonly Node[];
  readonly break?: TSDoc.DocSoftBreak | undefined;
}

interface PreparedLine {
  readonly type: "line";
  readonly prefix: Option.Option<Tree.Prose.Text>;
  readonly nodes: readonly Node[];
  readonly break?: TSDoc.DocSoftBreak | undefined;
}

interface Marker {
  /** The number an ordered item starts at, none for a bullet. */
  readonly start: Option.Option<number>;
  /** Spaces before the marker. */
  readonly indent: number;
  /** The column the item's text starts at, past the marker and its spaces. */
  readonly content: number;
  readonly first: TSDoc.DocPlainText;
  readonly remainder: string;
  readonly rest: readonly Node[];
}

/** A list item's lines, then the lists nested in it. */
interface Item {
  readonly content: number;
  readonly body: (PreparedLine | ListChunk)[];
}

interface ListChunk {
  readonly type: "list";
  readonly start: Option.Option<number>;
  readonly items: Item[];
}

type Chunk =
  | { readonly type: "paragraph"; readonly lines: PreparedLine[] }
  | ListChunk;

const marker = /^(?<indent> *)(?:[-*]|(?<number>\d{1,9})\.)[ \t]+/u;

/** CommonMark reads a marker indented four columns or more past where it may start as text. */
const maximumIndent = 3;

const nonEmptyText = (
  value: string,
  origin: TSDoc.DocPlainText,
): Option.Option<Tree.Prose.Text> => {
  if (value === "") {
    return Option.none();
  }

  return Option.some({ type: "text", value, origin });
};

/** Splits a paragraph's TSDoc nodes on soft breaks outside `<code>` elements, keeping each break node so lines that stay together preserve their origins. */
const splitLines = (nodes: readonly Node[]): Line[] => {
  const lines: Line[] = [];
  let current: Node[] = [];
  let inCode = false;

  for (const node of nodes) {
    if (!inCode && node.kind === DocNodeKind.SoftBreak) {
      lines.push({ nodes: current, break: node });
      current = [];
    } else {
      if (node.kind === DocNodeKind.HtmlStartTag && node.name === "code") {
        inCode = true;
      } else if (node.kind === DocNodeKind.HtmlEndTag && node.name === "code") {
        inCode = false;
      }
      current.push(node);
    }
  }

  if (current.length > 0) {
    lines.push({ nodes: current });
  }

  while (lines.length > 0 && lines.at(-1)?.nodes.length === 0) {
    lines.pop();
  }

  return lines;
};

/** Recognizes a list item marker on `line`. */
const markerOf = (line: Line): Option.Option<Marker> => {
  const [first, ...rest] = line.nodes;
  if (first === undefined || first.kind !== DocNodeKind.PlainText) {
    return Option.none();
  }

  const matched = marker.exec(first.text);
  if (matched === null) {
    return Option.none();
  }

  const remainder = first.text.slice(matched[0].length);
  if (remainder.trim() === "" && rest.length === 0) {
    return Option.none();
  }

  return Option.some({
    start: Option.map(
      Option.fromUndefinedOr(matched.groups?.["number"]),
      Number,
    ),
    indent: matched.groups?.["indent"]?.length ?? 0,
    content: matched[0].length,
    first,
    remainder,
    rest,
  });
};

const preparePlain = (line: Line): PreparedLine => ({
  type: "line",
  prefix: Option.none(),
  nodes: line.nodes,
  break: line.break,
});

const prepareMarked = (marked: Marker, line: Line): PreparedLine => ({
  type: "line",
  prefix: nonEmptyText(marked.remainder, marked.first),
  nodes: marked.rest,
  break: line.break,
});

const prepareContinuation = (line: Line): PreparedLine => {
  const [first, ...rest] = line.nodes;
  if (first === undefined || first.kind !== DocNodeKind.PlainText) {
    return preparePlain(line);
  }

  const value = first.text.replace(/^[ \t]+/u, "");

  return {
    type: "line",
    prefix: nonEmptyText(value, first),
    nodes: rest,
    break: line.break,
  };
};

/** The last item of `list` and of every list nested at the end of it, outermost first. */
const openItems = (list: ListChunk): Item[] => {
  const items: Item[] = [];
  let current: ListChunk | undefined = list;
  while (current !== undefined) {
    const item: Item | undefined = current.items.at(-1);
    if (item === undefined) {
      break;
    }

    items.push(item);
    const last = item.body.at(-1);
    current = last?.type === "list" ? last : undefined;
  }

  return items;
};

const sameKind = (list: ListChunk, marked: Marker): boolean =>
  Option.isSome(list.start) === Option.isSome(marked.start);

/** A list that interrupts text starts at `1`, so a wrapped line that opens with a number stays text. */
const startsList = (marked: Marker, interrupting: boolean): boolean =>
  !interrupting || Option.getOrElse(marked.start, () => 1) === 1;

const itemOf = (marked: Marker, line: Line): Item => ({
  content: marked.content,
  body: [prepareMarked(marked, line)],
});

const listOf = (marked: Marker, line: Line): ListChunk => ({
  type: "list",
  start: marked.start,
  items: [itemOf(marked, line)],
});

/**
 * Places a marked line as a list item, or reports that the line is text.
 *
 * A marker at or past the text column of an open item nests a list in that item, as in CommonMark, and a marker left of every open item continues or starts a list at the top.
 */
const place = (chunks: Chunk[], marked: Marker, line: Line): boolean => {
  const previous = chunks.at(-1);
  if (previous?.type === "list") {
    const parent = openItems(previous).findLast(
      (open) => open.content <= marked.indent,
    );
    if (parent !== undefined) {
      if (marked.indent - parent.content > maximumIndent) {
        return false;
      }

      const last = parent.body.at(-1);
      if (last?.type === "list" && sameKind(last, marked)) {
        last.items.push(itemOf(marked, line));
        return true;
      }

      if (!startsList(marked, true)) {
        return false;
      }

      parent.body.push(listOf(marked, line));
      return true;
    }

    if (marked.indent > maximumIndent) {
      return false;
    }

    if (sameKind(previous, marked)) {
      previous.items.push(itemOf(marked, line));
    } else {
      chunks.push(listOf(marked, line));
    }

    return true;
  }

  if (
    marked.indent > maximumIndent ||
    !startsList(marked, previous?.type === "paragraph")
  ) {
    return false;
  }

  chunks.push(listOf(marked, line));
  return true;
};

const chunkLines = (lines: readonly Line[]): Chunk[] => {
  const chunks: Chunk[] = [];

  for (const line of lines) {
    const placed = Option.match(markerOf(line), {
      onNone: () => false,
      onSome: (marked) => place(chunks, marked, line),
    });
    if (placed) {
      continue;
    }

    const previous = chunks.at(-1);
    if (previous?.type === "list") {
      openItems(previous).at(-1)?.body.push(prepareContinuation(line));
    } else if (previous?.type === "paragraph") {
      previous.lines.push(preparePlain(line));
    } else {
      chunks.push({ type: "paragraph", lines: [preparePlain(line)] });
    }
  }

  return chunks;
};

export interface ParagraphInput<E> {
  readonly origin: TSDoc.DocParagraph;
  readonly nodes: readonly Node[];
  readonly phrasing: (
    nodes: readonly TSDoc.DocNode[],
  ) => Result.Result<readonly Tree.Prose.Phrasing[], E>;
  readonly trim: (
    content: readonly Tree.Prose.Phrasing[],
  ) => Tree.Prose.Phrasing[];
}

/** Splits a TSDoc paragraph into paragraphs and lists, since TSDoc parses Markdown list markers as plain text inside paragraphs. */
export const chunk = <E>({
  origin,
  nodes,
  phrasing,
  trim,
}: ParagraphInput<E>): Result.Result<Tree.Prose.Block[], E> => {
  const renderLines = (
    lines: readonly PreparedLine[],
  ): Result.Result<Tree.Prose.Phrasing[], E> =>
    Result.gen(function* () {
      const output: Tree.Prose.Phrasing[] = [];
      for (const [index, line] of lines.entries()) {
        if (index > 0) {
          const previous = lines[index - 1];
          if (previous?.break !== undefined) {
            output.push({ type: "text", value: "\n", origin: previous.break });
          }
        }

        if (Option.isSome(line.prefix)) {
          output.push(line.prefix.value);
        }

        output.push(...(yield* phrasing(line.nodes)));
      }

      return trim(output);
    });

  const renderList = (
    list: ListChunk,
  ): Result.Result<Option.Option<Tree.Prose.List>, E> =>
    Result.gen(function* () {
      const items: Tree.Prose.ListItem[] = [];
      for (const item of list.items) {
        const children: (Tree.Prose.Phrasing | Tree.Prose.List)[] = [];
        let lines: PreparedLine[] = [];
        for (const part of item.body) {
          if (part.type === "line") {
            lines.push(part);
          } else {
            children.push(...(yield* renderLines(lines)));
            lines = [];
            const nested = yield* renderList(part);
            if (Option.isSome(nested)) {
              children.push(nested.value);
            }
          }
        }

        children.push(...(yield* renderLines(lines)));

        if (children.length > 0) {
          items.push({ type: "listItem", children, origin });
        }
      }

      if (items.length === 0) {
        return Option.none();
      }

      return Option.some({
        type: "list",
        start: list.start,
        children: items,
        origin,
      });
    });

  return Result.gen(function* () {
    const output: Tree.Prose.Block[] = [];
    for (const chunk of chunkLines(splitLines(nodes))) {
      if (chunk.type === "paragraph") {
        const children = yield* renderLines(chunk.lines);
        if (children.length > 0) {
          output.push({ type: "paragraph", children, origin });
        }
      } else {
        const list = yield* renderList(chunk);
        if (Option.isSome(list)) {
          output.push(list.value);
        }
      }
    }

    return output;
  });
};

/** Joins adjacent lists of the same kind, so blank lines between list items produce one list. The joined list starts where the first one does. */
export const merge = (
  nodes: readonly Tree.Prose.Block[],
): Tree.Prose.Block[] => {
  const output: Tree.Prose.Block[] = [];
  for (const node of nodes) {
    const previous = output.at(-1);
    if (
      node.type === "list" &&
      previous?.type === "list" &&
      Option.isSome(previous.start) === Option.isSome(node.start)
    ) {
      output[output.length - 1] = {
        ...previous,
        children: Array.appendAll(previous.children, node.children),
      };
    } else {
      output.push(node);
    }
  }

  return output;
};
