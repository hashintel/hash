import { describe, expect, it } from "vitest";

import { verdictSentence, wordConstraintVerdict } from "./constraint-verdict";

import type { ConstraintRunResult } from "@hashintel/petrinaut-core";

const monitored = (
  holds: boolean | null,
  at: number | null,
  approximate = false,
): ConstraintRunResult => ({
  status: "monitored",
  verdict: {
    holds,
    at,
    margin: { lo: Number.NEGATIVE_INFINITY, hi: Number.POSITIVE_INFINITY },
  },
  approximate,
});

const running = { clock: "time", runEnded: false } as const;

describe("wordConstraintVerdict", () => {
  it("says whether the constraint holds on the run", () => {
    expect(wordConstraintVerdict(monitored(true, null), running)).toEqual({
      state: "holds",
      lead: "Holds",
      rest: "on this run",
    });
    expect(wordConstraintVerdict(monitored(false, null), running)).toEqual({
      state: "fails",
      lead: "Does not hold",
      rest: "on this run",
    });
  });

  it("gives the first instant that settled it, on the clock of the run", () => {
    expect(
      verdictSentence(wordConstraintVerdict(monitored(false, 15.3), running)),
    ).toBe("Does not hold on this run, first at 15.300 seconds");
    expect(
      verdictSentence(
        wordConstraintVerdict(monitored(true, 4), {
          clock: "steps",
          runEnded: false,
        }),
      ),
    ).toBe("Holds on this run, first at step 4");
  });

  it("tells a run that goes on from one that ended without settling it", () => {
    expect(
      verdictSentence(wordConstraintVerdict(monitored(null, null), running)),
    ).toBe("Not settled yet on this run");
    expect(
      wordConstraintVerdict(monitored(null, null), {
        clock: "time",
        runEnded: true,
      }),
    ).toEqual({
      state: "open",
      lead: "Not settled",
      rest: "by the end of this run",
    });
  });

  it("gives the reason of a constraint the run does not judge", () => {
    expect(
      verdictSentence(
        wordConstraintVerdict(
          {
            status: "unjudged",
            code: "not-compiled",
            reason: "The constraint is not a condition.",
          },
          running,
        ),
      ),
    ).toBe("Not judged on this run. The constraint is not a condition.");
  });

  it("tells a simulation that judges no constraint from a run that cannot judge one", () => {
    expect(
      verdictSentence(
        wordConstraintVerdict(
          {
            status: "unjudged",
            code: "simulator",
            reason: "JS fixed step judges constraints on a single run only.",
          },
          running,
        ),
      ),
    ).toBe(
      "Not judged by this simulation. JS fixed step judges constraints on a single run only.",
    );
  });

  it("says where a verdict is that of the run as it was observed", () => {
    expect(
      wordConstraintVerdict(monitored(true, null, true), running).rest,
    ).toBe(
      "on this run. Approximate: a value it reads changes between two events of the run.",
    );
  });
});
