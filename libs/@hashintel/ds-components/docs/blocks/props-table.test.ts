import { describe, expect, it } from "vitest";

import { unwrapLinkTags } from "./props-table";

const url = "https://example.com/docs/page?tab=1#options";

describe("unwrapLinkTags", () => {
  it("links a bare URL to itself", () => {
    expect(unwrapLinkTags(`See {@link ${url}}.`)).toBe(`See [${url}](${url}).`);
  });

  it("uses the text after a URL as its label, as docgen emits it", () => {
    expect(unwrapLinkTags(`See {@link ${url} the options}.`)).toBe(
      `See [the options](${url}).`,
    );
  });

  it("accepts a pipe before a URL's label, with or without spaces", () => {
    expect(unwrapLinkTags(`{@link ${url}|the options}`)).toBe(
      `[the options](${url})`,
    );
    expect(unwrapLinkTags(`{@link ${url} | the options}`)).toBe(
      `[the options](${url})`,
    );
  });

  it("keeps code spans inside a URL's label", () => {
    expect(unwrapLinkTags(`{@link ${url} \`Intl\` options}`)).toBe(
      `[\`Intl\` options](${url})`,
    );
  });

  it("renders a symbol as code", () => {
    expect(unwrapLinkTags("Use {@link Tooltip} instead.")).toBe(
      "Use `Tooltip` instead.",
    );
  });

  it("renders a symbol's piped label as code", () => {
    expect(unwrapLinkTags("{@link Tooltip | the tooltip}")).toBe(
      "`the tooltip`",
    );
  });

  it("handles the linkcode and linkplain variants", () => {
    expect(unwrapLinkTags("{@linkcode Tooltip}")).toBe("`Tooltip`");
    expect(unwrapLinkTags(`{@linkplain ${url} here}`)).toBe(`[here](${url})`);
  });

  it("rewrites every tag and leaves other text alone", () => {
    expect(
      unwrapLinkTags(`{@link Popover} or {@link ${url} docs}, not [this](x).`),
    ).toBe(`\`Popover\` or [docs](${url}), not [this](x).`);
    expect(unwrapLinkTags("No tags here.")).toBe("No tags here.");
  });
});
