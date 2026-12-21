import { describe, expect, it } from "vitest";

import {
  applyActualModeTransitionFiring,
  createActualModeRecording,
  parseActualModeRecording,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";
import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { compileFlowDefinition } from "./compile-flow-definition.js";
import {
  failedStepRunsPlaceKey,
  generateCopyOutputTransitionKey,
  generateCopyPlaceKey,
  generateInputConsumerKey,
  generateInstanceKey,
  generateOutputValueKey,
  generateValuePlaceKey,
} from "./flow-net-keys.js";
import { startFlowNetRun } from "./interpret-flow-net.js";
import {
  replayFlowRunEvents,
  toRootNetActualModeExecution,
} from "./replay-flow-run-events.js";
import {
  fileFlowDefinition,
  forEachFlowDefinition,
  ifPathsFlowDefinition,
  sharedOutputFlowDefinition,
} from "./testing/flow-definitions.js";

import type { FlowRunReplay } from "./replay-flow-run-events.js";
import type { ActualModeMarking, SDCPN } from "@hashintel/petrinaut-core";
import type {
  FlowRunEvent,
  FlowRunEventStepRun,
} from "@local/hash-isomorphic-utils/flows/run-events";
import type { StepOutput } from "@local/hash-isomorphic-utils/flows/types";

type UnplacedEvent<Event = FlowRunEvent> = Event extends unknown
  ? Omit<Event, "position" | "occurredAt">
  : never;

/** Gives each event a position and a time a second after the one before. */
const placed = (events: UnplacedEvent[]): FlowRunEvent[] =>
  events.map((event, index) => ({
    ...event,
    position: `${index + 1}.0`,
    occurredAt: new Date(index * 1000).toISOString(),
  }));

const fileOutput: StepOutput[] = [
  { outputName: "fileEntity", payload: { kind: "Text", value: "a file" } },
];

const rolesByEvent = (replay: FlowRunReplay) =>
  replay.firings.map(({ eventPosition, role }) => [eventPosition, role]);

const runStarted: UnplacedEvent = {
  kind: "runStarted",
  flowInputs: { url: { kind: "Text", value: "https://example.com/file" } },
};

const getStepRun = { stepId: "get", itemPath: [] };

const getStarted: UnplacedEvent = {
  kind: "stepStarted",
  stepRun: getStepRun,
  stepType: "getFileFromUrl",
  inputs: [],
};

/** A run of `forEachFlowDefinition` over two URLs, whose second item finishes first. */
const forEachRunEvents: UnplacedEvent[] = [
  {
    kind: "runStarted",
    flowInputs: {
      urls: { kind: "Text", value: ["https://a.com", "https://b.com"] },
    },
  },
  {
    kind: "forEachStarted",
    stepRun: { stepId: "each", itemPath: [] },
    itemCount: 2,
  },
  ...[1, 0].flatMap((index): UnplacedEvent[] => {
    const stepRun = { stepId: "get", itemPath: [index] };

    return [
      { ...getStarted, stepRun },
      { kind: "attemptStarted", stepRun, attempt: 1 },
      { kind: "attemptSucceeded", stepRun, attempt: 1, outputs: fileOutput },
    ];
  }),
  { kind: "runFinished", status: FlowRunStatus.Completed },
];

/** The held transitions an attempt in progress enables. */
const attemptEnds = (
  stepRun: { stepId: string; itemPath: number[] },
  attempt: number,
) => [
  { role: "succeedAttempt", stepRun, attempt },
  { role: "failAttempt", stepRun, attempt },
];

describe("replayFlowRunEvents", () => {
  it("follows a step's attempts to its outputs", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    const replay = replayFlowRunEvents(
      net,
      placed([
        runStarted,
        getStarted,
        { kind: "attemptStarted", stepRun: getStepRun, attempt: 1 },
        {
          kind: "attemptFailed",
          stepRun: getStepRun,
          attempt: 1,
          error: { message: "Not found" },
          retrying: true,
        },
        { kind: "attemptStarted", stepRun: getStepRun, attempt: 2 },
        {
          kind: "attemptSucceeded",
          stepRun: getStepRun,
          attempt: 2,
          outputs: fileOutput,
        },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(rolesByEvent(replay)).toEqual([
      ["2.0", "startStep"],
      ["2.0", "startAttempt"],
      ["4.0", "failAttempt"],
      ["4.0", "retryAttempt"],
      ["6.0", "succeedAttempt"],
    ]);
    expect(replay.firings.at(-1)?.occurredAt).toBe(
      new Date(5000).toISOString(),
    );
    expect(replay.held).toEqual([]);

    const run = startFlowNetRun(net, { flowInputNames: ["url"] });

    run.fire({ role: "failAttempt", stepRun: getStepRun });
    run.fire({ role: "retryAttempt", stepRun: getStepRun });
    run.fire({
      role: "succeedAttempt",
      stepRun: getStepRun,
      outputNames: ["fileEntity"],
    });

    expect(replay.initialMarking).toEqual(run.initialMarking);
    expect(replay.marking).toEqual(run.marking());
  });

  it("fails the attempts Temporal retried without recording them", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    const replay = replayFlowRunEvents(
      net,
      placed([
        runStarted,
        getStarted,
        {
          kind: "attemptStarted",
          stepRun: getStepRun,
          attempt: 3,
          hiddenAttempts: { count: 2, lastError: { message: "Not found" } },
        },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(rolesByEvent(replay).slice(2)).toEqual([
      ["3.0", "failAttempt"],
      ["3.0", "retryAttempt"],
      ["3.0", "failAttempt"],
      ["3.0", "retryAttempt"],
    ]);
    expect(replay.held).toEqual(attemptEnds(getStepRun, 3));
  });

  it.each([
    ["after its last failure", true],
    ["when its last failure isn't recorded", false],
  ])("gives a step up once %s", async (_, lastFailureRecorded) => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    const replay = replayFlowRunEvents(
      net,
      placed([
        runStarted,
        getStarted,
        { kind: "attemptStarted", stepRun: getStepRun, attempt: 1 },
        ...(lastFailureRecorded
          ? [
              {
                kind: "attemptFailed",
                stepRun: getStepRun,
                attempt: 1,
                error: { message: "Not found" },
                retrying: false,
              } as const,
            ]
          : []),
        {
          kind: "stepGaveUp",
          stepRun: getStepRun,
          attempt: 1,
          reason: "nonRetryable",
        },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(
      replay.firings
        .map(({ role }) => role)
        .filter((role) => role === "giveUp"),
    ).toEqual(["giveUp"]);
    expect(replay.marking).toContainEqual({
      path: [toPetrinautId(failedStepRunsPlaceKey)],
      token: { kind: "stepFailure", stepId: "get", itemPath: [] },
    });
    expect(replay.held).toEqual([]);
  });

  it("starts a step when its events say it started, not when its inputs arrive", async () => {
    /* `page` and `file` run in one batch, so `settings`, which only reads `page`'s output, waits for `file` too. */
    const net = await compileFlowDefinition(
      defineFlow(
        {
          flowDefinitionId: "page-and-file",
          name: "Page and file",
          description: "Get a page's settings, and a file",
          inputs: { url: flowInput("Text") },
        },
        ({ inputs, step }) => {
          const getPage = step("page", actions.getWebPageByUrl, {
            description: "Retrieve the page",
            inputs: { url: inputs.url },
          });
          const settings = step(
            "settings",
            actions.processAutomaticBrowsingSettings,
            {
              description: "Work out the page's settings",
              inputs: { webPage: getPage.outputs.webPage },
            },
          );
          const getFile = step("file", actions.getFileFromUrl, {
            description: "Retrieve the file",
            inputs: { url: inputs.url },
          });

          return {
            outputs: {
              model: settings.outputs.model,
              file: getFile.outputs.fileEntity,
            },
          };
        },
      ).flowDefinition,
    );
    const pageRun: FlowRunEventStepRun = { stepId: "page", itemPath: [] };
    const settingsRun: FlowRunEventStepRun = {
      stepId: "settings",
      itemPath: [],
    };
    const fileRun: FlowRunEventStepRun = { stepId: "file", itemPath: [] };

    const untilFileSucceeds: UnplacedEvent[] = [
      runStarted,
      { ...getStarted, stepRun: pageRun, stepType: "getWebPageByUrl" },
      { ...getStarted, stepRun: fileRun },
      { kind: "attemptStarted", stepRun: pageRun, attempt: 1 },
      { kind: "attemptStarted", stepRun: fileRun, attempt: 1 },
      {
        kind: "attemptSucceeded",
        stepRun: pageRun,
        attempt: 1,
        outputs: [
          {
            outputName: "webPage",
            payload: {
              kind: "WebPage",
              value: { url: "https://example.com", title: "", htmlContent: "" },
            },
          } as StepOutput,
        ],
      },
    ];

    const whileFileRuns = replayFlowRunEvents(net, placed(untilFileSucceeds));

    expect(whileFileRuns.problems).toEqual([]);
    expect(
      whileFileRuns.firings.filter(
        ({ stepRun }) => stepRun.stepId === "settings",
      ),
    ).toEqual([]);
    expect(whileFileRuns.held).toContainEqual({
      role: "startStep",
      stepRun: settingsRun,
    });

    const replay = replayFlowRunEvents(
      net,
      placed([
        ...untilFileSucceeds,
        {
          kind: "attemptSucceeded",
          stepRun: fileRun,
          attempt: 1,
          outputs: fileOutput,
        },
        {
          ...getStarted,
          stepRun: settingsRun,
          stepType: "processAutomaticBrowsingSettings",
        },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(
      replay.firings
        .filter(({ stepRun }) => stepRun.stepId === "settings")
        .map(({ eventPosition, role }) => [eventPosition, role]),
    ).toEqual([
      ["8.0", "startStep"],
      ["8.0", "startAttempt"],
    ]);
  });

  it("starts a step whose attempt started without its start recorded", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    const replay = replayFlowRunEvents(
      net,
      placed([
        runStarted,
        { kind: "attemptStarted", stepRun: getStepRun, attempt: 1 },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(rolesByEvent(replay)).toEqual([
      ["2.0", "startStep"],
      ["2.0", "startAttempt"],
    ]);
    expect(replay.held).toEqual(attemptEnds(getStepRun, 1));
  });

  it("starts a forEach step's items when it learns how many there are", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);

    const replay = replayFlowRunEvents(net, placed(forEachRunEvents));

    expect(replay.problems).toEqual([]);
    expect(
      replay.firings
        .filter(({ stepRun }) => stepRun.stepId === "each")
        .map(({ eventPosition, role }) => [eventPosition, role]),
    ).toEqual([
      ["2.0", "startForEach"],
      ["2.0", "startItem"],
      ["2.0", "startItem"],
      ["2.0", "startCollecting"],
      ["5.0", "collectItem"],
      ["8.0", "collectItem"],
      ["8.0", "finishCollecting"],
    ]);
    expect(replay.held).toEqual([]);
  });

  it("records the events the net can't follow, and goes on", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const firstItem = { stepId: "get", itemPath: [0] };

    const replay = replayFlowRunEvents(
      net,
      placed([
        { kind: "attemptStarted", stepRun: firstItem, attempt: 1 },
        {
          kind: "runStarted",
          flowInputs: { urls: { kind: "Text", value: ["https://a.com"] } },
        },
        { ...getStarted, stepRun: firstItem },
        {
          kind: "attemptSucceeded",
          stepRun: firstItem,
          attempt: 1,
          outputs: fileOutput,
        },
        {
          kind: "forEachStarted",
          stepRun: { stepId: "each", itemPath: [] },
          itemCount: 1,
        },
        { kind: "attemptStarted", stepRun: firstItem, attempt: 2 },
      ]),
    );

    expect(replay.problems).toEqual([
      {
        eventPosition: "1.0",
        message: "A attemptStarted event came before the run started",
      },
      {
        eventPosition: "3.0",
        message: "get [0] started before the net had its inputs",
      },
      {
        eventPosition: "4.0",
        message: "get [0] has no attempt in progress",
      },
    ]);
    expect(replay.held).toEqual(attemptEnds(firstItem, 2));
  });

  it("records skipped steps", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    const replay = replayFlowRunEvents(
      net,
      placed([
        runStarted,
        {
          kind: "stepSkipped",
          stepRun: getStepRun,
          stepType: "getFileFromUrl",
        },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(replay.skippedStepRuns).toEqual([getStepRun]);
  });

  it("starts a step on its fallback once its value is missing, as the run did", async () => {
    const sourceCode = (stepId: string) =>
      ({ kind: "step-output", stepId, outputName: "sourceCode" }) as const;
    const net = await compileFlowDefinition({
      name: "Get from a URL or its fallback",
      description: "",
      inputs: [
        { name: "question", payloadKind: "Text", array: false, required: true },
      ],
      steps: [
        ...["person", "email"].map((stepId) => ({
          kind: "action" as const,
          stepId,
          actionDefinitionId: "answerQuestion" as const,
          description: "",
          inputs: {
            question: { kind: "flow-input" as const, inputName: "question" },
          },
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
    });
    const answered = (stepId: string, url?: string): UnplacedEvent[] => {
      const stepRun = { stepId, itemPath: [] };

      return [
        {
          kind: "stepStarted",
          stepRun,
          stepType: "answerQuestion",
          inputs: [],
        },
        { kind: "attemptStarted", stepRun, attempt: 1 },
        {
          kind: "attemptSucceeded",
          stepRun,
          attempt: 1,
          outputs: [
            {
              outputName: "explanation",
              payload: { kind: "Text", value: "" },
            },
            ...(url
              ? [
                  {
                    outputName: "sourceCode",
                    payload: { kind: "Text" as const, value: url },
                  },
                ]
              : []),
          ],
        },
      ];
    };

    const replay = replayFlowRunEvents(
      net,
      placed([
        {
          kind: "runStarted",
          flowInputs: { question: { kind: "Text", value: "Domain?" } },
        },
        ...answered("person"),
        ...answered("email", "https://hash.ai"),
        getStarted,
        { kind: "attemptStarted", stepRun: getStepRun, attempt: 1 },
      ]),
    );

    expect(replay.problems).toEqual([]);
    expect(
      replay.firings
        .filter(({ stepRun }) => stepRun.stepId === "get")
        .map(({ role }) => role),
    ).toEqual(["useFallback", "startStep", "startAttempt"]);
    expect(replay.held).toEqual(attemptEnds(getStepRun, 1));
  });

  describe("a run of a flow with an if", () => {
    const stepRun = (stepId: string) => ({ stepId, itemPath: [] });

    const succeeded = (
      stepId: string,
      stepType: string,
      outputName: string,
    ): UnplacedEvent[] => [
      { kind: "stepStarted", stepRun: stepRun(stepId), stepType, inputs: [] },
      { kind: "attemptStarted", stepRun: stepRun(stepId), attempt: 1 },
      {
        kind: "attemptSucceeded",
        stepRun: stepRun(stepId),
        attempt: 1,
        outputs: [
          { outputName, payload: { kind: "Text", value: "https://a.com" } },
        ],
      },
    ];

    const skipped = (stepId: string): UnplacedEvent => ({
      kind: "stepSkipped",
      stepRun: stepRun(stepId),
      stepType: "getFileFromUrl",
    });

    const started: UnplacedEvent = {
      kind: "runStarted",
      flowInputs: {
        url: { kind: "Text", value: "https://a.com" },
        urls: { kind: "Text", value: [] },
      },
    };

    const emptyForEach: UnplacedEvent = {
      kind: "forEachStarted",
      stepRun: stepRun("each"),
      itemCount: 0,
    };

    it("replays the path the if took, and records the steps on the other skipped", async () => {
      const net = await compileFlowDefinition(ifPathsFlowDefinition);

      const replay = replayFlowRunEvents(
        net,
        placed([
          started,
          emptyForEach,
          ...succeeded("check", "if", "false"),
          skipped("yes"),
          skipped("afterYes"),
          ...succeeded("no", "getFileFromUrl", "fileEntity"),
        ]),
      );

      expect(replay.problems).toEqual([]);
      expect(replay.skippedStepRuns).toEqual([
        stepRun("yes"),
        stepRun("afterYes"),
      ]);
      expect(
        replay.firings
          .filter(({ role }) => role === "startStep")
          .map(({ stepRun: { stepId } }) => stepId),
      ).toEqual(["check", "no"]);
      expect(replay.held).toEqual([]);
    });

    it("holds no start for a step on the path the if didn't take", async () => {
      const net = await compileFlowDefinition(ifPathsFlowDefinition);

      const replay = replayFlowRunEvents(
        net,
        placed([
          started,
          emptyForEach,
          ...succeeded("check", "if", "true"),
          ...succeeded("yes", "getFileFromUrl", "fileEntity"),
          ...succeeded("afterYes", "getFileFromUrl", "fileEntity"),
          skipped("no"),
        ]),
      );

      expect(replay.problems).toEqual([]);
      expect(replay.held).toEqual([]);
    });

    it("replays a run whose if was skipped", async () => {
      const net = await compileFlowDefinition(ifPathsFlowDefinition);

      const replay = replayFlowRunEvents(
        net,
        placed([
          started,
          emptyForEach,
          ...["check", "yes", "no", "afterYes", "rejoin"].map(skipped),
        ]),
      );

      expect(replay.problems).toEqual([]);
      /* The net has no transition to skip a step, so it still holds the if's start, but nothing on its paths. */
      expect(replay.held).toEqual([
        { role: "startStep", stepRun: stepRun("check") },
      ]);
    });
  });

  it("is empty until the run starts", async () => {
    const net = await compileFlowDefinition(fileFlowDefinition);

    expect(replayFlowRunEvents(net, [])).toEqual({
      initialMarking: [],
      firings: [],
      marking: [],
      held: [],
      problems: [],
      skippedStepRuns: [],
    });
  });
});

describe("toRootNetActualModeExecution", () => {
  /**
   * Checks a replay followed every event, and that its execution for Actual mode survives a recording, only moves
   * tokens between places of the root net, and ends with the replay's tokens in the root net. Returns its firings.
   *
   * Actual mode only resolves the root net's `transitions`. A subnet's firing that moves a token in a place of the root
   * net, through a fused port, is projected onto its instance's id instead, which no transition has.
   */
  const expectReplaysInActualMode = (net: SDCPN, replay: FlowRunReplay) => {
    expect(replay.problems).toEqual([]);

    const { initialState, transitionFirings } =
      toRootNetActualModeExecution(replay);
    const rootTransitionIds = new Set(net.transitions.map(({ id }) => id));
    const rootPlaceIds = new Set(net.places.map(({ id }) => id));

    expect(
      parseActualModeRecording(
        createActualModeRecording({
          title: null,
          source: null,
          definition: net,
          initialState,
          transitionFirings,
        }),
      ).transitionFirings,
    ).toEqual(transitionFirings);

    expect(
      transitionFirings
        .map(({ transitionId }) => transitionId)
        .filter((transitionId) => !rootTransitionIds.has(transitionId)),
    ).toEqual(
      replay.firings
        .filter(
          ({ transitionPath, consumed, produced }) =>
            transitionPath.length === 2 &&
            [...consumed, ...produced].some(({ path }) => path.length === 1),
        )
        .map(({ transitionPath }) => transitionPath[0]),
    );

    let marking: ActualModeMarking = initialState;

    for (const firing of transitionFirings) {
      expect(
        [...Object.keys(firing.input), ...Object.keys(firing.output)].every(
          (placeId) => rootPlaceIds.has(placeId),
        ),
      ).toBe(true);

      marking = applyActualModeTransitionFiring(marking, firing);

      expect(
        Object.values(marking).every(
          (count) => typeof count === "number" && count >= 0,
        ),
      ).toBe(true);
    }

    const rootCounts: Record<string, number> = {};

    for (const { path } of replay.marking) {
      if (path.length === 1) {
        rootCounts[path[0]] = (rootCounts[path[0]] ?? 0) + 1;
      }
    }

    expect(
      Object.fromEntries(
        Object.entries(marking).filter(([, count]) => count !== 0),
      ),
    ).toEqual(rootCounts);
    expect(transitionFirings.at(-1)?.ts).toBe(
      replay.firings.at(-1)?.occurredAt,
    );

    return transitionFirings;
  };

  it("replays in Actual mode to the run's tokens in the root net", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);

    const transitionFirings = expectReplaysInActualMode(
      net,
      replayFlowRunEvents(net, placed(forEachRunEvents)),
    );

    /* Each item's output fills the place the collecting takes it from. */
    expect(
      transitionFirings.filter(
        ({ transitionId }) =>
          transitionId === toPetrinautId(generateInstanceKey("get")),
      ),
    ).toHaveLength(2);
  });

  it("replays a forEach step's item giving up into FailedStepRuns, under its instance's id", async () => {
    const net = await compileFlowDefinition(forEachFlowDefinition);
    const [runStartedEvent, forEachStarted] = forEachRunEvents;
    const stepRun = (index: number) => ({ stepId: "get", itemPath: [index] });

    const transitionFirings = expectReplaysInActualMode(
      net,
      replayFlowRunEvents(
        net,
        placed([
          runStartedEvent!,
          forEachStarted!,
          { ...getStarted, stepRun: stepRun(1) },
          { kind: "attemptStarted", stepRun: stepRun(1), attempt: 1 },
          {
            kind: "attemptFailed",
            stepRun: stepRun(1),
            attempt: 1,
            error: { message: "Not found" },
            retrying: false,
          },
          { ...getStarted, stepRun: stepRun(0) },
          { kind: "attemptStarted", stepRun: stepRun(0), attempt: 1 },
          {
            kind: "attemptSucceeded",
            stepRun: stepRun(0),
            attempt: 1,
            outputs: fileOutput,
          },
          { kind: "runFinished", status: FlowRunStatus.Failed },
        ]),
      ),
    );

    expect(transitionFirings).toContainEqual(
      expect.objectContaining({
        transitionId: toPetrinautId(generateInstanceKey("get")),
        output: { [toPetrinautId(failedStepRunsPlaceKey)]: 1 },
      }),
    );
  });

  it("replays an output copied for a step that consumes it and one that reads it", async () => {
    const net = await compileFlowDefinition(sharedOutputFlowDefinition);
    const succeeded = (
      stepId: string,
      stepType: string,
      outputs: StepOutput[],
    ): UnplacedEvent[] => {
      const stepRun = { stepId, itemPath: [] };

      return [
        { kind: "stepStarted", stepRun, stepType, inputs: [] },
        { kind: "attemptStarted", stepRun, attempt: 1 },
        { kind: "attemptSucceeded", stepRun, attempt: 1, outputs },
      ];
    };
    const proposedEntities = generateOutputValueKey(
      "research",
      "proposedEntities",
    );

    const transitionFirings = expectReplaysInActualMode(
      net,
      replayFlowRunEvents(
        net,
        placed([
          {
            kind: "runStarted",
            flowInputs: { prompt: { kind: "Text", value: "Find companies" } },
          },
          ...succeeded("research", "researchEntities", [
            {
              outputName: "proposedEntities",
              payload: { kind: "Text", value: "proposed entities" },
            },
          ]),
          ...["persist", "review"].flatMap((stepId) =>
            succeeded(stepId, "persistEntities", [
              {
                outputName: "persistedEntities",
                payload: { kind: "Text", value: "persisted entities" },
              },
            ]),
          ),
          { kind: "runFinished", status: FlowRunStatus.Completed },
        ]),
      ),
    );

    /* `copyOutput` takes the output from the research step's port, which isn't a place of the root net. */
    expect(transitionFirings).toContainEqual(
      expect.objectContaining({
        transitionId: toPetrinautId(
          generateCopyOutputTransitionKey("research", "proposedEntities"),
        ),
        input: {},
        output: {
          [toPetrinautId(generateValuePlaceKey(proposedEntities))]: 1,
          [toPetrinautId(
            generateCopyPlaceKey(
              proposedEntities,
              generateInputConsumerKey("persist", "proposedEntities"),
            ),
          )]: 1,
        },
      }),
    );
  });
});
