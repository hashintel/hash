import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  handleUpdateEntity,
  PlaceholderResultsMap,
} from "./update-block-collection-actions";

import type * as entityModule from "../../../../graph/knowledge/primitive/entity";
import type { User } from "../../../../graph/knowledge/system-types/user";
import type { EntityId } from "@blockprotocol/type-system";

const mocks = vi.hoisted(() => ({
  getLatestEntityById: vi.fn(),
  patch: vi.fn(),
}));

/* The entity is looked up with a mock, but updated with the real `updateEntity`, whose guards the update must pass. */
vi.mock(
  "../../../../graph/knowledge/primitive/entity",
  async (importOriginal) => ({
    ...(await importOriginal<typeof entityModule>()),
    getLatestEntityById: mocks.getLatestEntityById,
  }),
);

const flowRunEntityId = "web~run" as EntityId;

const updateFlowRun = (properties: Record<string, string>) =>
  handleUpdateEntity(
    { graphApi: {}, provenance: {}, uploadProvider: {} } as never,
    {
      user: { accountId: "user" } as User,
      action: { entityId: flowRunEntityId, properties },
      placeholderResults: new PlaceholderResultsMap(),
    },
  );

describe("handleUpdateEntity", () => {
  beforeEach(() => {
    mocks.patch.mockReset();
    mocks.patch.mockResolvedValue({});
    mocks.getLatestEntityById.mockResolvedValue({
      metadata: {
        recordId: { entityId: flowRunEntityId },
        entityTypeIds: ["https://hash.ai/@h/types/entity-type/flow-run/v/3"],
      },
      properties: {},
      patch: mocks.patch,
    });
  });

  it("doesn't point a flow run at another workflow", async () => {
    await expect(
      updateFlowRun({
        "https://hash.ai/@h/types/property-type/workflow-id/":
          "another-workflow",
      }),
    ).rejects.toThrow("workflow can't be changed");

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("still renames a flow run", async () => {
    await updateFlowRun({
      "https://blockprotocol.org/@blockprotocol/types/property-type/name/":
        "Renamed",
    });

    expect(mocks.patch).toHaveBeenCalledOnce();
  });
});
