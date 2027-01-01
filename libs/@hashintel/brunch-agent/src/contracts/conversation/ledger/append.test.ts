import { describe, expect, test } from "vitest";

import { hashEvidencedDescription } from "../../hosts/hash/evidenced-description";
import {
  droppedKindsNote,
  ledgerAppendSchema,
  ledgerAppendSchemaWith,
  safeParseLedgerAppend,
} from "./append";
import { originSchemaWith } from "./shared/epistemics";

const hashLedgerAppendSchema = ledgerAppendSchemaWith({
  origin: originSchemaWith({ evidencedDescription: hashEvidencedDescription }),
});

const issuesOf = (result: ReturnType<typeof safeParseLedgerAppend>) =>
  result.success ? [] : result.issues;

describe("safeParseLedgerAppend", () => {
  test.each([
    ["Brunch default schema", ledgerAppendSchema],
    ["HASH schema", hashLedgerAppendSchema],
  ])(
    "%s normalizes legacy address kinds and reports route-specific and unknown-route issues",
    (_label, appendSchema) => {
      const normalized = safeParseLedgerAppend(
        {
          entries: [
            [
              "reflection/create",
              {
                text: "The place is the dryer.",
                netElements: [{ kind: "place", id: "p-dryer" }],
              },
            ],
          ],
        },
        appendSchema,
      );
      expect(normalized).toEqual({
        success: true,
        output: {
          entries: [
            [
              "reflection/create",
              {
                text: "The place is the dryer.",
                netElements: [{ id: "p-dryer" }],
              },
            ],
          ],
        },
      });

      const wrongPayload = safeParseLedgerAppend(
        {
          entries: [["claim/create", { name: "Dryer", kind: "resource" }]],
        },
        appendSchema,
      );
      expect(wrongPayload.success).toBe(false);
      const wrongPaths = issuesOf(wrongPayload).map((issue) =>
        (issue.path ?? []).map(({ key }) => String(key)).join("."),
      );
      expect(wrongPaths.some((path) => path.startsWith("entries.0.1"))).toBe(
        true,
      );

      const unknownRoute = safeParseLedgerAppend(
        {
          entries: [["bogus/create", { name: "Dryer" }]],
        },
        appendSchema,
      );
      expect(unknownRoute.success).toBe(false);
      const unknownPaths = issuesOf(unknownRoute).map((issue) =>
        (issue.path ?? []).map(({ key }) => String(key)).join("."),
      );
      expect(unknownPaths.length).toBeGreaterThan(0);
      expect(unknownPaths.every((path) => path === "entries.0.0")).toBe(true);

      const badRef = safeParseLedgerAppend(
        {
          entries: [
            ["claim/create", { text: "Refs missing.", entities: ["$0"] }],
          ],
        },
        appendSchema,
      );
      expect(badRef.success).toBe(false);
      expect(issuesOf(badRef)[0]?.message).toMatch(/expected an entity/u);
    },
  );

  test("droppedKindsNote formats singular and plural", () => {
    expect(droppedKindsNote(1)).toBe(
      "Ignored the kind on 1 net element address: an address names its element by ID alone, so give only the ID.",
    );
    expect(droppedKindsNote(2)).toBe(
      "Ignored the kind on 2 net element addresses: an address names its element by ID alone, so give only the ID.",
    );
  });
});
