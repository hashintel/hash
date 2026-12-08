import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateEntityResolver } from "./entity";

import type { EntityId } from "@blockprotocol/type-system";

const mocks = vi.hoisted(() => ({
  getLatestEntityById: vi.fn(),
  updateEntity: vi.fn(),
}));

vi.mock("../../../../graph/knowledge/primitive/entity", () => ({
  getLatestEntityById: mocks.getLatestEntityById,
  updateEntity: mocks.updateEntity,
}));

const flowRunEntityId = "web~run" as EntityId;

const update = (
  propertyPatches: { op: string; path: string[]; property?: unknown }[],
  entityTypeIds?: string[],
) =>
  updateEntityResolver(
    {},
    {
      entityUpdate: {
        entityId: flowRunEntityId,
        propertyPatches,
        entityTypeIds,
      },
    } as never,
    {
      authentication: { actorId: "user" },
      dataSources: {},
      user: {
        isAccountSignupComplete: true,
        entity: { metadata: { recordId: { entityId: "web~user" } } },
      },
    } as never,
    {} as never,
  );

const givenEntityOfType = (entityTypeId: string) =>
  mocks.getLatestEntityById.mockResolvedValue({
    metadata: {
      recordId: { entityId: flowRunEntityId },
      entityTypeIds: [entityTypeId],
    },
  });

describe("updateEntityResolver", () => {
  beforeEach(() => {
    mocks.updateEntity.mockReset();
    mocks.updateEntity.mockResolvedValue({});
  });

  it("doesn't point a flow run at another workflow", async () => {
    givenEntityOfType("https://hash.ai/@h/types/entity-type/flow-run/v/3");

    await expect(
      update([
        {
          op: "add",
          path: ["https://hash.ai/@h/types/property-type/workflow-id/"],
          property: { value: "another-workflow" },
        },
      ]),
    ).rejects.toThrow("workflow can't be changed");

    expect(mocks.updateEntity).not.toHaveBeenCalled();
  });

  it("doesn't make an entity into a flow run", async () => {
    givenEntityOfType("https://hash.ai/@h/types/entity-type/document/v/1");

    await expect(
      update([], ["https://hash.ai/@h/types/entity-type/flow-run/v/3"]),
    ).rejects.toThrow("can't be made into a flow run");

    expect(mocks.updateEntity).not.toHaveBeenCalled();
  });

  it("still renames a flow run", async () => {
    givenEntityOfType("https://hash.ai/@h/types/entity-type/flow-run/v/3");

    await update([
      {
        op: "add",
        path: [
          "https://blockprotocol.org/@blockprotocol/types/property-type/name/",
        ],
        property: { value: "Renamed" },
      },
    ]);

    expect(mocks.updateEntity).toHaveBeenCalledOnce();
  });
});
