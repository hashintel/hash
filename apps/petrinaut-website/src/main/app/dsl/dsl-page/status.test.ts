import { describe, expect, it } from "vitest";

import { statusOf } from "./status";

const refusedSave =
  "This browser refused to save. The text lives in this tab only.";

const diagnostic = { from: 0, to: 1, message: "This `{` is never closed." };

describe("statusOf", () => {
  it("says a text with no error is saved", () => {
    expect(
      statusOf({ diagnostics: [], reads: true, saved: true, notice: null }),
    ).toEqual({ tone: "plain", text: "Saved in this browser." });
  });

  it("counts the errors and says which net is shown", () => {
    expect(
      statusOf({
        diagnostics: [diagnostic],
        reads: true,
        saved: true,
        notice: null,
      }),
    ).toEqual({ tone: "error", text: "1 error. The net follows the text." });
    expect(
      statusOf({
        diagnostics: [diagnostic, diagnostic, diagnostic],
        reads: false,
        saved: true,
        notice: null,
      }),
    ).toEqual({
      tone: "error",
      text: "3 errors. The net is the last text that read.",
    });
  });

  it("shows a notice in place of the errors", () => {
    expect(
      statusOf({
        diagnostics: [diagnostic],
        reads: false,
        saved: true,
        notice: "net.petrinaut is larger than 1 MB.",
      }),
    ).toEqual({ tone: "error", text: "net.petrinaut is larger than 1 MB." });
  });

  it("says a refused save first, whatever else it says", () => {
    expect(
      statusOf({ diagnostics: [], reads: true, saved: false, notice: null }),
    ).toEqual({ tone: "error", text: refusedSave });
    expect(
      statusOf({
        diagnostics: [diagnostic, diagnostic],
        reads: false,
        saved: false,
        notice: null,
      }),
    ).toEqual({
      tone: "error",
      text: `${refusedSave} 2 errors. The net is the last text that read.`,
    });
    expect(
      statusOf({
        diagnostics: [diagnostic],
        reads: true,
        saved: false,
        notice: "net.petrinaut could not be read.",
      }),
    ).toEqual({
      tone: "error",
      text: `${refusedSave} net.petrinaut could not be read.`,
    });
  });
});
