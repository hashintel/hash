/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test } from "vitest";

import {
  describeUnreadableDocuments,
  UnreadableDocumentsNotice,
} from "./unreadable-documents-notice";

import type { UnreadableDocument } from "./documents/document-repository";

const unreadable = (documentId: string, title: string): UnreadableDocument => ({
  documentId,
  title,
  reason: { kind: "failed", message: "Not a net this build reads" },
});

describe("describeUnreadableDocuments", () => {
  test("names one document and says where it still is", () => {
    expect(
      describeUnreadableDocuments([unreadable("a", "Planets and Satellites")]),
    ).toBe(
      'Can\'t open "Planets and Satellites". This version of Petrinaut cannot read it, and a newer version may have saved it. It is still saved in this browser: refresh Petrinaut to try again.',
    );
  });

  test("counts the documents, and the ones that share a title", () => {
    expect(
      describeUnreadableDocuments([
        unreadable("a", "Planets and Satellites"),
        unreadable("b", "Satellites with Attraction"),
        unreadable("c", "Planets and Satellites"),
      ]),
    ).toBe(
      'Can\'t open 3 documents: "Planets and Satellites" (2), "Satellites with Attraction". This version of Petrinaut cannot read them, and a newer version may have saved them. They are still saved in this browser: refresh Petrinaut to try again.',
    );
  });

  test("names a document without a title", () => {
    expect(describeUnreadableDocuments([unreadable("a", "")])).toContain(
      "Can't open an untitled document.",
    );
  });
});

describe("UnreadableDocumentsNotice", () => {
  afterEach(cleanup);

  test("shows nothing while every stored document opens", () => {
    render(<UnreadableDocumentsNotice unreadable={[]} />);

    expect(screen.queryByRole("status")).toBeNull();
  });

  test("stays dismissed for the documents it named, and shows again for another set", () => {
    const first = unreadable("a", "Planets and Satellites");
    const { rerender } = render(
      <UnreadableDocumentsNotice unreadable={[first]} />,
    );

    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("status")).toBeNull();

    rerender(<UnreadableDocumentsNotice unreadable={[{ ...first }]} />);
    expect(screen.queryByRole("status")).toBeNull();

    rerender(
      <UnreadableDocumentsNotice
        unreadable={[first, unreadable("b", "Satellites with Attraction")]}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Can't open 2 documents",
    );
  });
});
