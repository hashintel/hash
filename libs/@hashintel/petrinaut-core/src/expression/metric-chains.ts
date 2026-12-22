/** Which metrics of a model can never be read to the end, and the chain that shows it. */

/** The most names a chain gives. A longer chain is cut there. */
const maxChainNames = 10;

/** Metrics that each read the next. `cut` says the chain goes on past its last name. */
export type MetricChain = { names: string[]; cut: boolean };

export type MetricChains = {
  /**
   * The chain from `self` through `start` back to a metric already on it: the
   * proof that reading `start` never ends. Null where it does end. `self` is
   * the metric whose text reads `start`, where a metric does.
   */
  chainFrom: (start: string, self: string | undefined) => MetricChain | null;
};

/** A metric on the way down, and which of its reads comes next. */
type Step = { name: string; reads: readonly string[]; next: number };

/**
 * The chains among the metrics of a model, where `readsOf` gives the metrics
 * a metric's text reads.
 *
 * A chain walks only what its start reads, and each metric is walked once
 * however many chains are asked for: the work grows with the metrics reached
 * and the reads between them. A walk keeps its own list of the metrics it is
 * on, so a long chain is no deeper a call than a short one.
 */
export const metricChains = (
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
   * For each metric walked whose reading never ends, the metric it reads that
   * keeps it from ending: one on a circle of reads, or one that leads to a
   * circle.
   */
  const endless = new Map<string, string>();
  const walked = new Set<string>();
  /** Walks `root` and what it reads, leaving out what an earlier walk reached. */
  const walk = (root: string): void => {
    if (walked.has(root)) {
      return;
    }
    const onPath = new Set([root]);
    const path = [stepOn(root)];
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
  };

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
      walk(start);
      if (endless.has(start)) {
        const names = self === undefined ? [] : [self];
        for (
          let name: string | undefined = start;
          name !== undefined;
          name = endless.get(name)
        ) {
          if (names.length === maxChainNames) {
            return { names, cut: true };
          }
          const closes = names.includes(name);
          names.push(name);
          if (closes) {
            break;
          }
        }
        return { names, cut: false };
      }
      // Where `self` reads `start` among the reads given, a way back from
      // `start` to `self` is a circle, and `start` would be endless above.
      if (self === undefined || readsOnce(self).includes(start)) {
        return null;
      }
      const back = pathTo(start, self);
      return (
        back && {
          names: [self, ...back].slice(0, maxChainNames),
          cut: back.length >= maxChainNames,
        }
      );
    },
  };
};
