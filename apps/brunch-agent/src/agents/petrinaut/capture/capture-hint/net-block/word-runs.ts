interface RunNode {
  readonly next: Map<string, number>;
  /** The patterns that end here. */
  readonly ends: number[];
  /** The longest proper suffix of this node's words that is also a node. */
  fallback: number;
  /** The nearest node along the fallbacks where a pattern ends, or -1. */
  endsBelow: number;
}

/**
 * Which patterns' words appear, in order and together, in any of `texts`
 * (`found`, by pattern), and which texts hold any pattern (`holding`, by
 * text). A pattern with no words appears nowhere. One pass over the patterns
 * and one over the texts, whatever their number (Aho–Corasick, over words
 * rather than characters).
 */
export const wordRunsFound = (
  patterns: readonly (readonly string[])[],
  texts: readonly (readonly string[])[],
): { found: boolean[]; holding: boolean[] } => {
  const nodes: RunNode[] = [
    { next: new Map(), ends: [], fallback: 0, endsBelow: -1 },
  ];
  const nodeAt = (index: number): RunNode => {
    const node = nodes[index];
    if (node === undefined) throw new Error(`No word-run node ${index}.`);
    return node;
  };
  for (const [patternIndex, words] of patterns.entries()) {
    if (words.length === 0) continue;
    let current = 0;
    for (const word of words) {
      const node = nodeAt(current);
      let next = node.next.get(word);
      if (next === undefined) {
        next = nodes.length;
        nodes.push({ next: new Map(), ends: [], fallback: 0, endsBelow: -1 });
        node.next.set(word, next);
      }
      current = next;
    }
    nodeAt(current).ends.push(patternIndex);
  }

  /** The node reached from `from` on `word`, falling back as needed. */
  const step = (from: number, word: string): number => {
    let current = from;
    for (;;) {
      const next = nodeAt(current).next.get(word);
      if (next !== undefined) return next;
      if (current === 0) return 0;
      current = nodeAt(current).fallback;
    }
  };

  // Breadth first, so every node's fallback is set before its children's;
  // the root's children fall back to the root.
  const queue = [...nodeAt(0).next.values()];
  for (let head = 0; head < queue.length; head++) {
    const index = queue[head] ?? 0;
    const node = nodeAt(index);
    const fallback = nodeAt(node.fallback);
    node.endsBelow =
      fallback.ends.length > 0 ? node.fallback : fallback.endsBelow;
    for (const [word, child] of node.next) {
      nodeAt(child).fallback = step(node.fallback, word);
      queue.push(child);
    }
  }
  const found = patterns.map(() => false);
  const holding = texts.map(() => false);
  const reported = new Set<number>();
  for (const [textIndex, words] of texts.entries()) {
    let current = 0;
    for (const word of words) {
      current = step(current, word);
      const node = nodeAt(current);
      if (node.ends.length > 0 || node.endsBelow !== -1)
        holding[textIndex] = true;
      for (
        let index = current;
        index > 0 && !reported.has(index);
        index = nodeAt(index).endsBelow
      ) {
        reported.add(index);
        for (const pattern of nodeAt(index).ends) found[pattern] = true;
      }
    }
  }
  return { found, holding };
};
