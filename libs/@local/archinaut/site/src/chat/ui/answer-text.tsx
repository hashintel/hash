/**
 * An answer's Markdown, with citations as links to the pages they name.
 * Each piece is keyed by where it starts in the text.
 */

import { hrefOf, pagesBySlug } from "../../pages";
import { parseAnswer, type Block, type Inline } from "../answer-text";

const isPage = (slug: string): boolean => pagesBySlug.has(slug);

const citationLabel = (
  inline: Extract<Inline, { kind: "citation" }>,
): string => {
  const page = pagesBySlug.get(inline.slug);
  const title = page?.title ?? inline.slug;
  if (inline.heading === null) {
    return title;
  }
  const heading =
    page?.headings.find((candidate) => candidate.slug === inline.heading)
      ?.text ?? inline.heading;
  return `${title} › ${heading}`;
};

const Inlines = ({ inlines }: { inlines: Inline[] }) =>
  inlines.map((inline) => {
    switch (inline.kind) {
      case "text":
        return inline.text;
      case "code":
        return <code key={inline.at}>{inline.text}</code>;
      case "strong":
        return (
          <strong key={inline.at}>
            <Inlines inlines={inline.children} />
          </strong>
        );
      case "link":
        return (
          <a key={inline.at} href={inline.href}>
            <Inlines inlines={inline.children} />
          </a>
        );
      case "citation":
        return (
          <a
            key={inline.at}
            className="pnd-chat-cite"
            href={`${hrefOf(inline.slug)}${inline.heading === null ? "" : `#${inline.heading}`}`}
            title={citationLabel(inline)}
          >
            {citationLabel(inline)}
          </a>
        );
    }
  });

const BlockView = ({ block }: { block: Block }) => {
  switch (block.kind) {
    case "paragraph":
      return (
        <p>
          <Inlines inlines={block.inlines} />
        </p>
      );
    case "heading": {
      const Heading = `h${block.level + 2}` as "h3" | "h4" | "h5";
      return (
        <Heading>
          <Inlines inlines={block.inlines} />
        </Heading>
      );
    }
    case "list": {
      const List = block.ordered ? "ol" : "ul";
      return (
        <List>
          {block.items.map((item) => (
            <li key={item.line}>
              <Inlines inlines={item.inlines} />
            </li>
          ))}
        </List>
      );
    }
    case "code":
      return (
        <pre>
          <code>{block.text}</code>
        </pre>
      );
  }
};

export const AnswerText = ({ text }: { text: string }) => (
  <div className="pnd-chat-text">
    {parseAnswer(text, isPage).map((block) => (
      <BlockView key={block.line} block={block} />
    ))}
  </div>
);
