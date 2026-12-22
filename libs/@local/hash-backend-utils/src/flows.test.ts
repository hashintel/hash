import { beforeEach, describe, expect, it, vi } from "vitest";

import { FlowRunStatus } from "@local/hash-isomorphic-utils/graphql/api-types.gen";

import { getFlowRuns } from "./flows.js";

import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";

const mocks = vi.hoisted(() => ({
  queryEntities: vi.fn(),
  summarizeEntities: vi.fn(),
  getFlowRunLinks: vi.fn(),
}));

vi.mock("@local/hash-graph-sdk/entity", () => ({
  queryEntities: mocks.queryEntities,
  summarizeEntities: mocks.summarizeEntities,
}));
vi.mock("./flows/shared/get-flow-run-links.js", () => ({
  getFlowRunLinks: mocks.getFlowRunLinks,
}));

/** The second page of running runs, after the graph's cursor `["first"]`. */
const getSecondPage = (includeCount?: boolean) =>
  getFlowRuns({
    authentication: { actorId: "viewer" as ActorEntityUuid },
    filters: {
      executionStatus: FlowRunStatus.Running,
      cursor: JSON.stringify(["first"]),
      limit: 10,
    },
    graphApiClient: {} as GraphApi,
    ...(includeCount === undefined ? {} : { includeCount }),
  });

describe("getFlowRuns", () => {
  beforeEach(() => {
    mocks.queryEntities
      .mockReset()
      .mockResolvedValue({ entities: [], cursor: ["second"] });
    mocks.summarizeEntities.mockReset().mockResolvedValue({ count: 42 });
    mocks.getFlowRunLinks.mockReset().mockResolvedValue(new Map());
  });

  it("counts every run that matches by default, with the page's filter", async () => {
    await expect(getSecondPage()).resolves.toStrictEqual({
      flowRuns: [],
      totalCount: 42,
      nextCursor: JSON.stringify(["second"]),
    });

    expect(mocks.summarizeEntities).toHaveBeenCalledOnce();
    expect(mocks.summarizeEntities.mock.calls[0]?.[2]).toMatchObject({
      filter: (mocks.queryEntities.mock.calls[0]?.[2] as { filter: unknown })
        .filter,
      includeCount: true,
    });
  });

  it("reads the same page without the query that counts, when asked not to count", async () => {
    await getSecondPage(true);
    const countedPageQuery = mocks.queryEntities.mock.calls[0];
    mocks.queryEntities.mockClear();
    mocks.summarizeEntities.mockClear();

    await expect(getSecondPage(false)).resolves.toStrictEqual({
      flowRuns: [],
      totalCount: null,
      nextCursor: JSON.stringify(["second"]),
    });

    expect(mocks.summarizeEntities).not.toHaveBeenCalled();
    expect(mocks.queryEntities.mock.calls).toStrictEqual([countedPageQuery]);
  });

  it("leaves out a run it can't describe, and keeps the rest of the page", async () => {
    const run = (uuid: string, properties: Record<string, unknown>) => ({
      metadata: {
        recordId: { entityId: `web~${uuid}` },
        temporalVersioning: {
          decisionTime: { start: { limit: "2026-12-18T10:00:00.000Z" } },
        },
      },
      properties: {
        "https://hash.ai/@h/types/property-type/status/": FlowRunStatus.Running,
        "https://hash.ai/@h/types/property-type/started-at/":
          "2026-12-18T09:00:00.000Z",
        "https://hash.ai/@h/types/property-type/inputs/": [],
        ...properties,
      },
    });
    mocks.queryEntities.mockResolvedValue({
      entities: [
        run("complete", {}),
        run("not-started", {
          "https://hash.ai/@h/types/property-type/started-at/": undefined,
        }),
        run("hidden-definition", {}),
      ],
      cursor: ["second"],
    });
    mocks.getFlowRunLinks.mockResolvedValue(
      new Map(
        ["complete", "not-started", "hidden-definition"].map((uuid) => [
          `web~${uuid}`,
          {
            flowDefinitionEntityId:
              uuid === "hidden-definition" ? null : "web~definition",
            flowTriggerId: null,
          },
        ]),
      ),
    );

    const { flowRuns, nextCursor } = await getSecondPage(false);

    expect(
      flowRuns.map(({ flowRunEntityId }) => flowRunEntityId),
    ).toStrictEqual(["web~complete"]);
    expect(nextCursor).toBe(JSON.stringify(["second"]));
  });
});
