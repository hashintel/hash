/** Which metrics of a model can never be read to the end, and the chain that shows it. */

/** Who reads whom among the metrics of a model. */
export type MetricChains = {
  /**
   * The chain of metrics from `self` through `start` back to one already on
   * it: the proof that reading `start` never ends. Null where it does end.
   * `self` is the metric whose text reads `start`, where a metric does.
   */
  chainFrom: (start: string, self: string | undefined) => string[] | null;
};

/** A metric on the way down, and which of its reads comes next. */
type Step = { name: string; reads: readonly string[]; next: number };

/**
 * The chains among the metrics named, where `readsOf` gives the metrics a
 * metric's text reads.
 *
 * Every metric is walked once, on the first chain asked for, however many
 * chains are asked for after: the work grows with the number of metrics and
 * of reads between them. A walk keeps its own list of the metrics it is on,
 * so a long chain is no deeper a call than a short one.
 */
export const metricChains = (
  names: readonly string[],
  readsOf: (name: string) => readonly string[],
): MetricChains => {
  const readsByName = new Map<string, readonly string[]>();
  /** The metrics a metric reads, each once. */
  const readsOnce = (name: string): readonly string[] => {
    let reads = readsByName.get(name);
    if (!reads) {
      reads = [...new Set(readsOf(name))];
      readsByName.set(name, reads);
    }
    return reads;
  };
  const stepOn = (name: string): Step => ({
    name,
    reads: readsOnce(name),
    next: 0,
  });

  /**
   * For each metric whose reading never ends, the metric it reads that keeps
   * it from ending: one on a circle of reads, or one that leads to a circle.
   */
  const findEndless = (): Map<string, string> => {
    const endless = new Map<string, string>();
    const walked = new Set<string>();
    const onPath = new Set<string>();
    for (const root of names) {
      if (walked.has(root)) {
        continue;
      }
      const path = [stepOn(root)];
      onPath.add(root);
      while (path.length > 0) {
        const step = path.at(-1)!;
        const read = step.reads[step.next];
        if (read === undefined || endless.has(step.name)) {
          path.pop();
          onPath.delete(step.name);
          walked.add(step.name);
          const reader = path.at(-1);
          if (reader && endless.has(step.name)) {
            endless.set(reader.name, step.name);
          }
          continue;
        }
        step.next += 1;
        if (onPath.has(read) || endless.has(read)) {
          endless.set(step.name, read);
        } else if (!walked.has(read)) {
          onPath.add(read);
          path.push(stepOn(read));
        }
      }
    }
    return endless;
  };
  let endless: Map<string, string> | undefined;

  /** For each metric, the metrics known not to lead to it. */
  const awayFrom = new Map<string, Set<string>>();
  /**
   * The reads that lead from `start` to `target`, `start` first, or null
   * where none does. Asked only of a metric whose reading ends, so no read
   * on the way comes back to a metric before it.
   */
  const pathTo = (start: string, target: string): string[] | null => {
    let away = awayFrom.get(target);
    if (!away) {
      away = new Set();
      awayFrom.set(target, away);
    }
    if (away.has(start)) {
      return null;
    }
    const path = [stepOn(start)];
    while (path.length > 0) {
      const step = path.at(-1)!;
      const read = step.reads[step.next];
      if (read === undefined) {
        away.add(step.name);
        path.pop();
        continue;
      }
      step.next += 1;
      if (read === target) {
        return [...path.map(({ name }) => name), target];
      }
      if (!away.has(read)) {
        path.push(stepOn(read));
      }
    }
    return null;
  };

  return {
    chainFrom: (start, self) => {
      endless ??= findEndless();
      if (endless.has(start)) {
        const chain = self === undefined ? [] : [self];
        const seen = new Set(chain);
        let name: string | undefined = start;
        while (name !== undefined) {
          chain.push(name);
          if (seen.has(name)) {
            break;
          }
          seen.add(name);
          name = endless.get(name);
        }
        return chain;
      }
      // Where `self` reads `start` among the reads given, a way back from
      // `start` to `self` is a circle, and `start` would be on it above.
      if (self === undefined || readsOnce(self).includes(start)) {
        return null;
      }
      const back = pathTo(start, self);
      return back && [self, ...back];
    },
  };
};
