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

  it("writes a `!` in parentheses where NOT would take more than it did", () => {
    expect(read("!a + b").formatted).toBe("(NOT a) + b");
    expect(read("a + !b < c").formatted).toBe("a + (NOT b) < c");
    expect(read("-!a").formatted).toBe("-(NOT a)");
    expect(read("!a < 5").formatted).toBe("(NOT a) < 5");
    // Where both spellings read the same, the text has no parenthesis more.
    expect(read("!a && !b").formatted).toBe("NOT a AND NOT b");
    expect(read("!(a + b) || c").formatted).toBe("NOT (a + b) OR c");
    expect(read("not a + b < c").formatted).toBe("NOT a + b < c");
  });

  it("reads a text it wrote as the tree it wrote it from", () => {
    const prefixes = ["", "!", "not ", "-", "!-", "-!", "not !", "!!"];
    const operators = ["+", "*", "^", "<", "and", "or"];
    let written = 0;
    for (const first of prefixes) {
      for (const second of prefixes) {
        for (const third of prefixes) {
          for (const left of operators) {
            for (const right of operators) {
              const text = `${first}a ${left} ${second}b ${right} ${third}c`;
              const { tree, formatted } = read(text);
              if (formatted !== null) {
                written += 1;
                expect(binding(formatted), text).toBe(grouped(tree!));
              }
            }
          }
        }
      }
    }
    expect(written).toBeGreaterThan(10_000);
  });

  it("takes one operator in a comparison, and reports a second one", () => {
    expect(read("0 < rate < 10").diagnostics).toEqual([
      {
        severity: "error",
        message:
          "A comparison has two sides. For a range, write two with AND between them, as in 0 < rate AND rate < 10.",
        from: 9,
        to: 10,
      },
    ]);
    expect(messages("a = b = c")).toHaveLength(1);
    expect(messages("not a < b <> c")).toHaveLength(1);
    expect(messages("a < b < c < d")).toHaveLength(2);
    for (const text of [
      "0 < rate and rate < 10",
      "(a < b) = (c < d)",
      "a + b < c * d",
      "a < b or c < d and e = f",
    ]) {
      expect(messages(text), text).toEqual([]);
    }
  });

  it("refuses a number too large for a double", () => {
    expect(read("rate * 1e999")).toMatchObject({
      tree: { kind: "binary", right: { kind: "missing", from: 7, to: 12 } },
      diagnostics: [
        {
          severity: "error",
          message: "A number goes up to about 1.8e308, and this one is larger.",
          from: 7,
          to: 12,
        },
      ],
      formatted: null,
    });
    expect(read("1.7e308").formatted).toBe("1.7e+308");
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

  it("reads a text of 250 tokens, and gives a longer one no tree and one diagnostic", () => {
    const sum = Array.from({ length: 125 }, () => "1").join(" + ");
    expect(tokenizeExpression(`-${sum}`)).toHaveLength(250);
    expect(read(`-${sum}`).diagnostics).toEqual([]);
    const longer = `- -${sum}`;
    expect(read(longer)).toEqual({
      tree: null,
      diagnostics: [
        {
          severity: "error",
          message: "This expression is too long to check.",
          from: 0,
          to: longer.length,
        },
      ],
      formatted: null,
    });
  });

  it("gives a text of more than 250 characters the language has no use for one diagnostic", () => {
    expect(read("#".repeat(250)).diagnostics).toHaveLength(250);
    const longer = "#".repeat(251);
    expect(read(longer)).toEqual({
      tree: null,
      diagnostics: [
        {
          severity: "error",
          message: "This expression is too long to check.",
          from: 0,
          to: longer.length,
        },
      ],
      formatted: null,
    });
  });

  it("reads a text that nests 32 levels, and gives a deeper one no tree and one diagnostic", () => {
    const nested = (levels: number) =>
      `${"(".repeat(levels)}1 + 2 * 3 ^ 4${")".repeat(levels)}`;
    expect(
      read(nested(29)).diagnostics,
      "the right side of each of the three operators is one level deeper",
    ).toEqual([]);
    const deeper = nested(30);
    expect(read(deeper)).toEqual({
      tree: null,
      diagnostics: [
        {
          severity: "error",
          message: "This expression is nested too deeply to check.",
          from: 0,
          to: deeper.length,
        },
      ],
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

describe("a text", () => {
  it("is read between single quotes, with what the quotes hold as its value", () => {
    const text = ".kind = 'walk in'";
    const tokens = tokenizeExpression(text);
    expect(tokens.map(({ kind, text: written }) => [kind, written])).toEqual([
      ["operator", "."],
      ["name", "kind"],
      ["operator", "="],
      ["text", "'walk in'"],
    ]);
    expect(parseExpression(tokens, text.length)).toMatchObject({
      tree: {
        kind: "binary",
        operator: "=",
        right: { kind: "text", value: "walk in", from: 8, to: 17 },
      },
      diagnostics: [],
    });
  });

  it("holds a double quote, and a single one written twice", () => {
    expect(read("'it''s new'").tree).toMatchObject({
      kind: "text",
      value: "it's new",
      from: 0,
      to: 11,
    });
    expect(read("''").tree).toMatchObject({ kind: "text", value: "" });

    const text = `'5" pipe' = "Driver's seat"`;
    expect(
      parseExpression(tokenizeExpression(text), text.length),
    ).toMatchObject({
      tree: {
        left: { kind: "text", value: '5" pipe' },
        right: { kind: "reference", name: "Driver's seat" },
      },
      diagnostics: [],
    });
  });

  it.each(["'walk in", "'walk\nin'"])(
    "needs its closing quote on the line it starts on: %j",
    (text) => {
      expect(
        parseExpression(tokenizeExpression(text), text.length).diagnostics,
      ).toMatchObject([{ message: "A text needs a closing '.", from: 0 }]);
    },
  );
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

  it("reports a character it cannot read once, and reads the text as if it were not there", () => {
    expect(read("MAX(#, rate)")).toMatchObject({
      tree: {
        kind: "call",
        closed: true,
        args: [
          { kind: "missing", from: 4, to: 5 },
          { kind: "reference", name: "rate" },
        ],
      },
      diagnostics: [
        {
          severity: "error",
          message: '"#" is not part of an expression.',
          from: 4,
          to: 5,
        },
      ],
    });
    expect(read("MAX(a + # 2, b)")).toMatchObject({
      tree: {
        closed: true,
        args: [
          { kind: "binary", right: { kind: "number", value: 2 } },
          { kind: "reference", name: "b" },
        ],
      },
      diagnostics: [{ message: '"#" is not part of an expression.' }],
    });
    expect(messages("rate + #")).toEqual(['"#" is not part of an expression.']);
    expect(messages("rate # + 2")).toEqual([
      '"#" is not part of an expression.',
    ]);
    // A value that lacks beside the character is still reported.
    expect(messages("MAX(#, , rate)")).toEqual([
      '"#" is not part of an expression.',
      "Expected a value.",
    ]);
    expect(read("#")).toMatchObject({
      tree: null,
      diagnostics: [{ message: '"#" is not part of an expression.' }],
    });
  });

  it("goes on at the next comma of a list after what has no place in it", () => {
    expect(read("MAX(a b, c)")).toMatchObject({
      tree: {
        kind: "call",
        closed: true,
        args: [{ name: "a" }, { name: "c" }],
      },
      diagnostics: [{ message: 'Expected an operator before "b".' }],
    });
    // What a parenthesis opens there is passed over with it.
    expect(read("MAX(a b(c, d), e)").tree).toMatchObject({
      closed: true,
      args: [{ name: "a" }, { name: "e" }],
    });
    expect(read("(a b) + c")).toMatchObject({
      tree: { kind: "binary", left: { kind: "group" }, right: { name: "c" } },
      diagnostics: [{ message: 'Expected an operator before "b".' }],
    });
    expect(read("ALWAYS[0 1, 10](a < b)").tree).toMatchObject({
      window: { closed: true, bounds: [{ value: 0 }, { value: 10 }] },
      closed: true,
    });
    // A parenthesis left open does not take what closes the list around it.
    expect(read("ALWAYS[0, (1 2](a < b)").tree).toMatchObject({
      window: { closed: true },
      closed: true,
      args: [{ kind: "binary", operator: "<" }],
    });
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
