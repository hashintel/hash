import { describe, expect, it } from "vitest";

import { formatExpression } from "./format";
import { parseExpression } from "./parse";
import { walkExpression, windowOf, type ExpressionNode } from "./syntax";
import { tokenizeExpression } from "./tokenize";

/** A text through the grammar alone: its tree, what does not parse, and the text as the editor leaves it. */
const read = (text: string) => {
  const { tree, diagnostics } = parseExpression(
    tokenizeExpression(text),
    text.length,
  );
  return {
    tree,
    diagnostics,
    formatted:
      tree !== null && diagnostics.length === 0 ? formatExpression(tree) : null,
  };
};

const messages = (text: string) =>
  read(text).diagnostics.map((diagnostic) => diagnostic.message);

/** A tree with parentheses around every operator, to read what binds to what. */
const grouped = (node: ExpressionNode): string => {
  switch (node.kind) {
    case "unary":
      return `(${node.operator === "-" ? "-" : "NOT "}${grouped(node.operand)})`;
    case "binary":
      return `(${grouped(node.left)} ${node.operator} ${grouped(node.right)})`;
    case "group":
      return grouped(node.inner);
    default:
      return formatExpression(node);
  }
};
const binding = (text: string) => grouped(read(text).tree!);

describe("tokens", () => {
  it("cuts a text into numbers, names, operators and brackets", () => {
    expect(
      tokenizeExpression('ALWAYS[0, 1.5e3]("Waiting room" <= rate)').map(
        (token) => [token.kind, token.text],
      ),
    ).toEqual([
      ["name", "ALWAYS"],
      ["openBracket", "["],
      ["number", "0"],
      ["comma", ","],
      ["number", "1.5e3"],
      ["closeBracket", "]"],
      ["open", "("],
      ["quotedName", '"Waiting room"'],
      ["operator", "<="],
      ["name", "rate"],
      ["close", ")"],
    ]);
  });

  it("reads the words of a condition in any case, and keeps where each token is", () => {
    expect(tokenizeExpression("a And NOT b")).toMatchObject([
      { kind: "name", from: 0, to: 1 },
      { kind: "keyword", text: "And", from: 2, to: 5 },
      { kind: "keyword", text: "NOT", from: 6, to: 9 },
      { kind: "name", from: 10, to: 11 },
    ]);
  });

  it("makes a token of a character it cannot read", () => {
    expect(tokenizeExpression("rate # 2")).toMatchObject([
      { kind: "name" },
      { kind: "unknown", text: "#" },
      { kind: "number" },
    ]);
  });
});

describe("the grammar", () => {
  it("reads operators by precedence", () => {
    expect(binding("1 + 2 * 3 ^ 2")).toBe("(1 + (2 * (3 ^ 2)))");
    expect(binding("a - b - c")).toBe("((a - b) - c)");
    expect(binding("-a ^ 2")).toBe("(-(a ^ 2))");
    expect(binding("a ^ b ^ c")).toBe("(a ^ (b ^ c))");
    expect(binding("not a < 1 and b > 2 or c = 3")).toBe(
      "(((NOT (a < 1)) and (b > 2)) or (c = 3))",
    );
    expect(binding("(a + b) * c")).toBe("((a + b) * c)");
  });

  it("leaves the text formatted", () => {
    expect(read("rate*2+ -rate^2^3").formatted).toBe(
      "rate * 2 + -rate ^ 2 ^ 3",
    );
  });

  it("writes functions and the words of a condition in capitals, in any case typed", () => {
    expect(
      read(
        'not always [0,50] (infected.count<500 and "Waiting room".count<=10) or true',
      ).formatted,
    ).toBe(
      'NOT ALWAYS[0, 50](infected.count < 500 AND "Waiting room".count <= 10) OR TRUE',
    );
  });

  it("reads the TypeScript spellings as the operators they mean", () => {
    expect(read("rate == 2 && !(rate != 3)").formatted).toBe(
      "rate = 2 AND NOT (rate <> 3)",
    );
    expect(read("a || b").formatted).toBe("a OR b");
  });

  it("writes a number too large for a double as a number", () => {
    expect(read("1e999").formatted).toBe("1e999");
    expect(read("rate * 1e400").formatted).toBe("rate * 1e999");
  });

  it("keeps the parentheses of the text, and writes an attribute after its dot", () => {
    expect(read("(rate+(1))*2").formatted).toBe("(rate + (1)) * 2");
    expect(read("sum( Queue , . wait )").formatted).toBe("SUM(Queue, .wait)");
    expect(read("filter(Queue,.urgent) . count").formatted).toBe(
      "FILTER(Queue, .urgent).count",
    );
  });

  it("gives a text with nothing in it no tree", () => {
    expect(read("   ")).toEqual({
      tree: null,
      diagnostics: [],
      formatted: null,
    });
  });

  it("visits every node of a tree, a parent before its children", () => {
    const kinds: string[] = [];
    walkExpression(read("MAX(Queue.count, -rate) > 1").tree!, (node) =>
      kinds.push(node.kind),
    );
    expect(kinds).toEqual([
      "binary",
      "call",
      "access",
      "reference",
      "unary",
      "reference",
      "number",
    ]);
  });
});

describe("a time window", () => {
  it("is read in square brackets between a name and its arguments", () => {
    const { tree, diagnostics } = read("ALWAYS[0, 10](rate < 5)");
    expect(diagnostics).toEqual([]);
    expect(tree).toMatchObject({
      kind: "call",
      callee: "ALWAYS",
      window: { from: 6, to: 13, closed: true },
    });
    expect(tree?.kind === "call" ? windowOf(tree) : null).toEqual({
      from: 0,
      to: 10,
    });
  });

  it("is none where a call writes no brackets, or bounds that are no numbers", () => {
    const whole = read("ALWAYS(rate < 5)").tree;
    expect(whole?.kind === "call" ? windowOf(whole) : undefined).toBeNull();
    const named = read("ALWAYS[rate, 10](rate < 5)").tree;
    expect(named?.kind === "call" ? windowOf(named) : undefined).toBeNull();
  });

  it("is waited for while it is being typed", () => {
    for (const text of ["ALWAYS[", "ALWAYS[0", "ALWAYS[0,", "ALWAYS[0, 10"]) {
      expect(
        read(text).diagnostics.map((diagnostic) => diagnostic.severity),
        text,
      ).not.toContain("error");
    }
    expect(messages("ALWAYS[0, 10]")).toEqual([
      'Expected "(" after the window.',
    ]);
  });
});

describe("a text that does not parse", () => {
  it("is read on past a missing operand, and called unfinished where more typing can finish it", () => {
    const trailing = read("rate + ");
    expect(trailing.diagnostics).toMatchObject([{ severity: "incomplete" }]);
    expect(trailing.tree).toMatchObject({
      kind: "binary",
      right: { kind: "missing" },
    });
    expect(trailing.formatted).toBeNull();
    expect(read("MAX(rate, )").diagnostics).toMatchObject([
      { severity: "incomplete", message: "Expected a value." },
    ]);
    expect(read("Queue.").diagnostics).toMatchObject([
      { severity: "incomplete", message: "Expected a name after the dot." },
    ]);
    expect(read("rate + * 2").diagnostics).toMatchObject([
      { severity: "error", message: 'Expected a value, found "*".' },
    ]);
    expect(messages("rate rate")).toEqual([
      'Expected an operator before "rate".',
    ]);
  });

  it.each(["\n", "\r\n", " "])(
    "ends a quoted name at a line break: %j",
    (lineBreak) => {
      expect(messages(`"Waiting${lineBreak}room".count`)).toContain(
        'A quoted name needs a closing ".',
      );
    },
  );

  it("does not read what the language has no form for", () => {
    for (const text of [
      "rate > 1 => rate > 0",
      "AND(rate > 1, rate > 2)",
      "let double = rate * 2 in double > 1",
    ]) {
      expect(read(text).diagnostics, text).toContainEqual(
        expect.objectContaining({ severity: "error" }),
      );
    }
  });
});
