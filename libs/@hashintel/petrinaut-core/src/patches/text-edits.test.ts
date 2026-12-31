import { describe, expect, it } from "vitest";

import {
  applyTextEdits,
  diffTexts,
  invertTextEdits,
  moveTextEdits,
} from "./text-edits";

/** Numbers that look random and are the same on every run. */
const seeded = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
};

const letters = ["a", "b", " ", "\n", "😀", "😁"];
const randomText = (random: (below: number) => number, length: number) =>
  Array.from({ length }, () => letters[random(letters.length)]).join("");

/** Half of a character that takes two code units, without the other half. */
const halfCharacter =
  /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** The fewest characters to remove and insert, found the slow way. */
const fewestSteps = (before: string, after: string): number => {
  const inserted = Array.from(after);
  let row = inserted.map((_, index) => index + 1);
  row.unshift(0);
  for (const [index, character] of Array.from(before).entries()) {
    const next = [index + 1];
    for (const [at, other] of inserted.entries()) {
      next.push(
        character === other ? row[at]! : 1 + Math.min(row[at + 1]!, next[at]!),
      );
    }
    row = next;
  }
  return row.at(-1)!;
};

describe("diffTexts", () => {
  it("gives the ranges that differ, and nothing for one text", () => {
    expect(diffTexts("return rate;", "return rate;")).toEqual([]);
    expect(diffTexts("return 2;", "return 25;")).toEqual([
      { index: 8, removed: "", inserted: "5" },
    ]);
    expect(
      diffTexts("const a = 1;\nreturn a;", "const a = 2;\nreturn;"),
    ).toEqual([
      { index: 10, removed: "1", inserted: "2" },
      { index: 19, removed: " a", inserted: "" },
    ]);
  });

  it("never cuts a character in two", () => {
    // 😀 and 😁 start with the same code unit, and 😀 and 🨀 end with the same.
    expect(diffTexts("a😀b", "a😁b")).toEqual([
      { index: 1, removed: "😀", inserted: "😁" },
    ]);
    expect(diffTexts("a😀b", "a🨀b")).toEqual([
      { index: 1, removed: "😀", inserted: "🨀" },
    ]);
  });

  it("gives one edit for two texts with little in common", () => {
    const before = "ab".repeat(2000);
    const after = "cd".repeat(3000);

    expect(diffTexts(`(${before})`, `(${after})`)).toEqual([
      { index: 1, removed: before, inserted: after },
    ]);
  });

  it("finds the fewest edits between random texts, which make and undo each other", () => {
    const random = seeded(7);
    for (let round = 0; round < 2000; round++) {
      const before = randomText(random, random(12));
      const after = randomText(random, random(12));
      const edits = diffTexts(before, after);

      expect(applyTextEdits(before, edits)).toBe(after);
      expect(applyTextEdits(after, invertTextEdits(edits))).toBe(before);
      expect(invertTextEdits(invertTextEdits(edits))).toEqual(edits);
      expect(
        Array.from(edits.map((edit) => edit.removed + edit.inserted).join(""))
          .length,
      ).toBe(fewestSteps(before, after));
      for (const { removed, inserted } of edits) {
        expect(removed).not.toMatch(halfCharacter);
        expect(inserted).not.toMatch(halfCharacter);
      }
    }
  });
});

describe("applyTextEdits", () => {
  it("refuses a text that does not hold what the edits remove", () => {
    const edits = diffTexts("return 2;", "return 3;");

    expect(applyTextEdits("return 7;", edits)).toBeNull();
    expect(applyTextEdits("", edits)).toBeNull();
    expect(
      applyTextEdits("ab", [{ index: 3, removed: "", inserted: "c" }]),
    ).toBeNull();
  });
});

describe("moveTextEdits", () => {
  const madeOn = "const a = 1;\nreturn a;";
  const undo = [{ index: 10, removed: "1", inserted: "0" }];

  it("moves an edit with what others typed before it", () => {
    const text = `// rate\n${madeOn} // done`;

    expect(moveTextEdits(undo, madeOn, text)).toEqual([
      { index: 18, removed: "1", inserted: "0" },
    ]);
  });

  it("gives nothing when others changed the same characters", () => {
    expect(moveTextEdits(undo, madeOn, "const a = 7;\nreturn a;")).toBeNull();
    expect(
      moveTextEdits(
        [{ index: 13, removed: "return", inserted: "" }],
        madeOn,
        "const a = 1;\nre-turn a;",
      ),
    ).toBeNull();
  });

  it("puts back a text between what others left of its surroundings", () => {
    const restore = [{ index: 12, removed: "", inserted: " // one" }];

    expect(moveTextEdits(restore, madeOn, "a = 1;\nreturn a;")).toEqual([
      { index: 6, removed: "", inserted: " // one" },
    ]);
    // What was on both sides of it is gone.
    expect(moveTextEdits(restore, madeOn, "const a;")).toBeNull();
    expect(moveTextEdits(restore, madeOn, "")).toBeNull();
  });

  it("puts nothing back into a text that others wrote anew", () => {
    const restore = [{ index: 0, removed: "", inserted: "// rate\n" }];

    expect(moveTextEdits(restore, madeOn, "1 / 2")).toBeNull();
    expect(moveTextEdits(restore, "", madeOn)).toBeNull();
    expect(moveTextEdits(restore, "", "")).toEqual(restore);
  });
});

describe("two people in one text, one of whom undoes everything", () => {
  /** The letters the other person types: each is typed once. */
  const isTheirs = (character: string) =>
    character >= "\u4e00" && character <= "\u9fff";

  it("loses no letter of the other, and leaves none of the first", () => {
    const random = seeded(11);
    const first = "return rate * 2 😀 + base / scale; // the first part\n";
    let undone = 0;
    let skipped = 0;
    for (let round = 0; round < 400; round++) {
      let text = first;
      let typed = 0;
      const mine: { undo: ReturnType<typeof diffTexts>; made: string }[] = [];
      for (let step = 0; step < 8; step++) {
        const characters = Array.from(text);
        const at = random(characters.length + 1);
        const before = characters.slice(0, at).join("");
        if (random(2) === 0) {
          // The other person adds letters, and removes none.
          const added = String.fromCharCode(0x4e00 + typed++);
          text = before + added + characters.slice(at).join("");
        } else {
          const kept = characters.slice(at);
          // An own edit removes nothing the other typed.
          const removed = kept
            .slice(0, random(3))
            .filter((character) => !isTheirs(character)).length;
          const removable = kept.slice(0, removed).some(isTheirs) ? 0 : removed;
          const made =
            before +
            randomText(random, random(4)) +
            kept.slice(removable).join("");
          mine.push({ undo: diffTexts(made, text), made });
          text = made;
        }
      }
      const theirs = Array.from(text).filter(isTheirs);
      let skippedHere = 0;
      for (const { undo, made } of mine.toReversed()) {
        const moved = moveTextEdits(undo, made, text);
        if (moved === null) {
          skippedHere++;
        } else {
          undone++;
          // What it removes is there: `null` would fail the checks below.
          text = applyTextEdits(text, moved)!;
        }
      }
      skipped += skippedHere;

      expect(Array.from(text).filter(isTheirs)).toEqual(theirs);
      if (skippedHere === 0) {
        expect(
          Array.from(text)
            .filter((letter) => !isTheirs(letter))
            .join(""),
        ).toBe(first);
      }
    }
    expect(undone / (undone + skipped)).toBeGreaterThan(0.9);
  });
});
