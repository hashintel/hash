import { describe, expect, test } from "vitest";

import { packRun, reduceRun } from "./stored-experiment-run";
import { parseStoredRunMetadata } from "./stored-run-metadata";

import type { RunSource } from "./experiment-run-source";

const source: RunSource = {
  id: "experiment-1",
  name: "Queue study",
  clock: "time",
  dt: 0.1,
  maxTime: 10,
  runCount: 2,
  metricSpecs: [],
  metricFrames: [],
  parameterAxes: [],
  sweep: null,
};

describe("parseStoredRunMetadata", () => {
  test("reads a packed copy from the metadata it sits in", () => {
    const run = packRun(reduceRun(source));
    expect(
      parseStoredRunMetadata({
        documentRevision: { before: "r1" },
        run,
      }),
    ).toEqual({ run });
  });

  test.each(["too-large", "no-record", "failed"])(
    "reads why the copy was left out (%s)",
    (runOmitted) => {
      expect(
        parseStoredRunMetadata({ documentRevision: {}, runOmitted }),
      ).toEqual({ runOmitted });
    },
  );

  test("reads a copy in another format, an unknown reason or no stored-run field as unavailable", () => {
    expect(
      parseStoredRunMetadata({ run: { format: "brunch.petrinaut-run/2" } }),
    ).toBeUndefined();
    expect(parseStoredRunMetadata({ run: "copy" })).toBeUndefined();
    expect(parseStoredRunMetadata({ runOmitted: "lost" })).toBeUndefined();
    expect(parseStoredRunMetadata({ documentRevision: {} })).toBeUndefined();
    expect(parseStoredRunMetadata(undefined)).toBeUndefined();
  });
});
