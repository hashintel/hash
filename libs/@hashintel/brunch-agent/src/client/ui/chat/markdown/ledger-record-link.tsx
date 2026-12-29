import { createContext, use } from "react";

import { css } from "@hashintel/ds-helpers/css";

import type { ExtraProps } from "streamdown";

/** A record opened from a reply: a new object each time one is opened. */
export type LedgerCitation = { readonly address: string };

/** The Ledger records a reply can link to, and the one last opened from a reply. */
type LedgerRecordLinks = {
  readonly addresses: ReadonlySet<string>;
  readonly citation?: LedgerCitation;
  readonly open: (address: string) => void;
};

export const LedgerRecordLinksContext = createContext<
  LedgerRecordLinks | undefined
>(undefined);

/** A record ID between edges of the text, white space or dashes, with at most a little punctuation around it. */
const recordId =
  /(?<=(?:^|[\s–—])[([“"‘']{0,3})([ecro][1-9]\d*)(?=(?:['’]s)?[)\]”"’',.:;!?…]{0,4}(?:$|[\s–—]))/;

/** Inline code that is one record ID, bare or in square brackets. */
const loneRecordId = /^(?:[ecro][1-9]\d*|\[[ecro][1-9]\d*\])$/;

type Parent = Pick<NonNullable<ExtraProps["node"]>, "children">;

const wrapRecordIds = <Node extends Parent>(parent: Node): Node => ({
  ...parent,
  children: parent.children.flatMap((node): Parent["children"] => {
    if (node.type === "element" && !["pre", "a"].includes(node.tagName)) {
      const [first] = node.children;
      const code = node.tagName === "code" && first?.type === "text";
      if (code && !loneRecordId.test(first.value)) return [node];
      return [wrapRecordIds(node)];
    }
    if (node.type !== "text") return [node];
    // Splitting on the pattern's one group puts the IDs at the odd places.
    return node.value.split(recordId).map((value, index) =>
      index % 2 === 0
        ? { type: "text", value }
        : {
            type: "element",
            tagName: "ledger-record",
            properties: {},
            children: [{ type: "text", value }],
          },
    );
  }),
});

/** A rehype plugin that wraps record IDs, outside code blocks and links, for `LedgerRecordLink`. */
export const linkLedgerRecords = () => wrapRecordIds;

const recordLinkStyle = css({
  padding: "[0]",
  borderWidth: "[0]",
  backgroundColor: "[transparent]",
  font: "[inherit]",
  color: "blue.s90",
  textDecorationLine: "underline",
  textUnderlineOffset: "[2px]",
  cursor: "pointer",
  userSelect: "text",
});

/** A record ID in a reply: a link to the record where the Ledger shows it, else its text. */
export const LedgerRecordLink = ({ children }: Record<string, unknown>) => {
  const links = use(LedgerRecordLinksContext);
  const address = String(children);
  if (!links?.addresses.has(address)) return address;
  return (
    <button
      type="button"
      className={recordLinkStyle}
      aria-label={`Show ${address} in the Ledger`}
      onClick={() => links.open(address)}
    >
      {address}
    </button>
  );
};
