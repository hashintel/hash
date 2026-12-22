import { describe, expect, it } from "vitest";

import { getApprovalPreview, getExpiry } from "./approval-text";

describe("getApprovalPreview", () => {
  it("keeps an email's subject on its own line and runs the body together after it", () => {
    expect(
      getApprovalPreview(
        "Subject: Certificates\n\nHi Maya,\n\nI saw Pinecrest Minerals.\n\nDora",
      ),
    ).toBe("Subject: Certificates\nHi Maya, I saw Pinecrest Minerals. Dora");
  });

  it("gives a one-line context as it is", () => {
    expect(getApprovalPreview("  Its certificate expired.  ")).toBe(
      "Its certificate expired.",
    );
  });
});

describe("getExpiry", () => {
  const now = new Date("2026-12-14T10:00:00.000Z");

  it("rounds down to the largest whole unit, and is soon only within a day", () => {
    expect(getExpiry("2026-12-14T15:59:00.000Z", now)).toEqual({
      label: "Expires in 5h",
      state: "soon",
    });
    expect(getExpiry("2026-12-15T09:59:00.000Z", now)).toEqual({
      label: "Expires in 23h",
      state: "soon",
    });
    expect(getExpiry("2026-12-15T10:00:00.000Z", now)).toEqual({
      label: "Expires in 1d",
      state: "later",
    });
    expect(getExpiry("2026-12-14T10:40:00.000Z", now)).toEqual({
      label: "Expires in 40m",
      state: "soon",
    });
  });

  it("is expired from the moment the request stops taking an answer, not a minute before", () => {
    expect(getExpiry("2026-12-14T10:00:30.000Z", now)).toEqual({
      label: "Expires in <1m",
      state: "soon",
    });
    expect(getExpiry("2026-12-14T10:00:00.000Z", now)).toEqual({
      label: "Expired",
      state: "expired",
    });
  });

  it("has none for a request that doesn't expire", () => {
    expect(getExpiry(undefined, now)).toBeNull();
  });
});
