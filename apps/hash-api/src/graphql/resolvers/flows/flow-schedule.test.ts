import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  createFlowScheduleResolver,
  resumeFlowScheduleResolver,
} from "./flow-schedule";

import type { IntegrationFlowActionDefinitionId } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type {
  ActionStepDefinition,
  FlowInputDefinition,
} from "@local/hash-isomorphic-utils/flows/types";

const mocks = vi.hoisted(() => ({
  createFlowSchedule: vi.fn(),
  createSchedule: vi.fn(),
  describeSchedule: vi.fn(),
  getFlowScheduleById: vi.fn(),
  getRunnableFlowDefinition: vi.fn(),
  resumeFlowSchedule: vi.fn(),
  unpauseSchedule: vi.fn(),
}));

vi.mock("../../../graph/knowledge/system-types/flow-schedule", () => ({
  createFlowSchedule: mocks.createFlowSchedule,
  getFlowScheduleById: mocks.getFlowScheduleById,
  resumeFlowSchedule: mocks.resumeFlowSchedule,
}));

vi.mock("../util", () => ({
  graphQLContextToImpureGraphContext: () => ({}),
}));

const inputs: FlowInputDefinition[] = [
  { name: "query", payloadKind: "Text", array: false, required: true },
  { name: "every", payloadKind: "Duration", array: false, required: false },
  {
    name: "entities",
    payloadKind: "ProposedEntity",
    array: false,
    required: false,
  },
];

vi.mock("./shared/get-runnable-flow-definition", () => ({
  getRunnableFlowDefinition: mocks.getRunnableFlowDefinition,
}));

const webId = "00000000-0000-0000-0000-000000000001";

/* Not an AI step, so the flow is the integration flow the mocks say it is. */
const persistStep = {
  kind: "action",
  stepId: "persist",
  actionDefinitionId: "persistIntegrationEntities",
  description: "",
  inputs: {},
} satisfies ActionStepDefinition<IntegrationFlowActionDefinitionId>;

const graphQLContext = {
  authentication: { actorId: webId },
  temporal: {
    schedule: {
      create: mocks.createSchedule,
      getHandle: () => ({
        describe: mocks.describeSchedule,
        unpause: mocks.unpauseSchedule,
      }),
    },
  },
  user: { accountId: webId },
};

beforeEach(() => {
  mocks.getRunnableFlowDefinition.mockResolvedValue({
    flowDefinition: { inputs, steps: [persistStep] },
    flowType: "integration",
  });
});

const createSchedule = (flowInputs: Record<string, unknown>) =>
  createFlowScheduleResolver(
    {},
    {
      input: {
        name: "Nightly",
        flowDefinitionEntityId:
          "00000000-0000-0000-0000-000000000001~00000000-0000-0000-0000-000000000002",
        webId: "00000000-0000-0000-0000-000000000001",
        scheduleSpec: { type: "interval", intervalMs: 60_000 },
        triggerImmediately: false,
        flowInputs,
      },
    } as never,
    graphQLContext as never,
    {} as never,
  );

const query = { kind: "Text", value: "a" };

describe("createFlowScheduleResolver", () => {
  beforeEach(() => {
    mocks.createFlowSchedule.mockReset().mockResolvedValue({
      properties: {},
      metadata: {
        recordId: {
          entityId:
            "00000000-0000-0000-0000-000000000001~00000000-0000-0000-0000-000000000003",
        },
      },
    });
    mocks.createSchedule.mockReset();
  });

  it("schedules runs with valid inputs, leaving out optional ones", async () => {
    await expect(createSchedule({ query })).resolves.toBe(
      "00000000-0000-0000-0000-000000000003",
    );

    expect(mocks.createSchedule).toHaveBeenCalledWith(
      expect.objectContaining({
        action: expect.objectContaining({
          args: [expect.objectContaining({ flowInputs: { query } })],
        }),
      }),
    );
  });

  it.each([
    {
      problem: "an invalid value, with the path to it",
      flowInputs: {
        query,
        every: { kind: "Duration", value: { amount: 1, unit: "years" } },
      },
      message: `Flow input "every" is invalid at unit: `,
    },
    {
      problem: "a stored payload reference",
      flowInputs: {
        query,
        entities: {
          kind: "ProposedEntity",
          value: {
            __stored: true,
            kind: "ProposedEntity",
            storageKey: "flows/other-run/outputs/step-1",
            array: false,
          },
        },
      },
      message: `Flow input "entities" is invalid: A stored payload reference can only be created by a flow's own steps`,
    },
  ])(
    "rejects $problem before saving the schedule",
    async ({ flowInputs, message }) => {
      await expect(createSchedule(flowInputs)).rejects.toMatchObject({
        message: expect.stringContaining(message),
        extensions: { code: "BAD_REQUEST" },
      });
      expect(mocks.createFlowSchedule).not.toHaveBeenCalled();
      expect(mocks.createSchedule).not.toHaveBeenCalled();
    },
  );

  it("refuses to schedule a flow with no steps, which would take another type of flow once it has some", async () => {
    mocks.getRunnableFlowDefinition.mockResolvedValue({
      flowDefinition: { inputs, steps: [] },
      flowType: "integration",
    });

    await expect(createSchedule({ query })).rejects.toMatchObject({
      message:
        "A flow with no steps can't be scheduled. Add a step to it first.",
      extensions: { code: "BAD_REQUEST" },
    });
    expect(mocks.createFlowSchedule).not.toHaveBeenCalled();
    expect(mocks.createSchedule).not.toHaveBeenCalled();
  });
});

describe("resumeFlowScheduleResolver", () => {
  const scheduleEntityId = `${webId}~00000000-0000-0000-0000-000000000003`;

  const resume = () =>
    resumeFlowScheduleResolver(
      {},
      { scheduleEntityId } as never,
      graphQLContext as never,
      {} as never,
    );

  beforeEach(() => {
    mocks.getFlowScheduleById.mockResolvedValue({
      metadata: { recordId: { entityId: scheduleEntityId } },
      properties: {
        "https://hash.ai/@h/types/property-type/schedule-status/": "paused",
        "https://hash.ai/@h/types/property-type/inputs/": [],
      },
    });
    mocks.describeSchedule.mockResolvedValue({
      action: {
        taskQueue: "integration",
        args: [{ flowDefinitionEntityId: `${webId}~flow` }],
      },
    });
  });

  it("refuses to resume a schedule whose flow no longer takes the inputs it gives, without resuming it", async () => {
    mocks.getRunnableFlowDefinition.mockResolvedValue({
      flowDefinition: {
        name: "Report",
        description: "",
        inputs: [
          { name: "topic", payloadKind: "Text", array: false, required: true },
        ],
        steps: [],
        outputs: [],
      },
    });

    await expect(resume()).rejects.toMatchObject({
      message: expect.stringContaining(
        "- the values it gives the flow's inputs don't fit them any more (Flow input \"topic\" is required, but wasn't given)",
      ),
      extensions: { code: "BAD_REQUEST" },
    });
    expect(mocks.resumeFlowSchedule).not.toHaveBeenCalled();
    expect(mocks.unpauseSchedule).not.toHaveBeenCalled();
  });

  it("tells an AI schedule on a flow without steps to wait for a step before it can be resumed", async () => {
    mocks.describeSchedule.mockResolvedValue({
      action: {
        taskQueue: "ai",
        args: [{ flowDefinitionEntityId: `${webId}~flow` }],
      },
    });
    mocks.getRunnableFlowDefinition.mockResolvedValue({
      flowDefinition: {
        name: "Report",
        description: "",
        inputs: [],
        steps: [],
        outputs: [],
      },
    });

    await expect(resume()).rejects.toMatchObject({
      message: expect.stringContaining(
        "- the flow needs at least one step before this schedule can be resumed. Add one, then try again.",
      ),
      extensions: { code: "BAD_REQUEST" },
    });
    expect(mocks.resumeFlowSchedule).not.toHaveBeenCalled();
    expect(mocks.unpauseSchedule).not.toHaveBeenCalled();
  });
});
