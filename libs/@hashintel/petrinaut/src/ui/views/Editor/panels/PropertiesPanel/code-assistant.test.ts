import { describe, expect, it } from "vitest";

import { codeGuidance } from "./code-assistant";

describe("codeGuidance", () => {
  it("says what the code returns, shows the text the editor starts it from, and how to answer", () => {
    const template = "return { Infected: [{ age: 0 }] };";
    const guidance = codeGuidance("kernel", template);

    expect(guidance).toContain("one key per output place");
    expect(guidance).toContain(template);
    expect(guidance).toContain("no Markdown fence");
    expect(guidance).not.toBe(codeGuidance("rate", template));
  });
});
