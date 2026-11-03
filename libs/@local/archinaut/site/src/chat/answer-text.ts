/**
 * The model's answer as blocks the panel draws: the little Markdown an
 * answer uses (paragraphs, headings, lists, fenced code, inline code, bold,
 * links) and the citations the agent is told to write, `[slug]` or
 * `[slug#heading]`, which become links to the page they name. Anything
 * else stays text. Streaming text parses at every step, so an unclosed
 * fence or a half-written citation reads as text until it completes.
 * Every piece carries where it starts in the text, `at` (a character
 * offset in its line) or `line`, which is also its key when drawn.
 */

export type Inline = { at: number } & (
  | { kind: "text"; text: string }
  | { kind: "code"; text: string }
  | { kind: "strong"; children: Inline[] }
  | { kind: "link"; href: string; children: Inline[] }
  | { kind: "citation"; slug: string; heading: string | null; id: string }
);

export interface ListItem {
  line: number;
  inlines: Inline[];
}

export type Block = { line: number } & (
  | { kind: "paragraph"; inlines: Inline[] }
  | { kind: "heading"; level: 1 | 2 | 3; inlines: Inline[] }
  | { kind: "list"; ordered: boolean; items: ListItem[] }
  | { kind: "code"; language: string | null; text: string }
);

const citationPattern = /^[a-z0-9-]+(?:\/[a-z0-9-]+)*(?:#[a-z0-9-]+)?$/u;

/** `[slug#heading]` → the citation, when the slug is a page the site has. */
const citationOf = (
  id: string,
  at: number,
  isPage: (slug: string) => boolean,
): Extract<Inline, { kind: "citation" }> | null => {
  if (!citationPattern.test(id)) {
    return null;
  }
  const hash = id.indexOf("#");
  const slug = hash === -1 ? id : id.slice(0, hash);
  return isPage(slug)
    ? {
        kind: "citation",
        at,
        slug,
        heading: hash === -1 ? null : id.slice(hash + 1),
        id,
      }
    : null;
};

const inlinePattern =
  /`([^`]+)`|\*\*([^*]+)\*\*|\[([^\]]+)\]\(([^)\s]+)\)|\[([^\]\s]+)\]/gu;

export const parseInlines = (
  text: string,
  isPage: (slug: string) => boolean,
  offset = 0,
): Inline[] => {
  const inlines: Inline[] = [];
  let plain = "";
  let plainAt = 0;
  let last = 0;
  const addPlain = (from: number, to: number): void => {
    if (plain === "") {
      plainAt = from;
    }
    plain += text.slice(from, to);
  };
  const flush = (): void => {
    if (plain !== "") {
      inlines.push({ kind: "text", at: offset + plainAt, text: plain });
      plain = "";
    }
  };
  for (const match of text.matchAll(inlinePattern)) {
    const [whole, code, strong, linkText, href, bracketed] = match;
    const start = match.index;
    const at = offset + start;
    addPlain(last, start);
    last = start + whole.length;
    if (code !== undefined) {
      flush();
      inlines.push({ kind: "code", at, text: code });
    } else if (strong !== undefined) {
      flush();
      inlines.push({
        kind: "strong",
        at,
        children: parseInlines(strong, isPage, at + 2),
      });
    } else if (linkText !== undefined && href !== undefined) {
      flush();
      inlines.push({
        kind: "link",
        at,
        href,
        children: parseInlines(linkText, isPage, at + 1),
      });
    } else if (bracketed !== undefined) {
      const citation = citationOf(bracketed, at, isPage);
      if (citation === null) {
        addPlain(start, last);
      } else {
        flush();
        inlines.push(citation);
      }
    }
  }
  addPlain(last, text.length);
  flush();
  return inlines;
};

const headingPattern = /^(#{1,3})\s+(.*)$/u;
const bulletPattern = /^\s*[-*]\s+(.*)$/u;
const numberedPattern = /^\s*\d+[.)]\s+(.*)$/u;
const fencePattern = /^```\s*([\w-]*)\s*$/u;

export const parseAnswer = (
  text: string,
  isPage: (slug: string) => boolean,
): Block[] => {
  const blocks: Block[] = [];
  const lines = text.split("\n");
  let paragraph: { line: number; text: string[] } | null = null;
  let list: {
    line: number;
    ordered: boolean;
    items: { line: number; text: string }[];
  } | null = null;
  const endParagraph = (): void => {
    if (paragraph !== null) {
      blocks.push({
        kind: "paragraph",
        line: paragraph.line,
        inlines: parseInlines(paragraph.text.join(" "), isPage),
      });
      paragraph = null;
    }
  };
  const endList = (): void => {
    if (list !== null) {
      blocks.push({
        kind: "list",
        line: list.line,
        ordered: list.ordered,
        items: list.items.map((item) => ({
          line: item.line,
          inlines: parseInlines(item.text, isPage),
        })),
      });
      list = null;
    }
  };
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index] ?? "";
    const fence = fencePattern.exec(line);
    if (fence !== null) {
      const close = lines.findIndex(
        (candidate, at) => at > index && candidate.trim() === "```",
      );
      if (close !== -1) {
        endParagraph();
        endList();
        blocks.push({
          kind: "code",
          line: index,
          language: fence[1] === "" ? null : (fence[1] ?? null),
          text: lines.slice(index + 1, close).join("\n"),
        });
        index = close;
        continue;
      }
    }
    if (line.trim() === "") {
      endParagraph();
      endList();
      continue;
    }
    const heading = headingPattern.exec(line);
    if (heading !== null) {
      endParagraph();
      endList();
      blocks.push({
        kind: "heading",
        line: index,
        level: (heading[1]?.length ?? 1) as 1 | 2 | 3,
        inlines: parseInlines(heading[2] ?? "", isPage),
      });
      continue;
    }
    const bullet = bulletPattern.exec(line);
    const numbered = bullet === null ? numberedPattern.exec(line) : null;
    const item = bullet ?? numbered;
    if (item !== null) {
      endParagraph();
      const ordered = numbered !== null;
      if (list !== null && list.ordered !== ordered) {
        endList();
      }
      list ??= { line: index, ordered, items: [] };
      list.items.push({ line: index, text: item[1] ?? "" });
      continue;
    }
    const lastItem = list?.items.at(-1);
    if (lastItem !== undefined && /^\s+\S/u.test(line)) {
      // A wrapped list item: indented continuation of the last one.
      lastItem.text = `${lastItem.text} ${line.trim()}`;
      continue;
    }
    endList();
    paragraph ??= { line: index, text: [] };
    paragraph.text.push(line.trim());
  }
  endParagraph();
  endList();
  return blocks;
};
