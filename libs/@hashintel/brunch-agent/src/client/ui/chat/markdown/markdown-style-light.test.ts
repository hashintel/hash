import { describe, expect, test } from "vitest";

import {
  markdownCodeTokenStyle,
  markdownDiagramPlaceholderStyle,
  markdownDiagramStyle,
  markdownStyle,
} from "../../../thread/markdown-style";

/**
 * Every class a code block or a diagram draws with: the reply's `pre` and
 * `pre code` rules, the highlighted token, and the diagram frame with its
 * `--pele-*` colours and placeholder.
 */
const codeAndDiagramClasses = [
  ...markdownStyle.split(" ").filter((name) => name.startsWith("[&_pre")),
  ...markdownCodeTokenStyle.split(" "),
  ...markdownDiagramStyle.split(" "),
  ...markdownDiagramPlaceholderStyle.split(" "),
];

/** A colour property's class: Panda names it `<property>_<value>`. */
const colourClass =
  /(?:^|:)(?<property>c|bg-c|bd-c|--pele-[\w-]+)_(?<value>.+)$/;

describe("code blocks and diagrams in the host's dark mode", () => {
  test("no style a code block or diagram uses depends on the dark condition", () => {
    expect(
      codeAndDiagramClasses.some((name) => name.startsWith("[&_pre")),
    ).toBe(true);
    expect(codeAndDiagramClasses.filter((name) => /dark/.test(name))).toEqual(
      [],
    );
  });

  test("every colour is a fixed light value, not a design-system token that follows the host", () => {
    const colours = codeAndDiagramClasses
      .map((name) => colourClass.exec(name)?.groups)
      .filter((groups) => groups !== undefined);
    expect(colours.length).toBeGreaterThanOrEqual(12);
    const lightValue =
      /^\[(?:#[0-9a-f]{6,8}|var\(--hls-light\)|transparent)\]$/;
    expect(
      colours.filter(
        ({ value }) => value === undefined || !lightValue.test(value),
      ),
    ).toEqual([]);
  });
});
