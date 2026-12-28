import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";

import { EntityOrTypeIcon } from "@hashintel/design-system";

const render = (icon?: string) =>
  renderToStaticMarkup(
    <EntityOrTypeIcon entity={null} fontSize={16} icon={icon} isLink={false} />,
  );

it.each(["https://example.org/map (2).svg", "/icons/terminal.svg"])(
  "keeps %s in a quoted mask on the icon element",
  (icon) => {
    const result = render(icon);
    expect(result).toContain(
      `mask:url(&quot;${icon.replace(" ", "%20")}&quot;) no-repeat center / contain`,
    );
    expect(result.match(/<style[^>]*>.*?<\/style>/gs)?.join("")).not.toContain(
      ".svg",
    );
  },
);

it("encodes delimiters in icon URLs and keeps icon metadata out of stylesheets", () => {
  const result = render('https://example.org/symbol.svg?label="north"\\gate');
  expect(result).toContain("symbol.svg?label=%22north%22%5Cgate");
  expect(result.match(/<style[^>]*>.*?<\/style>/gs)?.join("")).not.toContain(
    "symbol.svg",
  );
});

it("falls back for malformed URLs and keeps emoji as text", () => {
  expect(render("https://")).toBe(render());
  expect(render("//example.org/icon.svg")).toBe(render());
  expect(render("✈️")).toContain("✈️");
});
