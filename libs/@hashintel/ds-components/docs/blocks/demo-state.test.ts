import { createElement } from "react";
import { renderToReadableStream, renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { DemoState } from "./demo-state";

describe("DemoState", () => {
  const input = createElement("input", {
    value: "Research paper",
    readOnly: true,
  });

  it("renders a deferred element with its initial value on the server", async () => {
    const stream = await renderToReadableStream(
      createElement(DemoState, null, Promise.resolve(input)),
    );
    expect(await new Response(stream).text()).toContain(
      'value="Research paper"',
    );
  });

  it("rejects siblings instead of silently using the first one", () => {
    expect(() =>
      renderToString(createElement(DemoState, null, input, input)),
    ).toThrow(/React.Children.only/);
  });
});
