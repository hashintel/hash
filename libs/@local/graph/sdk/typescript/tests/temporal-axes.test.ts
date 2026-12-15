import { Result, pipe } from "effect";
import { describe, expect, test } from "vitest";

import { Program } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import {
  fullDecisionTimeTemporalAxes,
  timeInstantTemporalAxes,
} from "../src/temporal-axes.js";

describe("temporal axes", () => {
  test("timeInstantTemporalAxes compilation", () => {
    const compiled = pipe(
      Draft.program({ now: BigInt }, ($, { now }) =>
        $.query.entities(timeInstantTemporalAxes(now)).collect(),
      ),
      Result.map(Program.program),
      Result.flatMap(Program.compile),
      Result.getOrThrow,
    );

    expect(compiled).toContain("PinnedTransactionTimeTemporalAxes");
    expect(compiled).toContain("TransactionTime");
    expect(compiled).toContain("DecisionTime");
    expect(compiled).toContain("InclusiveTemporalBound");
    expect(compiled).toContain("QueryTemporalAxes");
    expect(compiled).not.toContain("UnboundedTemporalBound");
  });

  test("fullDecisionTimeTemporalAxes compilation", () => {
    const compiled = pipe(
      Draft.program({ now: BigInt }, ($, { now }) =>
        $.query.entities(fullDecisionTimeTemporalAxes(now)).collect(),
      ),
      Result.map(Program.program),
      Result.flatMap(Program.compile),
      Result.getOrThrow,
    );

    expect(compiled).toContain("PinnedTransactionTimeTemporalAxes");
    expect(compiled).toContain("TransactionTime");
    expect(compiled).toContain("DecisionTime");
    expect(compiled).toContain("UnboundedTemporalBound");
    expect(compiled).toContain("InclusiveTemporalBound");
    expect(compiled).toContain("FiniteTemporalBound");
    expect(compiled).toContain("QueryTemporalAxes");
  });
});
