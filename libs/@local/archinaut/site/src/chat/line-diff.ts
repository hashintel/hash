/**
 * A proposal's change as the author reviews it: the lines removed and
 * added, by longest common subsequence, cut into hunks with a few lines of
 * context. Docs pages are short; a file too large for the table shows as
 * one hunk that replaces everything.
 */

export interface DiffLine {
  kind: "same" | "removed" | "added";
  text: string;
  /** 1-based, in the file before (`same`, `removed`) or after (`added`). */
  line: number;
}

export interface Hunk {
  lines: DiffLine[];
}

const maximumCells = 4_000_000;

const linesOf = (text: string): string[] => {
  const lines = text.split("\n");
  return lines.at(-1) === "" ? lines.slice(0, -1) : lines;
};

export const diffLines = (before: string, after: string): DiffLine[] => {
  const left = linesOf(before);
  const right = linesOf(after);
  if (left.length * right.length > maximumCells) {
    return [
      ...left.map((text, index) => ({
        kind: "removed" as const,
        text,
        line: index + 1,
      })),
      ...right.map((text, index) => ({
        kind: "added" as const,
        text,
        line: index + 1,
      })),
    ];
  }
  // lengths[i][j]: the common subsequence of left[i..] and right[j..].
  const width = right.length + 1;
  const lengths = new Uint32Array((left.length + 1) * width);
  for (let i = left.length - 1; i >= 0; i--) {
    for (let j = right.length - 1; j >= 0; j--) {
      lengths[i * width + j] =
        left[i] === right[j]
          ? (lengths[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(
              lengths[(i + 1) * width + j] ?? 0,
              lengths[i * width + j + 1] ?? 0,
            );
    }
  }
  const lines: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      lines.push({ kind: "same", text: left[i] ?? "", line: i + 1 });
      i++;
      j++;
    } else if (
      i < left.length &&
      (j === right.length ||
        (lengths[(i + 1) * width + j] ?? 0) >=
          (lengths[i * width + j + 1] ?? 0))
    ) {
      // Removals first on a tie, as a unified diff reads.
      lines.push({ kind: "removed", text: left[i] ?? "", line: i + 1 });
      i++;
    } else {
      lines.push({ kind: "added", text: right[j] ?? "", line: j + 1 });
      j++;
    }
  }
  return lines;
};

/** The changed lines with `context` unchanged lines around each run. */
export const hunksOf = (lines: DiffLine[], context = 2): Hunk[] => {
  const keep = lines.map(() => false);
  lines.forEach((line, index) => {
    if (line.kind !== "same") {
      for (
        let at = Math.max(0, index - context);
        at <= Math.min(lines.length - 1, index + context);
        at++
      ) {
        keep[at] = true;
      }
    }
  });
  const hunks: Hunk[] = [];
  let current: DiffLine[] = [];
  lines.forEach((line, index) => {
    if (keep[index]) {
      current.push(line);
    } else if (current.length > 0) {
      hunks.push({ lines: current });
      current = [];
    }
  });
  if (current.length > 0) {
    hunks.push({ lines: current });
  }
  return hunks;
};
