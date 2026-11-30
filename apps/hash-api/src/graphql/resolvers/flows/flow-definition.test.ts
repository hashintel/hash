import { beforeEach, describe, expect, it, vi } from "vitest";

import { blockedBySchedulesExtension } from "@local/hash-isomorphic-utils/flows/schedule-types";

import {
  archiveFlowDefinitionResolver,
  createFlowDefinitionResolver,
  updateFlowDefinitionResolver,
} from "./flow-definition";

const mocks = vi.hoisted(() => ({
  archive: vi.fn(),
  checkEntityPermission: vi.fn(),
  createFlowDefinition: vi.fn(),
  describeSchedule: vi.fn(),
  getActiveFlowSchedulesOfFlowDefinition: vi.fn(),
  getFlowDefinitionEntityById: vi.fn(),
  pauseActiveFlowSchedule: vi.fn(),
  resumePausedFlowSchedule: vi.fn(),
  updateFlowDefinition: vi.fn(),
}));

vi.mock("../../../graph/knowledge/primitive/entity", () => ({
  checkEntityPermission: mocks.checkEntityPermission,
}));

vi.mock("../../../graph/knowledge/system-types/flow-definition", () => ({
  createFlowDefinition: mocks.createFlowDefinition,
  getActiveFlowSchedulesOfFlowDefinition:
    mocks.getActiveFlowSchedulesOfFlowDefinition,
  updateFlowDefinition: mocks.updateFlowDefinition,
}));

vi.mock(
  "@local/hash-backend-utils/flows/shared/get-flow-definition-entity-by-id",
  () => ({ getFlowDefinitionEntityById: mocks.getFlowDefinitionEntityById }),
);

vi.mock("./flow-schedule", () => ({
  pauseActiveFlowSchedule: mocks.pauseActiveFlowSchedule,
  resumePausedFlowSchedule: mocks.resumePausedFlowSchedule,
}));

vi.mock("../util", () => ({
  graphQLContextToImpureGraphContext: () => ({}),
}));

const webId = "00000000-0000-0000-0000-000000000001";
const flowDefinitionEntityId = `${webId}~00000000-0000-0000-0000-000000000002`;

const graphQLContext = {
  authentication: { actorId: webId },
  dataSources: { graphApi: {} },
  temporal: {
    schedule: { getHandle: () => ({ describe: mocks.describeSchedule }) },
  },
};

const question = {
  name: "question",
  payloadKind: "Text",
  array: false,
  required: true,
};

const answerStep = {
  kind: "action",
  stepId: "answer",
  actionDefinitionId: "answerQuestion",
  description: "",
  inputs: { question: { kind: "flow-input", inputName: "question" } },
};

const validDefinition = {
  name: "Answer",
  description: "",
  inputs: [question],
  steps: [answerStep],
  outputs: [],
};

/** Valid in shape, but its step takes an input the flow doesn't have. */
const unfinishedDefinition = { ...validDefinition, inputs: [] };

const savedEntity = (editionId: string, archived = false) => ({
  metadata: {
    recordId: { entityId: flowDefinitionEntityId, editionId },
    archived,
  },
  archive: mocks.archive,
});

const activeSchedule = (inputs: unknown[], name = "Nightly") => ({
  metadata: {
    recordId: {
      entityId: `${webId}~00000000-0000-0000-0000-000000000003`,
    },
  },
  properties: {
    "https://blockprotocol.org/@blockprotocol/types/property-type/name/": name,
    "https://hash.ai/@h/types/property-type/inputs/": inputs,
  },
});

const archive = () =>
  archiveFlowDefinitionResolver(
    {},
    { flowDefinitionEntityId } as never,
    graphQLContext as never,
    {} as never,
  );

const update = (definition: unknown, expectedEditionId = "edition-1") =>
  updateFlowDefinitionResolver(
    {},
    { flowDefinitionEntityId, expectedEditionId, definition } as never,
    graphQLContext as never,
    {} as never,
  );

beforeEach(() => {
  mocks.getFlowDefinitionEntityById.mockResolvedValue(savedEntity("edition-1"));
  mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([]);
  mocks.updateFlowDefinition.mockResolvedValue(savedEntity("edition-2"));
  mocks.describeSchedule.mockResolvedValue({
    action: { taskQueue: "ai", args: [{}] },
  });
  mocks.checkEntityPermission.mockResolvedValue(true);
  mocks.pauseActiveFlowSchedule.mockImplementation(
    (_context: unknown, { schedule }: { schedule: unknown }) =>
      Promise.resolve(schedule),
  );
});

describe("createFlowDefinitionResolver", () => {
  it("saves a flow that isn't valid yet, with its problems on the steps they're in", async () => {
    mocks.createFlowDefinition.mockResolvedValue(savedEntity("edition-1"));

    const result = await createFlowDefinitionResolver(
      {},
      { webId, definition: unfinishedDefinition } as never,
      graphQLContext as never,
      {} as never,
    );

    expect(mocks.createFlowDefinition).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { webId, flowDefinition: unfinishedDefinition },
    );
    expect(result).toMatchObject({
      flowDefinitionEntityId,
      editionId: "edition-1",
      isRunnable: false,
      diagnostics: [
        {
          severity: "error",
          code: "unknownFlowInput",
          path: ["steps", 0, "inputs", "question"],
          stepId: "answer",
        },
      ],
    });
  });

  it("saves a for-each step just added, with no list and nothing collected, with both as problems on it", async () => {
    mocks.createFlowDefinition.mockResolvedValue(savedEntity("edition-1"));

    const definition = {
      ...validDefinition,
      steps: [
        answerStep,
        { kind: "for-each", stepId: "each", description: "", steps: [] },
      ],
    };

    const result = await createFlowDefinitionResolver(
      {},
      { webId, definition } as never,
      graphQLContext as never,
      {} as never,
    );

    expect(mocks.createFlowDefinition).toHaveBeenCalledWith(
      expect.anything(),
      expect.anything(),
      { webId, flowDefinition: definition },
    );
    expect(result).toMatchObject({
      isRunnable: false,
      diagnostics: [
        {
          code: "missingOver",
          path: ["steps", 1, "over"],
          stepId: "each",
        },
        {
          code: "missingCollect",
          path: ["steps", 1, "collect"],
          stepId: "each",
        },
      ],
    });
  });

  it("refuses a definition without the shape of one", async () => {
    await expect(
      createFlowDefinitionResolver(
        {},
        { webId, definition: { ...validDefinition, steps: "none" } } as never,
        graphQLContext as never,
        {} as never,
      ),
    ).rejects.toMatchObject({ extensions: { code: "BAD_REQUEST" } });
    expect(mocks.createFlowDefinition).not.toHaveBeenCalled();
  });
});

describe("updateFlowDefinitionResolver", () => {
  it("refuses an update made from an edition that is no longer current", async () => {
    await expect(update(validDefinition, "edition-0")).rejects.toMatchObject({
      extensions: { code: "CONFLICT" },
    });
    expect(mocks.updateFlowDefinition).not.toHaveBeenCalled();
  });

  const questionValue = {
    inputName: "question",
    payload: { kind: "Text", value: "Why?" },
  };

  /* A schedule's values can't be changed, so pausing it can't help. */
  const inputsChanged = (problem: string) =>
    `the values it gives the flow's inputs don't fit them any more (${problem}), and a schedule's values can't be changed. Change the inputs back, or delete the schedule and add it again.`;

  it.each([
    [
      "the flow isn't valid",
      "it can only run the flow once its problems are fixed. Pause it to save your changes, and resume it once they're fixed.",
      unfinishedDefinition,
      [questionValue],
    ],
    [
      "an input it gives a value of another kind",
      inputsChanged(
        'Flow input "topic" must be of kind Text, but is of kind Number',
      ),
      {
        ...validDefinition,
        inputs: [question, { ...question, name: "topic", required: false }],
      },
      [
        questionValue,
        { inputName: "topic", payload: { kind: "Number", value: 1 } },
      ],
    ],
    [
      "a required input it doesn't give",
      inputsChanged('Flow input "topic" is required, but wasn\'t given'),
      {
        ...validDefinition,
        inputs: [question, { ...question, name: "topic" }],
      },
      [questionValue],
    ],
    [
      "an input the flow no longer has",
      inputsChanged("Flow input \"topic\" isn't one of the flow's inputs"),
      validDefinition,
      [
        questionValue,
        { inputName: "topic", payload: { kind: "Text", value: "AI" } },
      ],
    ],
  ])(
    "refuses a change to a flow with an active schedule when %s, saying what to do",
    async (_case, advice, definition, scheduleInputs) => {
      mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
        activeSchedule(scheduleInputs),
      ]);

      await expect(update(definition)).rejects.toMatchObject({
        message: expect.stringContaining(`- "Nightly": ${advice}`),
        extensions: { code: "BAD_REQUEST", ...blockedBySchedulesExtension },
      });
      expect(mocks.updateFlowDefinition).not.toHaveBeenCalled();
    },
  );

  it("refuses a change to a flow with an active schedule set up to run another type of flow", async () => {
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      activeSchedule([questionValue]),
    ]);
    mocks.describeSchedule.mockResolvedValue({
      action: { taskQueue: "integration", args: [{}] },
    });

    await expect(update(validDefinition)).rejects.toMatchObject({
      message: expect.stringContaining(
        '- "Nightly": it was added when the flow had no steps that use AI, so it can\'t run a flow that does. Delete it and add it again.',
      ),
      extensions: { code: "BAD_REQUEST", ...blockedBySchedulesExtension },
    });
    expect(mocks.updateFlowDefinition).not.toHaveBeenCalled();
  });

  it("tells a schedule set up to run an AI flow to be paused, not added again, when the flow's steps have all been deleted", async () => {
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      activeSchedule([questionValue]),
    ]);

    await expect(
      update({ ...validDefinition, steps: [] }),
    ).rejects.toMatchObject({
      message: expect.stringContaining(
        '- "Nightly": it can only run the flow once it has steps that use AI again. Pause it to save your changes, and resume it once they\'re added back.',
      ),
      extensions: { code: "BAD_REQUEST", ...blockedBySchedulesExtension },
    });
    expect(mocks.updateFlowDefinition).not.toHaveBeenCalled();
  });

  it("tells a schedule set up to run another type of flow to be added again, not paused, when the flow isn't valid", async () => {
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      activeSchedule([]),
    ]);
    mocks.describeSchedule.mockResolvedValue({
      action: { taskQueue: "integration", args: [{}] },
    });

    await expect(update(unfinishedDefinition)).rejects.toMatchObject({
      message: expect.stringContaining(
        '- "Nightly": it was added when the flow had no steps that use AI, so it can\'t run a flow that does. Delete it and add it again.',
      ),
    });
  });

  it("saves a change to a flow with an active schedule that still fills its inputs", async () => {
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      activeSchedule([questionValue]),
    ]);

    await expect(
      update({
        ...validDefinition,
        inputs: [question, { ...question, name: "topic", required: false }],
      }),
    ).resolves.toMatchObject({ isRunnable: true });
  });
});

describe("archiveFlowDefinitionResolver", () => {
  it("pauses the flow's active schedules before archiving it", async () => {
    const schedule = activeSchedule([]);
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([schedule]);

    await archive();

    expect(mocks.pauseActiveFlowSchedule).toHaveBeenCalledWith(
      graphQLContext,
      expect.objectContaining({ schedule }),
    );
    expect(mocks.archive).toHaveBeenCalledOnce();
    expect(
      mocks.pauseActiveFlowSchedule.mock.invocationCallOrder[0],
    ).toBeLessThan(mocks.archive.mock.invocationCallOrder[0]!);
    expect(mocks.resumePausedFlowSchedule).not.toHaveBeenCalled();
  });

  it("refuses to archive a flow the user can't archive, before pausing its schedules", async () => {
    mocks.checkEntityPermission.mockResolvedValue(false);
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      activeSchedule([]),
    ]);

    await expect(archive()).rejects.toMatchObject({
      extensions: { code: "FORBIDDEN" },
    });
    expect(mocks.pauseActiveFlowSchedule).not.toHaveBeenCalled();
    expect(mocks.archive).not.toHaveBeenCalled();
  });

  it("resumes the schedules it paused if archiving the flow fails", async () => {
    const schedule = activeSchedule([]);
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([schedule]);
    mocks.archive.mockRejectedValueOnce(new Error("Graph unavailable"));

    await expect(archive()).rejects.toThrow("Graph unavailable");
    expect(mocks.resumePausedFlowSchedule).toHaveBeenCalledWith(
      graphQLContext,
      { schedule },
    );
  });

  it("resumes the schedules it paused, and doesn't archive the flow, if pausing another fails", async () => {
    const paused = activeSchedule([], "Nightly");
    const failed = activeSchedule([], "Weekly");
    mocks.getActiveFlowSchedulesOfFlowDefinition.mockResolvedValue([
      paused,
      failed,
    ]);
    mocks.pauseActiveFlowSchedule.mockImplementation(
      (_context: unknown, { schedule }: { schedule: unknown }) =>
        schedule === failed
          ? Promise.reject(new Error("Temporal unavailable"))
          : Promise.resolve(schedule),
    );

    await expect(archive()).rejects.toThrow("Temporal unavailable");
    expect(mocks.archive).not.toHaveBeenCalled();
    expect(mocks.resumePausedFlowSchedule).toHaveBeenCalledExactlyOnceWith(
      graphQLContext,
      { schedule: paused },
    );
  });
});
