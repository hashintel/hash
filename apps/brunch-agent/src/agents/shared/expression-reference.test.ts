import { fileURLToPath } from "node:url";

import { expect, test } from "vitest";

import { petrinautExpressionLanguageReference } from "@hashintel/petrinaut-core/ai";

const isListItem = (line: string) => line.startsWith("- ");

/**
 * The page a skill routes to before a metric or a constraint is written:
 * Petrinaut's own reference of the language, as Markdown. Petrinaut owns the
 * text, so the page says what the editor checks an expression against.
 */
const expressionsPage = [
  "# The expression language",
  "",
  "A metric and a constraint each hold one `expression` in this language. The tool that adds or updates one takes it as `expression`.",
  ...petrinautExpressionLanguageReference
    .split("\n")
    .flatMap((line, index, lines) =>
      index === 0 || isListItem(line) !== isListItem(lines[index - 1] ?? "")
        ? ["", line]
        : [line],
    ),
  "",
].join("\n");

test.each(["hash", "petrinaut"])(
  "the expressions page of the %s agent's Petrinaut skill is Petrinaut's reference of the language",
  async (agent) => {
    // `vitest run -u` writes the page again after the language changes.
    await expect(expressionsPage).toMatchFileSnapshot(
      agent === "hash"
        ? fileURLToPath(
            new URL(
              "references/expressions.md",
              import.meta
                .resolve("@hashintel/brunch-agent/agent/hash-guidance/skills/petrinaut/SKILL.md"),
            ),
          )
        : "../petrinaut/skills/petrinaut/references/expressions.md",
    );
  },
);
