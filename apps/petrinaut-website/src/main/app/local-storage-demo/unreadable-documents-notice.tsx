import { useState } from "react";

import type { UnreadableDocument } from "./documents/document-repository";

/**
 * Each distinct title once, in the order first seen, with a count where
 * several documents share it.
 */
const listTitles = (unreadable: readonly UnreadableDocument[]): string => {
  const counts = new Map<string, number>();
  for (const { title } of unreadable) {
    const name = title === "" ? "an untitled document" : `"${title}"`;
    counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts]
    .map(([name, count]) => (count === 1 ? name : `${name} (${count})`))
    .join(", ");
};

/** What the notice says about the stored documents this build cannot open. */
export const describeUnreadableDocuments = (
  unreadable: readonly UnreadableDocument[],
): string =>
  unreadable.length === 1
    ? `Can't open ${listTitles(unreadable)}. This version of Petrinaut cannot read it, and a newer version may have saved it. It is still saved in this browser: refresh Petrinaut to try again.`
    : `Can't open ${unreadable.length} documents: ${listTitles(unreadable)}. This version of Petrinaut cannot read them, and a newer version may have saved them. They are still saved in this browser: refresh Petrinaut to try again.`;

/**
 * Host notice naming the stored documents this build cannot open. Dismissing
 * it covers the documents it named: it shows again when the set changes.
 */
export const UnreadableDocumentsNotice = ({
  unreadable,
}: {
  unreadable: readonly UnreadableDocument[];
}) => {
  const [dismissed, setDismissed] = useState<string | null>(null);
  const named = unreadable.map(({ documentId }) => documentId).join("\n");

  if (unreadable.length === 0 || named === dismissed) {
    return null;
  }

  return (
    <div
      role="status"
      style={{
        alignItems: "flex-start",
        background: "#fffbe6",
        border: "1px solid #ffe58f",
        borderRadius: 8,
        boxShadow: "0 2px 8px rgba(20, 33, 50, 0.12)",
        color: "#613400",
        display: "flex",
        gap: 12,
        maxWidth: 640,
        padding: "10px 12px",
        pointerEvents: "auto",
      }}
    >
      <p style={{ margin: 0 }}>{describeUnreadableDocuments(unreadable)}</p>
      <button
        type="button"
        onClick={() => setDismissed(named)}
        style={{
          background: "none",
          border: "none",
          color: "inherit",
          cursor: "pointer",
          font: "inherit",
          fontWeight: 600,
          padding: 0,
        }}
      >
        Dismiss
      </button>
    </div>
  );
};
