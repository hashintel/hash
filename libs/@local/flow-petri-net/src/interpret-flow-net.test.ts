import { describe, expect, it } from "vitest";

import {
  applyActualModeTransitionFiring,
  checkComposition,
  findFusionWithMember,
  getArcEndpoint,
  parseSDCPNFile,
  serializeSDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import {
  actionDefinitions,
  typedActionDefinitions as actions,
} from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";

import { compileFlowDefinition } from "./compile-flow-definition.js";
import {
  failedStepRunsPlaceKey,
  generateDonePortKey,
  generateInstanceKey,
  generateOutputValueKey,
  generatePendingPlaceKey,
  generateValuePlaceKey,
} from "./flow-net-keys.js";
import {
  flowNetPathKey,
  heldRoles,
  isSameFlowNetPath,
  startFlowNetRun,
} from "./interpret-flow-net.js";
import {
  fileFlowDefinition,
  forEachFlowDefinition,
  hardcodedFlowDefinitions,
  ifPathsFlowDefinition,
  sharedOutputFlowDefinition,
} from "./testing/flow-definitions.js";

import type { FlowNetMetadata } from "./flow-net-metadata.js";
import type {
  FlowNetHeldFiring,
  FlowNetHeldRole,
  FlowNetHeldTransition,
  FlowNetPath,
  FlowNetPlacedToken,
  FlowNetRun,
  FlowNetStepRun,
} from "./interpret-flow-net.js";
import type {
  ActualModeMarking,
  ArcEndpoint,
  SDCPN,
} from "@hashintel/petrinaut-core";
import type {
  ActionStepDefinition,
  FlowActionDefinitionId,
  FlowDefinition,
  StepDefinition,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";

const placeAt = (key: string): FlowNetPath => [toPetrinautId(key)];

const tokensAt = (run: FlowNetRun, path: FlowNetPath) =>
  run
    .marking()
    .filter((placed) => isSameFlowNetPath(placed.path, path))
    .map(({ token }) => token);

const endpointPath = (endpoint: ArcEndpoint): FlowNetPath =>
  endpoint.kind === "place"
    ? [endpoint.placeId]
    : [endpoint.componentInstanceId, endpoint.portPlaceId];

const flowOutputPath = (net: SDCPN, outputName: string) => {
  const endpoint = (net.metadata as FlowNetMetadata).flowOutputs[outputName];

  if (!endpoint) {
    throw new Error(`The net has no flow output "${outputName}"`);
  }

  return endpointPath(endpoint);
};

/** The action each action step of a definition runs, including steps inside `forEach` steps. */
const actionsByStepId = (flowDefinition: FlowDefinition) => {
  const byStepId = new Map<string, FlowActionDefinitionId>();

  const add = (steps: StepDefinition[]) => {
    for (const step of steps) {
      if (step.kind === "action") {
        byStepId.set(step.stepId, step.actionDefinitionId);
      } else {
        add(step.steps);
      }
    }
  };

  add(flowDefinition.steps);

  return byStepId;
};

const allStepIds = (steps: StepDefinition[]): string[] =>
  steps.flatMap((step) => [
    step.stepId,
    ...(step.kind === "for-each" ? allStepIds(step.steps) : []),
  ]);

const heldKey = (role: FlowNetHeldRole, { stepId, itemPath }: FlowNetStepRun) =>
  JSON.stringify([role, stepId, itemPath]);

/**
 * Fires what `decide` gives for the first (or last) held transition, until none is held. Taking the last runs later
 * items first.
 */
const runToEnd = (
  run: FlowNetRun,
  decide: (held: FlowNetHeldTransition) => FlowNetHeldFiring,
  { take = "first" }: { take?: "first" | "last" } = {},
) => {
  for (let fired = 0; ; fired++) {
    const held = run.held();
    const heldKeys = new Set(
      held.map(({ role, stepRun }) => heldKey(role, stepRun)),
    );

    for (const transition of held) {
      for (const role of heldRoles) {
        expect(run.isHeld(role, transition.stepRun)).toBe(
          heldKeys.has(heldKey(role, transition.stepRun)),
        );
      }
      expect(run.attemptInProgress(transition.stepRun)).toBe(
        transition.role === "succeedAttempt" ||
          transition.role === "failAttempt"
          ? transition.attempt
          : null,
      );
    }

    const next = take === "first" ? held[0] : held.at(-1);

    if (!next) {
      return;
    }

    if (fired > 100_000) {
      throw new Error("The run never ends");
    }

    run.fire(decide(next));
  }
};

/**
 * Starts every step held from starting, ends every attempt in success with all of its action's outputs, retries a
 * failed one, and gives every `forEach` step `itemCount` items.
 */
const succeedingEverything =
  (flowDefinition: FlowDefinition, { itemCount = 3 } = {}) =>
  (held: FlowNetHeldTransition): FlowNetHeldFiring => {
    const { stepRun } = held;

    switch (held.role) {
      case "startForEach":
        return { role: "startForEach", stepRun, itemCount };
      case "startStep":
        return { role: "startStep", stepRun };
      case "retryAttempt":
      case "giveUp":
        return { role: "retryAttempt", stepRun };
      case "succeedAttempt":
      case "failAttempt": {
        const actionDefinitionId = actionsByStepId(flowDefinition).get(
          stepRun.stepId,
        )!;

        return {
          role: "succeedAttempt",
          stepRun,
          outputNames: actionDefinitions[actionDefinitionId].outputs.map(
            ({ name }) => name,
          ),
        };
      }
    }
  };

/** The held transitions an attempt in progress enables. */
const attemptEnds = (
  stepRun: { stepId: string; itemPath: number[] },
  attempt: number,
) => [
  { role: "succeedAttempt", stepRun, attempt },
  { role: "failAttempt", stepRun, attempt },
];

/**
 * Checks each firing takes from the places its transition's standard arcs point at, reads from those its read arcs
 * point at, and puts a token where each output arc points: for a port fused with a place of the root net, that place.
 */
const expectFiringsFollowArcs = (net: SDCPN, run: FlowNetRun) => {
  const anchorKeys = new Map(
    (net.fusions ?? []).flatMap(({ members }) => {
      const anchor = members.find(({ kind }) => kind === "place");

      return members.flatMap((member) =>
        member.kind === "componentPort" && anchor?.kind === "place"
          ? [[flowNetPathKey(endpointPath(member)), anchor.placeId] as const]
          : [],
      );
    }),
  );

  for (const firing of run.firings) {
    const { transitionPath } = firing;

    expect(transitionPath.length).toBeLessThanOrEqual(2);

    const transitionId = transitionPath.at(-1);
    const instance =
      transitionPath.length === 2
        ? net.componentInstances?.find(({ id }) => id === transitionPath[0])
        : undefined;
    const transition = (
      instance
        ? net.components?.find(({ id }) => id === instance.component.id)
            ?.transitions
        : net.transitions
    )?.find(({ id }) => id === transitionId);

    if (!transition) {
      throw new Error(
        `Firing of unknown transition ${flowNetPathKey(transitionPath)}`,
      );
    }

    const pathKeyOf = (endpoint: ArcEndpoint) => {
      const key = flowNetPathKey(
        instance && endpoint.kind === "place"
          ? [instance.id, endpoint.placeId]
          : endpointPath(endpoint),
      );

      return anchorKeys.get(key) ?? key;
    };

    const arcsOfType = (type: "standard" | "read") =>
      transition.inputArcs
        .filter((arc) => arc.type === type)
        .map((arc) => pathKeyOf(getArcEndpoint(arc)))
        .sort();

    expect(
      firing.consumed.map(({ path }) => flowNetPathKey(path)).sort(),
    ).toEqual(arcsOfType("standard"));
    expect(firing.read.map(({ path }) => flowNetPathKey(path)).sort()).toEqual(
      arcsOfType("read"),
    );
    expect(firing.produced.map(({ path }) => flowNetPathKey(path))).toEqual(
      transition.outputArcs.map((arc) => pathKeyOf(getArcEndpoint(arc))),
    );

    /* A firing only takes tokens of its own item or an enclosing one, except an item's output that it collects. */
    for (const { token } of [...firing.consumed, ...firing.read]) {
      const itemPath =
        firing.role === "collectItem" && token.kind !== "accumulator"
          ? token.itemPath.slice(0, -1)
          : token.itemPath;

      expect(firing.stepRun.itemPath.slice(0, itemPath.length)).toEqual(
        itemPath,
      );
    }
  }
};

const countByPath = (placedTokens: readonly FlowNetPlacedToken[]) => {
  const counts: Record<string, number> = {};

  for (const { path } of placedTokens) {
    const key = flowNetPathKey(path);

    counts[key] = (counts[key] ?? 0) + 1;
  }

  return counts;
};

/**
 * Applies the run's firings with Petrinaut's Actual Mode code, from its initial marking: no firing may take a token
 * that isn't there, and the result must be the run's marking.
 */
const expectActualModeReplays = (run: FlowNetRun) => {
  let marking: ActualModeMarking = countByPath(run.initialMarking);

  for (const [index, firing] of run.firings.entries()) {
    marking = applyActualModeTransitionFiring(marking, {
      transitionId: flowNetPathKey(firing.transitionPath),
      input: countByPath(firing.consumed),
      output: countByPath(firing.produced),
      ts: new Date(index).toISOString(),
    });

    for (const [position, count] of Object.entries(marking)) {
      if (typeof count !== "number" || count < 0) {
        throw new Error(
          `Firing ${index} (${firing.role} of ${firing.stepRun.stepId}) left ${JSON.stringify(count)} tokens at ${position}`,
        );
      }
    }
  }

  expect(
    Object.fromEntries(
      Object.entries(marking).filter(([, count]) => count !== 0),
    ),
  ).toEqual(countByPath(run.marking()));
};

const leftoverKinds = (run: FlowNetRun) =>
  new Set(run.marking().map(({ token }) => token.kind));

describe("flow net paths", () => {
  const placeId = toPetrinautId("p.place");
  const instanceId = toPetrinautId(generateInstanceKey("a"));
  const otherPlaceId = toPetrinautId("p.otherPlace");

  it("tells a path apart from its prefix and from a path that differs after it", () => {
    expect(
      isSameFlowNetPath([instanceId, placeId], [instanceId, placeId]),
    ).toBe(true);
    expect(isSameFlowNetPath([instanceId], [instanceId, placeId])).toBe(false);
    expect(
      isSameFlowNetPath([instanceId, placeId], [instanceId, otherPlaceId]),
    ).toBe(false);
  });

  it("keys a path with the id Petrinaut's flattener gives the item", () => {
    expect(flowNetPathKey([placeId])).toBe(placeId);
    expect(flowNetPathKey([instanceId, placeId])).toBe(
      `${instanceId}::${placeId}`,
    );
  });

  it("keeps apart two steps' tokens in the places their action's subnet shares", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "get-two-files",
          name: "Get two files",
          description: "Get two files from one URL",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const first = step("first", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.url },
          });
          const second = step("second", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL again",
            inputs: { url: inputs.url },
          });

          return {
            outputs: {
              first: first.outputs.fileEntity,
              second: second.outputs.fileEntity,
            },
          };
        },
      ).flowDefinition,
    );
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    const attempts = run
      .marking()
      .filter(({ token }) => token.kind === "attempt")
      .map(({ path }) => path);

    expect(attempts).toHaveLength(2);

    const [firstAttempt, secondAttempt] = attempts as [
      FlowNetPath,
      FlowNetPath,
    ];

    expect(firstAttempt.at(-1)).toBe(secondAttempt.at(-1));
    expect(new Set([firstAttempt[0], secondAttempt[0]])).toEqual(
      new Set([
        toPetrinautId(generateInstanceKey("first")),
        toPetrinautId(generateInstanceKey("second")),
      ]),
    );
    expect(flowNetPathKey(firstAttempt)).not.toBe(
      flowNetPathKey(secondAttempt),
    );
    expect(tokensAt(run, firstAttempt)).toHaveLength(1);
    expect(tokensAt(run, secondAttempt)).toHaveLength(1);
  });
});

/** The hardcoded flows, and a test flow with an output that is both consumed and read, so a `copyOutput` runs. */
const flowDefinitionsThatRunToEnd = [
  ...hardcodedFlowDefinitions,
  ["sharedOutputFlowDefinition", sharedOutputFlowDefinition] as const,
];

describe("startFlowNetRun", () => {
  it("starts a step once its inputs are there, and holds its attempt's end", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });
    const stepRun = { stepId: "get", itemPath: [] };

    expect(run.firings.map(({ role }) => role)).toEqual([
      "startStep",
      "startAttempt",
    ]);
    expect(run.held()).toEqual(attemptEnds(stepRun, 1));

    /* Optional inputs nothing is connected to get a token marked absent, which start the action as `null`. */
    const [startStep, startAttempt] = run.firings;

    expect(run.attemptInputs(startAttempt!)).toEqual({
      stepRun,
      inputs: Object.fromEntries(
        actions.getFileFromUrl.inputs.map(({ name }) => [
          name,
          name === "url" ? { kind: "flowInput", inputName: "url" } : null,
        ]),
      ),
    });
    expect(() => run.attemptInputs(startStep!)).toThrow(
      "A startStep firing doesn't start an attempt",
    );
  });

  it("runs a net Petrinaut has loaded, whose ports took names that follow its rule", async () => {
    const compiled = await compileFlowDefinition(fileFlowDefinition);
    const imported = parseSDCPNFile(
      JSON.parse(
        serializeSDCPN({
          petriNetDefinition: compiled,
          title: fileFlowDefinition.name,
          format: "json",
        }),
      ),
    );

    if (!imported.ok) {
      throw new Error(imported.error);
    }

    const { title: _title, ...net } = imported.sdcpn;
    const portNames = (sdcpn: SDCPN) =>
      (sdcpn.components ?? []).flatMap(({ places }) =>
        places.filter(({ isPort }) => isPort).map(({ name }) => name),
      );

    /* The action's `url` input is a port named `Url` now: what the port carries is in the subnet's metadata. */
    expect(portNames(compiled)).toContain("url");
    expect(portNames(net)).toContain("Url");
    expect(portNames(net)).not.toContain("url");

    const endOf = (sdcpn: SDCPN) => {
      const run = startFlowNetRun(sdcpn, { flowInputNames: ["url"] });
      const [, startAttempt] = run.firings;
      const attemptInputs = run.attemptInputs(startAttempt!);

      runToEnd(run, succeedingEverything(fileFlowDefinition));

      return {
        attemptInputs,
        roles: run.firings.map(({ role }) => role),
        file: tokensAt(run, flowOutputPath(sdcpn, "file")),
      };
    };

    expect(endOf(net)).toEqual(endOf(compiled));
    expect(endOf(net).attemptInputs.inputs.url).toEqual({
      kind: "flowInput",
      inputName: "url",
    });
    expect(endOf(net).file).toHaveLength(1);
  });

  it("puts an action's output in the place its port is fused with, and a signal in its Done port", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    const firings = run.fire({
      role: "succeedAttempt",
      stepRun: { stepId: "get", itemPath: [] },
      outputNames: ["fileEntity"],
    });

    expect(firings.map(({ role }) => role)).toEqual(["succeedAttempt"]);
    expect(run.held()).toEqual([]);

    const fileOutput = flowOutputPath(net, "file");

    expect(fileOutput).toEqual(
      placeAt(
        generateValuePlaceKey(generateOutputValueKey("get", "fileEntity")),
      ),
    );
    expect(tokensAt(run, fileOutput)).toEqual([
      {
        kind: "value",
        present: true,
        ref: {
          kind: "stepOutput",
          stepId: "get",
          outputName: "fileEntity",
          itemPath: [],
        },
        itemPath: [],
      },
    ]);
    expect(
      tokensAt(run, [
        toPetrinautId(generateInstanceKey("get")),
        toPetrinautId(generateDonePortKey("getFileFromUrl")),
      ]),
    ).toEqual([{ kind: "signal", itemPath: [] }]);
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("retries a failed attempt, and records a step that gives up", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });
    const stepRun = { stepId: "get", itemPath: [] };

    run.fire({ role: "failAttempt", stepRun });

    expect(run.held()).toEqual([
      { role: "retryAttempt", stepRun, attempt: 1 },
      { role: "giveUp", stepRun, attempt: 1 },
    ]);

    run.fire({ role: "retryAttempt", stepRun });

    expect(run.held()).toEqual(attemptEnds(stepRun, 2));

    run.fire({ role: "failAttempt", stepRun });

    expect(
      run.fire({ role: "giveUp", stepRun }).map(({ role }) => role),
    ).toEqual(["giveUp"]);
    expect(run.held()).toEqual([]);
    expect(tokensAt(run, placeAt(failedStepRunsPlaceKey))).toEqual([
      { kind: "stepFailure", stepId: "get", itemPath: [] },
    ]);
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("records each item of a forEach step that gives up", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["urls"] });

    run.fire({
      role: "startForEach",
      stepRun: { stepId: "each", itemPath: [] },
      itemCount: 2,
    });

    for (const index of [1, 0]) {
      const stepRun = { stepId: "get", itemPath: [index] };

      run.fire({ role: "failAttempt", stepRun });

      expect(
        run.fire({ role: "giveUp", stepRun }).map(({ role }) => role),
      ).toEqual(["giveUp"]);
    }

    expect(run.held()).toEqual([]);
    expect(tokensAt(run, placeAt(failedStepRunsPlaceKey))).toEqual([
      { kind: "stepFailure", stepId: "get", itemPath: [1] },
      { kind: "stepFailure", stepId: "get", itemPath: [0] },
    ]);
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("refuses to fire a held transition that isn't enabled", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    expect(() =>
      run.fire({
        role: "succeedAttempt",
        stepRun: { stepId: "get", itemPath: [0] },
        outputNames: [],
      }),
    ).toThrow("has no attempt in progress");
    expect(() =>
      run.fire({
        role: "retryAttempt",
        stepRun: { stepId: "get", itemPath: [] },
      }),
    ).toThrow("has no failed attempt");
    expect(() =>
      run.fire({
        role: "startForEach",
        stepRun: { stepId: "get", itemPath: [] },
        itemCount: 1,
      }),
    ).toThrow("can't startForEach now");
  });

  it("runs a forEach step's items and collects their outputs", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["urls"] });

    expect(run.held()).toEqual([
      { role: "startForEach", stepRun: { stepId: "each", itemPath: [] } },
    ]);

    run.fire({
      role: "startForEach",
      stepRun: { stepId: "each", itemPath: [] },
      itemCount: 2,
    });

    expect(run.held()).toEqual([
      ...attemptEnds({ stepId: "get", itemPath: [0] }, 1),
      ...attemptEnds({ stepId: "get", itemPath: [1] }, 1),
    ]);

    for (const index of [1, 0]) {
      run.fire({
        role: "succeedAttempt",
        stepRun: { stepId: "get", itemPath: [index] },
        outputNames: ["fileEntity"],
      });
    }

    expect(
      run.firings
        .filter(({ stepRun }) => stepRun.stepId === "each")
        .map(({ role }) => role),
    ).toEqual([
      "startForEach",
      "startItem",
      "startItem",
      "startCollecting",
      "collectItem",
      "collectItem",
      "finishCollecting",
    ]);
    expect(tokensAt(run, flowOutputPath(net, "files"))).toEqual([
      {
        kind: "value",
        present: true,
        ref: { kind: "collected", forEachStepId: "each", itemPath: [] },
        itemPath: [],
      },
    ]);
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("finishes a forEach step with no items at once", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: ["urls"] });

    expect(
      run
        .fire({
          role: "startForEach",
          stepRun: { stepId: "each", itemPath: [] },
          itemCount: 0,
        })
        .map(({ role }) => role),
    ).toEqual(["startForEach", "startCollecting", "finishCollecting"]);
    expect(run.held()).toEqual([]);
  });

  it("doesn't start a forEach step while its array is missing", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const run = startFlowNetRun(net, { flowInputNames: [] });
    const each = { stepId: "each", itemPath: [] };

    expect(run.isHeld("startForEach", each)).toBe(false);
    expect(run.isPending(each)).toBe(true);
  });

  it("starts a forEach step over a constant array on its own", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "get-fixed-files",
          name: "Get fixed files",
          description: "Get a file from each of two fixed URLs",
          inputs: {},
        },
        ({ forEach }) => {
          const files = forEach(
            "each",
            constant("Text", ["https://a.test", "https://b.test"]),
            {
              description: "Retrieve each file",
              collectAs: "files",
              steps: (url, scope) =>
                scope.step("get", actions.getFileFromUrl, {
                  description: "Retrieve the file",
                  inputs: { url },
                }).outputs.fileEntity,
            },
          );

          return { outputs: { files } };
        },
      ).flowDefinition,
    );
    const run = startFlowNetRun(net, { flowInputNames: [] });
    const forEachRun = { stepId: "each", itemPath: [] };

    expect(
      run.firings
        .filter(({ stepRun }) => stepRun.stepId === "each")
        .map(({ role }) => role),
    ).toEqual(["startForEach", "startItem", "startItem", "startCollecting"]);
    expect(run.isHeld("startForEach", forEachRun)).toBe(false);
    expect(run.held()).toEqual([
      ...attemptEnds({ stepId: "get", itemPath: [0] }, 1),
      ...attemptEnds({ stepId: "get", itemPath: [1] }, 1),
    ]);
    expect(() =>
      run.fire({ role: "startForEach", stepRun: forEachRun, itemCount: 2 }),
    ).toThrow("can't startForEach now");
  });

  it("starts a step whose inputs read the same value", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "get-described-file",
          name: "Get described file",
          description: "Get a file, described by its URL",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const getFile = step("get", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.url, description: inputs.url },
          });

          return { outputs: { file: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );
    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    expect(run.firings.map(({ role }) => role)).toEqual([
      "startStep",
      "startAttempt",
    ]);

    const [startStep, startAttempt] = run.firings;

    /* One arc reads the value for both inputs: a transition can't reach a fused place twice. */
    expect(startStep?.read).toHaveLength(1);
    expect(run.attemptInputs(startAttempt!).inputs).toMatchObject({
      url: { kind: "flowInput", inputName: "url" },
      description: { kind: "flowInput", inputName: "url" },
    });
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("starts a step whose inputs read the same fused step output", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "get-summarized-file",
          name: "Get summarized file",
          description: "Get a file, described by a summary of its page",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const summarize = step("summarize", actions.getWebPageSummary, {
            description: "Summarize the page",
            inputs: { url: inputs.url },
          });
          const getFile = step("get", actions.getFileFromUrl, {
            description: "Retrieve the file, described by its page's summary",
            inputs: {
              url: inputs.url,
              description: summarize.outputs.summary,
              displayName: summarize.outputs.summary,
            },
          });

          return { outputs: { file: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );
    const summaryPlaceId = toPetrinautId(
      generateValuePlaceKey(generateOutputValueKey("summarize", "summary")),
    );

    expect(
      findFusionWithMember(net, { kind: "place", placeId: summaryPlaceId }),
    ).toBeDefined();
    expect(
      checkComposition(net).filter(({ severity }) => severity !== "info"),
    ).toEqual([]);

    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    const [succeedAttempt, startStep, startAttempt] = run.fire({
      role: "succeedAttempt",
      stepRun: { stepId: "summarize", itemPath: [] },
      outputNames: actions.getWebPageSummary.outputs.map(({ name }) => name),
    });

    expect(
      [succeedAttempt, startStep, startAttempt].map((firing) => firing?.role),
    ).toEqual(["succeedAttempt", "startStep", "startAttempt"]);
    expect(
      startStep?.read.filter(({ path }) =>
        isSameFlowNetPath(path, [summaryPlaceId]),
      ),
    ).toHaveLength(1);

    const summary = {
      kind: "stepOutput",
      stepId: "summarize",
      outputName: "summary",
    };

    expect(run.attemptInputs(startAttempt!).inputs).toMatchObject({
      description: summary,
      displayName: summary,
    });
    expectFiringsFollowArcs(net, run);
    expectActualModeReplays(run);
  });

  it("holds an action step's start, when told to wait for steps to start", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const run = startFlowNetRun(net, {
      flowInputNames: ["urls"],
      waitForStepStarts: true,
    });

    run.fire({
      role: "startForEach",
      stepRun: { stepId: "each", itemPath: [] },
      itemCount: 2,
    });

    expect(run.held()).toEqual([
      { role: "startStep", stepRun: { stepId: "get", itemPath: [0] } },
      { role: "startStep", stepRun: { stepId: "get", itemPath: [1] } },
    ]);

    expect(
      run
        .fire({
          role: "startStep",
          stepRun: { stepId: "get", itemPath: [1] },
        })
        .map(({ role, stepRun }) => [role, stepRun.itemPath]),
    ).toEqual([
      ["startStep", [1]],
      ["startAttempt", [1]],
    ]);
    expect(run.isPending({ stepId: "get", itemPath: [0] })).toBe(true);
    expect(run.held()).toEqual([
      ...attemptEnds({ stepId: "get", itemPath: [1] }, 1),
      { role: "startStep", stepRun: { stepId: "get", itemPath: [0] } },
    ]);
    expect(() =>
      run.fire({
        role: "startStep",
        stepRun: { stepId: "get", itemPath: [1] },
      }),
    ).toThrow("can't startStep now");
  });

  describe("steps that run after other steps", () => {
    const textInput = (name: string, array = false) => ({
      name,
      payloadKind: "Text" as const,
      array,
      required: true,
    });

    const getFileStep = (
      stepId: string,
      url: StepInputSource,
    ): ActionStepDefinition => ({
      kind: "action",
      stepId,
      actionDefinitionId: "getFileFromUrl",
      description: "",
      inputs: { url },
    });

    const inTurnFlowDefinition: FlowDefinition = {
      name: "Get a file twice, in turn",
      description: "",
      inputs: [textInput("url")],
      steps: [
        getFileStep("first", { kind: "flow-input", inputName: "url" }),
        {
          ...getFileStep("second", { kind: "flow-input", inputName: "url" }),
          runAfter: [{ stepId: "first" }],
        },
      ],
      outputs: [],
    };

    it("starts a step once each step it runs after has finished", async () => {
      const first = { stepId: "first", itemPath: [] };
      const second = { stepId: "second", itemPath: [] };
      const net = await compileFlowDefinition(inTurnFlowDefinition);
      const run = startFlowNetRun(net, { flowInputNames: ["url"] });

      expect(run.held()).toEqual(attemptEnds(first, 1));
      expect(run.isPending(second)).toBe(true);

      expect(
        run
          .fire({
            role: "succeedAttempt",
            stepRun: first,
            outputNames: ["fileEntity"],
          })
          .map(({ role, stepRun }) => [role, stepRun.stepId]),
      ).toEqual([
        ["succeedAttempt", "first"],
        ["startStep", "second"],
        ["startAttempt", "second"],
      ]);
      expectFiringsFollowArcs(net, run);
      expectActualModeReplays(run);
    });

    it("starts a step inside a forEach step once the step it runs after has finished for the same item", async () => {
      const net = await compileFlowDefinition({
        name: "Get each file twice, in turn",
        description: "",
        inputs: [textInput("urls", true)],
        steps: [
          {
            kind: "for-each",
            stepId: "each",
            description: "",
            over: { kind: "flow-input", inputName: "urls" },
            steps: [
              getFileStep("first", { kind: "item" }),
              {
                ...getFileStep("second", { kind: "item" }),
                runAfter: [{ stepId: "first" }],
              },
            ],
            collect: {
              stepId: "second",
              outputName: "fileEntity",
              as: "files",
            },
          },
        ],
        outputs: [],
      });
      const run = startFlowNetRun(net, { flowInputNames: ["urls"] });

      run.fire({
        role: "startForEach",
        stepRun: { stepId: "each", itemPath: [] },
        itemCount: 2,
      });

      expect(run.held()).toEqual([
        ...attemptEnds({ stepId: "first", itemPath: [0] }, 1),
        ...attemptEnds({ stepId: "first", itemPath: [1] }, 1),
      ]);

      run.fire({
        role: "succeedAttempt",
        stepRun: { stepId: "first", itemPath: [1] },
        outputNames: ["fileEntity"],
      });

      expect(run.isPending({ stepId: "second", itemPath: [0] })).toBe(true);
      expect(run.held()).toEqual([
        ...attemptEnds({ stepId: "first", itemPath: [0] }, 1),
        ...attemptEnds({ stepId: "second", itemPath: [1] }, 1),
      ]);
      expectFiringsFollowArcs(net, run);
      expectActualModeReplays(run);
    });

    it("starts a forEach step after an action, whichever outputs it produced", async () => {
      const net = await compileFlowDefinition({
        name: "Ask, then get files",
        description: "",
        inputs: [textInput("question"), textInput("urls", true)],
        steps: [
          {
            kind: "action",
            stepId: "ask",
            actionDefinitionId: "answerQuestion",
            description: "",
            inputs: { question: { kind: "flow-input", inputName: "question" } },
          },
          {
            kind: "for-each",
            stepId: "each",
            description: "",
            over: { kind: "flow-input", inputName: "urls" },
            steps: [getFileStep("get", { kind: "item" })],
            collect: { stepId: "get", outputName: "fileEntity", as: "files" },
            runAfter: [{ stepId: "ask" }],
          },
        ],
        outputs: [],
      });
      const run = startFlowNetRun(net, {
        flowInputNames: ["question", "urls"],
      });
      const ask = { stepId: "ask", itemPath: [] };

      expect(run.held()).toEqual(attemptEnds(ask, 1));

      /* It leaves out its optional `answer`, which doesn't matter: the forEach reads its `Done` port. */
      run.fire({
        role: "succeedAttempt",
        stepRun: ask,
        outputNames: ["explanation", "confidence"],
      });

      expect(run.held()).toEqual([
        { role: "startForEach", stepRun: { stepId: "each", itemPath: [] } },
      ]);
    });

    it("starts a step after a forEach step whose collected output another step consumes", async () => {
      const net = await compileFlowDefinition({
        name: "Get files, then use them",
        description: "",
        inputs: [textInput("urls", true), textInput("url")],
        steps: [
          {
            kind: "for-each",
            stepId: "each",
            description: "",
            over: { kind: "flow-input", inputName: "urls" },
            steps: [getFileStep("get", { kind: "item" })],
            collect: { stepId: "get", outputName: "fileEntity", as: "files" },
          },
          {
            kind: "action",
            stepId: "ask",
            actionDefinitionId: "answerQuestion",
            description: "",
            inputs: {
              question: { kind: "flow-input", inputName: "url" },
              entities: {
                kind: "step-output",
                stepId: "each",
                outputName: "files",
                access: "consume",
              },
            },
          },
          {
            ...getFileStep("after", { kind: "flow-input", inputName: "url" }),
            runAfter: [{ stepId: "each" }],
          },
        ],
        outputs: [],
      });
      const run = startFlowNetRun(net, { flowInputNames: ["urls", "url"] });

      expect(run.isPending({ stepId: "after", itemPath: [] })).toBe(true);

      run.fire({
        role: "startForEach",
        stepRun: { stepId: "each", itemPath: [] },
        itemCount: 0,
      });

      expect(run.isPending({ stepId: "after", itemPath: [] })).toBe(false);
    });
  });

  describe("steps on an if's paths", () => {
    const stepRun = (stepId: string, itemPath: number[] = []) => ({
      stepId,
      itemPath,
    });

    /** A run of `ifPathsFlowDefinition` whose `check` has taken `path`, and every step since has succeeded. */
    const runTaking = async (path: "true" | "false") => {
      const net = await compileFlowDefinition(ifPathsFlowDefinition);
      const run = startFlowNetRun(net, {
        flowInputNames: ["url", "urls"],
      });

      run.fire({
        role: "succeedAttempt",
        stepRun: stepRun("check"),
        outputNames: [path],
      });

      runToEnd(run, (held) =>
        held.role === "startForEach"
          ? { role: "startForEach", stepRun: held.stepRun, itemCount: 0 }
          : {
              role: "succeedAttempt",
              stepRun: held.stepRun,
              outputNames: ["fileEntity"],
            },
      );

      return { net, run };
    };

    const startedStepIds = (run: FlowNetRun) =>
      run.firings
        .filter(({ role }) => role === "startStep")
        .map(({ stepRun: { stepId } }) => stepId);

    it("starts the steps on the path the if takes, and none on the other", async () => {
      const tookYes = await runTaking("true");

      expect(startedStepIds(tookYes.run)).toEqual(["check", "yes", "afterYes"]);
      expect(tookYes.run.isPending(stepRun("no"))).toBe(true);
      expectFiringsFollowArcs(tookYes.net, tookYes.run);
      expectActualModeReplays(tookYes.run);

      const tookNo = await runTaking("false");

      expect(startedStepIds(tookNo.run)).toEqual(["check", "no"]);
      for (const stepId of ["yes", "afterYes"]) {
        expect(tookNo.run.isPending(stepRun(stepId))).toBe(true);
      }
      expectFiringsFollowArcs(tookNo.net, tookNo.run);
      expectActualModeReplays(tookNo.run);
    });

    it("doesn't start a step where the paths rejoin, as it has no transition to skip the path not taken", async () => {
      for (const path of ["true", "false"] as const) {
        const { run } = await runTaking(path);

        expect(run.isPending(stepRun("rejoin"))).toBe(true);
        expect(run.held()).toEqual([]);
      }
    });

    it("starts a step when any line into it was followed, as the executor does", async () => {
      const ifStep = (stepId: string) =>
        ({
          ...(ifPathsFlowDefinition.steps[0] as ActionStepDefinition),
          stepId,
        }) satisfies ActionStepDefinition;
      const getFile = (
        stepId: string,
        runAfter: ActionStepDefinition["runAfter"],
      ): ActionStepDefinition => ({
        kind: "action",
        stepId,
        actionDefinitionId: "getFileFromUrl",
        description: "",
        inputs: { url: { kind: "flow-input", inputName: "url" } },
        runAfter,
      });
      /* A forEach step reads a path not taken too, which mustn't count as its array missing. */
      const forEachAfter = (
        stepId: string,
        runAfter: StepDefinition["runAfter"],
      ): StepDefinition => ({
        kind: "for-each",
        stepId,
        description: "",
        over: { kind: "flow-input", inputName: "urls" },
        steps: [getFile(`${stepId}Get`, undefined)],
        collect: {
          stepId: `${stepId}Get`,
          outputName: "fileEntity",
          as: "files",
        },
        runAfter,
      });

      const net = await compileFlowDefinition({
        ...ifPathsFlowDefinition,
        steps: [
          ifStep("first"),
          ifStep("second"),
          getFile("onEitherYes", [
            { stepId: "first", outputName: "true" },
            { stepId: "second", outputName: "true" },
          ]),
          getFile("afterFirstOrOnNo", [
            { stepId: "first" },
            { stepId: "first", outputName: "false" },
          ]),
          forEachAfter("eachOnEitherYes", [
            { stepId: "first", outputName: "true" },
            { stepId: "second", outputName: "true" },
          ]),
          forEachAfter("eachAfterFirstOrOnNo", [
            { stepId: "first" },
            { stepId: "first", outputName: "false" },
          ]),
        ],
      });
      const run = startFlowNetRun(net, { flowInputNames: ["url", "urls"] });

      for (const [stepId, path] of [
        ["first", "true"],
        ["second", "false"],
      ] as const) {
        run.fire({
          role: "succeedAttempt",
          stepRun: stepRun(stepId),
          outputNames: [path],
        });
      }

      expect(run.isPending(stepRun("onEitherYes"))).toBe(false);
      expect(run.isPending(stepRun("afterFirstOrOnNo"))).toBe(false);
      expect(run.isHeld("startForEach", stepRun("eachOnEitherYes"))).toBe(true);
      expect(run.isHeld("startForEach", stepRun("eachAfterFirstOrOnNo"))).toBe(
        true,
      );
    });

    it("follows each item's if inside a forEach step", async () => {
      const net = await compileFlowDefinition(ifPathsFlowDefinition);
      const run = startFlowNetRun(net, {
        flowInputNames: ["url", "urls"],
      });

      run.fire({
        role: "startForEach",
        stepRun: stepRun("each"),
        itemCount: 2,
      });
      run.fire({
        role: "succeedAttempt",
        stepRun: stepRun("innerCheck", [0]),
        outputNames: ["true"],
      });
      run.fire({
        role: "succeedAttempt",
        stepRun: stepRun("innerCheck", [1]),
        outputNames: ["false"],
      });

      expect(run.isPending(stepRun("innerYes", [0]))).toBe(false);
      expect(run.isPending(stepRun("innerYes", [1]))).toBe(true);
      expectFiringsFollowArcs(net, run);
    });
  });

  it("holds a step whose value to skip on is missing", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "maybe-get-file",
          name: "Maybe get file",
          description: "Get a file, if there's a URL",
          inputs: { url: flowInput("Text", { required: false }) },
        },
        ({ inputs, step }) => {
          const getFile = step("get", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: { url: inputs.url.orSkip() },
          });

          return { outputs: { file: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    const withoutUrl = startFlowNetRun(net, { flowInputNames: [] });

    expect(withoutUrl.firings).toEqual([]);
    expect(withoutUrl.isPending({ stepId: "get", itemPath: [] })).toBe(true);
    expect(withoutUrl.held()).toEqual([]);

    const withUrl = startFlowNetRun(net, { flowInputNames: ["url"] });

    expect(withUrl.isPending({ stepId: "get", itemPath: [] })).toBe(false);
  });

  it("doesn't hold a step whose optional input to skip on is missing", async () => {
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "get-file-maybe-described",
          name: "Get file, maybe described",
          description: "Get a file, with a description if there is one",
          inputs: {
            url: flowInput("Text"),
            description: flowInput("Text", { required: false }),
          },
        },
        ({ inputs, step }) => {
          const getFile = step("get", actions.getFileFromUrl, {
            description: "Retrieve the file from the URL",
            inputs: {
              url: inputs.url,
              description: inputs.description.orSkip(),
            },
          });

          return { outputs: { file: getFile.outputs.fileEntity } };
        },
      ).flowDefinition,
    );

    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    expect(run.isPending({ stepId: "get", itemPath: [] })).toBe(false);
  });

  describe("a step whose properties are built from several values", () => {
    const nameUrl = "https://example.com/types/property-type/name/";
    const displayNameUrl =
      "https://example.com/types/property-type/display-name/";
    const bioUrl = "https://example.com/types/property-type/bio/";
    const textId = "https://example.com/types/data-type/text/v/1";

    /* Create an entity named by an optional flow input, which it skips on, with the answer step's explanation. */
    const flowDefinition: FlowDefinition = {
      name: "Create from an answer",
      description: "",
      inputs: [
        { name: "name", payloadKind: "Text", array: false, required: true },
        {
          name: "nickname",
          payloadKind: "Text",
          array: false,
          required: false,
        },
      ],
      steps: [
        {
          kind: "action",
          stepId: "answer",
          actionDefinitionId: "answerQuestion",
          description: "",
          inputs: { question: { kind: "flow-input", inputName: "name" } },
        },
        {
          kind: "action",
          stepId: "create",
          actionDefinitionId: "createEntity",
          description: "",
          inputs: {
            entityTypeIds: {
              kind: "constant",
              payload: {
                kind: "VersionedUrl",
                value: ["https://example.com/types/entity-type/person/v/1"],
              },
            },
            properties: {
              kind: "properties",
              values: [
                {
                  propertyBaseUrl: nameUrl,
                  dataTypeId: textId,
                  from: {
                    kind: "flow-input",
                    inputName: "nickname",
                    whenMissing: "skip",
                  },
                },
                {
                  propertyBaseUrl: displayNameUrl,
                  dataTypeId: textId,
                  from: {
                    kind: "flow-input",
                    inputName: "nickname",
                    whenMissing: "skip",
                  },
                },
                {
                  propertyBaseUrl: bioUrl,
                  dataTypeId: textId,
                  from: {
                    kind: "step-output",
                    stepId: "answer",
                    outputName: "explanation",
                  },
                },
              ],
            },
          },
        },
      ],
      outputs: [],
    };

    const answer = { stepId: "answer", itemPath: [] };
    const create = { stepId: "create", itemPath: [] };

    it("starts once it has every value, and refers its action to each value its input is built from", async () => {
      const net = await compileFlowDefinition(flowDefinition);
      const run = startFlowNetRun(net, {
        flowInputNames: ["name", "nickname"],
      });

      expect(run.isPending(create)).toBe(true);

      const firings = run.fire({
        role: "succeedAttempt",
        stepRun: answer,
        outputNames: ["explanation"],
      });

      expect(
        firings.map(({ role, stepRun }) => [role, stepRun.stepId]),
      ).toEqual([
        ["succeedAttempt", "answer"],
        ["startStep", "create"],
        ["startAttempt", "create"],
      ]);
      expect(run.attemptInputs(firings[2]!).inputs.properties).toEqual({
        kind: "built",
        stepId: "create",
        inputName: "properties",
        parts: {
          0: { kind: "flowInput", inputName: "nickname" },
          1: { kind: "flowInput", inputName: "nickname" },
          2: {
            kind: "stepOutput",
            stepId: "answer",
            outputName: "explanation",
            itemPath: [],
          },
        },
      });
      expectFiringsFollowArcs(net, run);
    });

    it("holds it while a value it skips on is missing", async () => {
      const net = await compileFlowDefinition(flowDefinition);
      const run = startFlowNetRun(net, { flowInputNames: ["name"] });

      run.fire({
        role: "succeedAttempt",
        stepRun: answer,
        outputNames: ["explanation"],
      });

      expect(run.isPending(create)).toBe(true);
      expect(run.held()).toEqual([]);
    });
  });

  describe("a step whose input has a fallback", () => {
    const sourceCode = (stepId: string) =>
      ({ kind: "step-output", stepId, outputName: "sourceCode" }) as const;

    /* Get the file at the URL in person's source code, or else email's. Both steps run on the question. */
    const flowDefinition: FlowDefinition = {
      name: "Get from a URL or its fallback",
      description: "",
      inputs: [
        { name: "question", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        ...["person", "email"].map((stepId): ActionStepDefinition => ({
          kind: "action",
          stepId,
          actionDefinitionId: "answerQuestion",
          description: "",
          inputs: { question: { kind: "flow-input", inputName: "question" } },
        })),
        {
          kind: "action",
          stepId: "get",
          actionDefinitionId: "getFileFromUrl",
          description: "",
          inputs: {
            url: {
              kind: "fallback",
              primary: sourceCode("person"),
              fallback: sourceCode("email"),
            },
          },
        },
      ],
      outputs: [],
    };

    const person = { stepId: "person", itemPath: [] };
    const email = { stepId: "email", itemPath: [] };
    const get = { stepId: "get", itemPath: [] };

    const startRun = async () => {
      const net = await compileFlowDefinition(flowDefinition);

      return {
        net,
        run: startFlowNetRun(net, { flowInputNames: ["question"] }),
      };
    };

    const finish = (run: FlowNetRun, stepRun: FlowNetStepRun, url: boolean) =>
      run.fire({
        role: "succeedAttempt",
        stepRun,
        outputNames: url ? ["explanation", "sourceCode"] : ["explanation"],
      });

    const urlOf = (run: FlowNetRun) => {
      const startAttempt = run.firings.find(
        ({ role, stepRun }) =>
          role === "startAttempt" && stepRun.stepId === "get",
      );

      return startAttempt && run.attemptInputs(startAttempt).inputs.url;
    };

    it("reads a shared primary and fallback output through one arc", async () => {
      const definition = structuredClone(flowDefinition);
      const source = definition.steps.find(({ stepId }) => stepId === "get");
      if (source?.kind !== "action" || source.inputs.url?.kind !== "fallback") {
        throw new Error("Expected a URL with a fallback");
      }
      source.inputs.url.fallback = sourceCode("person");

      const net = await compileFlowDefinition(definition);
      expect(
        checkComposition(net).filter(({ severity }) => severity !== "info"),
      ).toEqual([]);
    });

    it("starts on its value without waiting for the fallback", async () => {
      const { net, run } = await startRun();

      finish(run, person, true);

      expect(run.isPending(get)).toBe(false);
      expect(urlOf(run)).toEqual({
        kind: "stepOutput",
        stepId: "person",
        outputName: "sourceCode",
        itemPath: [],
      });

      /* The fallback arriving later changes nothing. */
      finish(run, email, true);

      expect(run.firings.filter(({ role }) => role === "useFallback")).toEqual(
        [],
      );
      expectFiringsFollowArcs(net, run);
      expectActualModeReplays(run);
    });

    it("waits for its value to settle, then takes the fallback", async () => {
      const { net, run } = await startRun();

      finish(run, email, true);

      expect(run.isPending(get)).toBe(true);

      finish(run, person, false);

      expect(urlOf(run)).toEqual({
        kind: "stepOutput",
        stepId: "email",
        outputName: "sourceCode",
        itemPath: [],
      });
      expectFiringsFollowArcs(net, run);
      expectActualModeReplays(run);
    });

    it("is held when both are missing, for the executor to skip, and when its value's step gives up", async () => {
      const bothMissing = (await startRun()).run;

      finish(bothMissing, person, false);
      finish(bothMissing, email, false);

      expect(bothMissing.isPending(get)).toBe(true);
      expect(bothMissing.held()).toEqual([]);

      const gaveUp = (await startRun()).run;

      gaveUp.fire({ role: "failAttempt", stepRun: person });
      gaveUp.fire({ role: "giveUp", stepRun: person });
      finish(gaveUp, email, true);

      expect(gaveUp.isPending(get)).toBe(true);
      expect(gaveUp.firings.map(({ role }) => role)).not.toContain(
        "useFallback",
      );
    });
  });

  describe("a step whose attributes are left out when missing", () => {
    /* Save what Enrich person found to the person, with a fixed source and a referrer the run may be given. */
    const flowDefinition: FlowDefinition = {
      name: "Save a partial lookup",
      description: "",
      inputs: [
        { name: "person", payloadKind: "Text", array: false, required: true },
        { name: "email", payloadKind: "Text", array: false, required: true },
        {
          name: "referrer",
          payloadKind: "Text",
          array: false,
          required: false,
        },
      ],
      steps: [
        {
          kind: "action",
          stepId: "enrich",
          actionDefinitionId: "enrichPerson",
          description: "",
          inputs: { email: { kind: "flow-input", inputName: "email" } },
        },
        {
          kind: "action",
          stepId: "update",
          actionDefinitionId: "updatePerson",
          runAfter: [{ stepId: "enrich" }],
          description: "",
          inputs: {
            person: { kind: "flow-input", inputName: "person" },
            attributes: {
              kind: "person-attributes",
              values: [
                {
                  attribute: "title",
                  from: {
                    kind: "step-output",
                    stepId: "enrich",
                    outputName: "title",
                  },
                },
                {
                  attribute: "company_domain",
                  from: {
                    kind: "step-output",
                    stepId: "enrich",
                    outputName: "companyDomain",
                  },
                },
                {
                  attribute: "source",
                  from: {
                    kind: "constant",
                    payload: { kind: "Text", value: "signup" },
                  },
                },
                {
                  attribute: "referrer",
                  from: { kind: "flow-input", inputName: "referrer" },
                },
              ],
            },
            stamp: {
              kind: "constant",
              payload: { kind: "Text", value: "enriched_at" },
            },
          },
        },
      ],
      outputs: [],
    };

    const enrich = { stepId: "enrich", itemPath: [] };
    const update = { stepId: "update", itemPath: [] };

    it("starts with the values the lookup found, leaving out the rest", async () => {
      const net = await compileFlowDefinition(flowDefinition);
      const run = startFlowNetRun(net, {
        flowInputNames: ["person", "email"],
      });

      const firings = run.fire({
        role: "succeedAttempt",
        stepRun: enrich,
        outputNames: ["found", "title"],
      });

      expect(
        firings.map(({ role, stepRun }) => [role, stepRun.stepId]),
      ).toEqual([
        ["succeedAttempt", "enrich"],
        ["startStep", "update"],
        ["startAttempt", "update"],
      ]);
      expect(run.attemptInputs(firings[2]!).inputs.attributes).toEqual({
        kind: "built",
        stepId: "update",
        inputName: "attributes",
        parts: {
          0: {
            kind: "stepOutput",
            stepId: "enrich",
            outputName: "title",
            itemPath: [],
          },
        },
      });
      expectFiringsFollowArcs(net, run);
    });

    it("starts the ordered update after a completed lookup with no matching attributes", async () => {
      const net = await compileFlowDefinition(flowDefinition);
      const run = startFlowNetRun(net, { flowInputNames: ["person", "email"] });
      expect(run.isPending(update)).toBe(true);
      const firings = run.fire({
        role: "succeedAttempt",
        stepRun: enrich,
        outputNames: ["found"],
      });
      const attempt = firings.find(
        ({ role, stepRun }) =>
          role === "startAttempt" && stepRun.stepId === "update",
      );
      expect(attempt).toBeDefined();
      const { inputs } = run.attemptInputs(attempt!);
      expect(inputs.attributes).toEqual({
        kind: "built",
        stepId: "update",
        inputName: "attributes",
        parts: {},
      });
      expect(inputs.stamp).toEqual({
        kind: "constant",
        stepId: "update",
        inputName: "stamp",
      });
    });

    it("never starts after the lookup failed", async () => {
      const net = await compileFlowDefinition(flowDefinition);
      const run = startFlowNetRun(net, {
        flowInputNames: ["person", "email"],
      });

      run.fire({ role: "failAttempt", stepRun: enrich });
      run.fire({ role: "giveUp", stepRun: enrich });

      expect(run.isPending(update)).toBe(true);
      expect(run.held()).toEqual([]);
    });
  });

  describe.each(flowDefinitionsThatRunToEnd)(
    "the %s flow",
    (_, flowDefinition) => {
      const flowInputNames = flowDefinition.inputs.map(({ name }) => name);

      /** Checks a run that ran to its end left nothing behind but values, and no failures. */
      const expectCompleted = (net: SDCPN, run: FlowNetRun) => {
        expect(run.held()).toEqual([]);

        for (const kind of leftoverKinds(run)) {
          expect(["value", "signal"]).toContain(kind);
        }

        for (const stepId of allStepIds(flowDefinition.steps)) {
          expect(
            tokensAt(run, placeAt(generatePendingPlaceKey(stepId))),
          ).toEqual([]);
        }

        for (const { name } of flowDefinition.outputs) {
          expect(tokensAt(run, flowOutputPath(net, name))).toContainEqual(
            expect.objectContaining({ kind: "value", present: true }),
          );
        }

        expectFiringsFollowArcs(net, run);
        expectActualModeReplays(run);
      };

      it("ends with its outputs when every step succeeds", async () => {
        const net = await compileFlowDefinition(flowDefinition);
        const run = startFlowNetRun(net, { flowInputNames });

        runToEnd(run, succeedingEverything(flowDefinition));

        expectCompleted(net, run);
      });

      it("ends with its outputs when every step fails once, then succeeds, later items first", async () => {
        const net = await compileFlowDefinition(flowDefinition);
        const run = startFlowNetRun(net, { flowInputNames });
        const succeed = succeedingEverything(flowDefinition);

        runToEnd(
          run,
          (held) =>
            (held.role === "succeedAttempt" || held.role === "failAttempt") &&
            held.attempt === 1
              ? { role: "failAttempt", stepRun: held.stepRun }
              : succeed(held),
          { take: "last" },
        );

        expectCompleted(net, run);
        expect(
          run.firings.filter(({ role }) => role === "retryAttempt").length,
        ).toBe(
          run.firings.filter(({ role }) => role === "succeedAttempt").length,
        );
      });

      it("ends with its outputs when it waits for each step to start", async () => {
        const net = await compileFlowDefinition(flowDefinition);
        const run = startFlowNetRun(net, {
          flowInputNames,
          waitForStepStarts: true,
        });

        runToEnd(run, succeedingEverything(flowDefinition));

        expectCompleted(net, run);
      });

      it("ends with its outputs when every forEach step has no items", async () => {
        const net = await compileFlowDefinition(flowDefinition);
        const run = startFlowNetRun(net, { flowInputNames });

        runToEnd(run, succeedingEverything(flowDefinition, { itemCount: 0 }));

        expectCompleted(net, run);
      });

      it("records the first step that gives up, and goes no further on it", async () => {
        const net = await compileFlowDefinition(flowDefinition);
        const run = startFlowNetRun(net, { flowInputNames });
        const succeed = succeedingEverything(flowDefinition);
        let gaveUp: string | undefined;

        runToEnd(run, (held) => {
          if (
            (held.role === "succeedAttempt" || held.role === "failAttempt") &&
            gaveUp === undefined
          ) {
            gaveUp = held.stepRun.stepId;

            return { role: "failAttempt", stepRun: held.stepRun };
          }

          if (held.role === "retryAttempt" || held.role === "giveUp") {
            return { role: "giveUp", stepRun: held.stepRun };
          }

          return succeed(held);
        });

        expect(tokensAt(run, placeAt(failedStepRunsPlaceKey))).toEqual([
          expect.objectContaining({ kind: "stepFailure", stepId: gaveUp }),
        ]);
        expect(leftoverKinds(run)).not.toContain("attempt");
        expectFiringsFollowArcs(net, run);
        expectActualModeReplays(run);
      });
    },
  );
});
