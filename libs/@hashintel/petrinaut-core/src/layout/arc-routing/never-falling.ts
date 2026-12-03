/**
 * The values closest to the given ones that never fall from one to the next.
 * Each run of values that would fall is replaced by its mean, which changes
 * the values by the least in total.
 */
export const neverFalling = (values: readonly number[]): number[] => {
  const blocks: { sum: number; count: number }[] = [];
  for (const value of values) {
    let block = { sum: value, count: 1 };
    let before = blocks.at(-1);
    // A block with a higher mean than the one after it joins that one.
    // Compared as products, so no mean is divided out on the way.
    while (before && before.sum * block.count > block.sum * before.count) {
      block = {
        sum: before.sum + block.sum,
        count: before.count + block.count,
      };
      blocks.pop();
      before = blocks.at(-1);
    }
    blocks.push(block);
  }
  return blocks.flatMap(({ sum, count }) =>
    Array.from({ length: count }, () => sum / count),
  );
};
