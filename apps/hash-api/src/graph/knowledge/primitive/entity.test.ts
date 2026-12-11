import { beforeEach, describe, expect, it, vi } from "vitest";

import { updateEntities, updateEntity } from "./entity";

import type { ImpureGraphContext } from "../../context-types";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

const flowRunEntityTypeId = "https://hash.ai/@h/types/entity-type/flow-run/v/3";
const workflowIdPropertyBaseUrl =
  "https://hash.ai/@h/types/property-type/workflow-id/";

const mocks = vi.hoisted(() => ({
  patch: vi.fn(),
  patchEntities: vi.fn(),
}));

const context = {
  graphApi: { patchEntities: mocks.patchEntities },
  provenance: {},
} as unknown as ImpureGraphContext<false, true>;

const authentication = { actorId: "user" } as never;

/** An entity of `entityTypeId`, whose patches are recorded instead of sent to the graph. */
const entityOfType = (entityTypeId: string) =>
  ({
    metadata: {
      recordId: { entityId: "web~entity" },
      entityTypeIds: [entityTypeId],
    },
    properties: {},
    patch: mocks.patch,
    preparePatch: (params: unknown) => params,
  }) as unknown as HashEntity;

const workflowIdPatch = {
  op: "add" as const,
  path: [workflowIdPropertyBaseUrl],
  property: { value: "another-workflow" },
} as never;

describe("updateEntity", () => {
  beforeEach(() => {
    mocks.patch.mockReset();
    mocks.patch.mockResolvedValue({});
  });

  it("doesn't point a flow run at another workflow", async () => {
    await expect(
      updateEntity(context, authentication, {
        entity: entityOfType(flowRunEntityTypeId),
        propertyPatches: [workflowIdPatch],
      }),
    ).rejects.toThrow("workflow can't be changed");

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("doesn't replace a flow run's properties as a whole", async () => {
    await expect(
      updateEntity(context, authentication, {
        entity: entityOfType(flowRunEntityTypeId),
        propertyPatches: [
          { op: "replace", path: [], property: { value: {} } } as never,
        ],
      }),
    ).rejects.toThrow("workflow can't be changed");

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("doesn't make an entity into a flow run", async () => {
    await expect(
      updateEntity(context, authentication, {
        entity: entityOfType(
          "https://hash.ai/@h/types/entity-type/document/v/1",
        ),
        entityTypeIds: [flowRunEntityTypeId],
      }),
    ).rejects.toThrow("can't be made into a flow run");

    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it("still renames a flow run", async () => {
    await updateEntity(context, authentication, {
      entity: entityOfType(flowRunEntityTypeId),
      propertyPatches: [
        {
          op: "add",
          path: [
            "https://blockprotocol.org/@blockprotocol/types/property-type/name/",
          ],
          property: { value: "Renamed" },
        } as never,
      ],
    });

    expect(mocks.patch).toHaveBeenCalledOnce();
  });
});

describe("updateEntities", () => {
  beforeEach(() => {
    mocks.patchEntities.mockReset();
  });

  it("doesn't point a flow run at another workflow among other updates", async () => {
    await expect(
      updateEntities(context, authentication, [
        {
          entity: entityOfType(
            "https://hash.ai/@h/types/entity-type/document/v/1",
          ),
          propertyPatches: [],
        },
        {
          entity: entityOfType(flowRunEntityTypeId),
          propertyPatches: [workflowIdPatch],
        },
      ]),
    ).rejects.toThrow("workflow can't be changed");

    expect(mocks.patchEntities).not.toHaveBeenCalled();
  });
});
