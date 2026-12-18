import {
  Array,
  Function,
  Iterable,
  Number,
  Option,
  String,
  pipe,
} from "effect";

import type * as AST from "../AST/index.js";
import type * as Trait from "../Trait.js";
import type * as Node from "./Node.js";
import type {
  DocCodeSpan,
  DocEscapedText,
  DocFencedCode,
  DocHtmlStartTag,
  DocLinkTag,
  DocParagraph,
  DocPlainText,
  DocSoftBreak,
} from "@microsoft/tsdoc";
import type { Equivalence } from "effect";

/** A trait the reference explains itself, whose explanation no comment holds. */
export type Explained = Extract<Trait.Trait, { readonly _tag: "Explained" }>;

/** Text as a comment writes it. A link's label is text whose origin is the link. */
export interface Text extends Node.Node<
  "text",
  DocPlainText | DocEscapedText | DocSoftBreak | DocLinkTag | Explained
> {
  readonly value: string;
}

/** Code in prose: a code span, a `<code>` element, or the label of a link that names a declaration. */
export interface InlineCode extends Node.Node<
  "inlineCode",
  DocCodeSpan | DocHtmlStartTag | DocLinkTag | Explained
> {
  readonly value: string;
}

/** A `{@link}` and what it names: the node of the AST its name resolved to, or the address it writes. The output turns a node into a destination. */
export interface Link extends Node.Parent<
  "link",
  DocLinkTag,
  Text | InlineCode
> {
  readonly destination: AST.Target.Interned | URL;
}

export type Phrasing = Text | InlineCode | Link;

export interface Paragraph extends Node.Parent<
  "paragraph",
  DocParagraph | Explained,
  Phrasing
> {}

/** An item's text, then the lists nested in it. */
export interface ListItem extends Node.Parent<
  "listItem",
  DocParagraph,
  Phrasing | List
> {}

export interface List extends Node.Parent<"list", DocParagraph, ListItem> {
  /** The number an ordered list starts at, none for a bullet list. */
  readonly start: Option.Option<number>;
}

export interface Code extends Node.Node<"code", DocFencedCode> {
  readonly language: Option.Option<string>;
  readonly value: string;
}

export type Block = Paragraph | List | Code;

/** What phrasing says, with adjacent text joined, so where TSDoc split a line does not decide whether two pieces of prose are equal. */
type Reading =
  | { readonly type: "text" | "inlineCode"; readonly value: string }
  | {
      readonly type: "link";
      readonly destination: AST.Target.Interned | URL;
      readonly label: readonly Reading[];
    };

const readingOf = (nodes: readonly Phrasing[]): readonly Reading[] => {
  const output: Reading[] = [];
  for (const node of nodes) {
    const previous = output.at(-1);
    if (node.type === "link") {
      const { destination } = node;
      output.push({
        type: "link",
        destination,
        label: readingOf(node.children),
      });
    } else if (node.type === "text" && previous?.type === "text") {
      output[output.length - 1] = {
        type: "text",
        value: previous.value + node.value,
      };
    } else {
      output.push({ type: node.type, value: node.value });
    }
  }

  return output;
};

const sameDestination = (
  self: AST.Target.Interned | URL,
  that: AST.Target.Interned | URL,
): boolean => {
  if (self instanceof URL || that instanceof URL) {
    return (
      self instanceof URL && that instanceof URL && self.href === that.href
    );
  }

  return self === that;
};

const readingEquivalence: Equivalence.Equivalence<Reading> = (self, that) => {
  if (self.type === "link") {
    return (
      that.type === "link" &&
      sameDestination(self.destination, that.destination) &&
      Array.makeEquivalence(readingEquivalence)(self.label, that.label)
    );
  }

  return that.type === self.type && that.value === self.value;
};

const phrasingEquivalence: Equivalence.Equivalence<readonly Phrasing[]> = (
  self,
  that,
) =>
  Array.makeEquivalence(readingEquivalence)(readingOf(self), readingOf(that));

/** Equal phrasing has the same words, code and destinations, wherever it was written. */
export const phrasing: {
  (that: readonly Phrasing[]): (self: readonly Phrasing[]) => boolean;
  (self: readonly Phrasing[], that: readonly Phrasing[]): boolean;
} = Function.dual(2, phrasingEquivalence);

/** A run of phrasing in a list item, between its nested lists. */
export interface Run {
  readonly type: "run";
  readonly children: Phrasing[];
}

/** An item's children as runs of phrasing between its nested lists. Each run renders as one paragraph. */
export const parts = (
  children: readonly (Phrasing | List)[],
): (Run | List)[] => {
  const parts: (Run | List)[] = [];
  for (const child of children) {
    const previous = parts.at(-1);
    if (child.type === "list") {
      parts.push(child);
    } else if (previous?.type === "run") {
      previous.children.push(child);
    } else {
      parts.push({ type: "run", children: [child] });
    }
  }

  return parts;
};

const partEquivalence: Equivalence.Equivalence<Run | List> = (self, that) => {
  if (self.type === "run") {
    return (
      that.type === "run" && phrasingEquivalence(self.children, that.children)
    );
  }

  // oxlint-disable-next-line no-use-before-define -- a list nests in its items
  return that.type === "list" && blockEquivalence(self, that);
};

const listItemEquivalence: Equivalence.Equivalence<ListItem> = (self, that) =>
  Array.makeEquivalence(partEquivalence)(
    parts(self.children),
    parts(that.children),
  );

const blockEquivalence: Equivalence.Equivalence<Block> = (self, that) => {
  if (self.type === "code") {
    return (
      that.type === "code" &&
      that.value === self.value &&
      Option.makeEquivalence(String.Equivalence)(self.language, that.language)
    );
  }

  if (self.type === "list") {
    return (
      that.type === "list" &&
      Option.makeEquivalence(Number.Equivalence)(self.start, that.start) &&
      Array.makeEquivalence(listItemEquivalence)(self.children, that.children)
    );
  }

  return (
    that.type === "paragraph" &&
    phrasingEquivalence(self.children, that.children)
  );
};

/** Equal prose says the same thing about the same destinations, wherever it was written. */
export const equivalence: {
  (that: readonly Block[]): (self: readonly Block[]) => boolean;
  (self: readonly Block[], that: readonly Block[]): boolean;
} = Function.dual(2, Array.makeEquivalence(blockEquivalence));

/** The words of `nodes`, with code and link labels as they read. */
const text = (nodes: readonly Phrasing[]): string =>
  pipe(
    nodes,
    Array.map((node) => {
      if (node.type === "link") {
        return text(node.children);
      }

      return node.value;
    }),
    Array.join(""),
  );

/** The first paragraph as plain text, for search and metadata, or nothing when the prose does not open with a paragraph. */
export const plain = (blocks: readonly Block[]): Option.Option<string> =>
  pipe(
    blocks,
    Iterable.takeWhile((block) => block.type === "paragraph"),
    Iterable.head,
    Option.map((paragraph) => text(paragraph.children)),
  );

/** The first sentence of `value`: up to the first full stop, exclamation or question mark that ends it. */
export const sentence = (value: string): string =>
  (/^.*?[.!?](?=\s+[A-Z`{(]|\s*$)/su.exec(value)?.[0] ?? value).trim();
