import { describe, expect, it, vi } from "vitest";

import { getFlowRunEntityByWorkflowId } from "./get-flow-run-entity-by-workflow-id.js";
import { saveOpenInputRequests } from "./save-open-input-requests.js";

import type { OpenInputRequestChange } from "./save-open-input-requests.js";
import type { PropertyPatchOperation } from "@blockprotocol/type-system";
import type { ExternalInputRequest } from "@local/hash-isomorphic-utils/flows/types";

vi.mock("./get-flow-run-entity-by-workflow-id.js", () => ({
  getFlowRunEntityByWorkflowId: vi.fn(),
}));

const property = "https://hash.ai/@h/types/property-type/open-input-request/";
const decision = (requestId: string): ExternalInputRequest => ({
  type: "decision",
  stepId: requestId,
  requestId,
  raisedAt: new Date(0).toISOString(),
  data: { question: "Approve?", choices: [], context: "界".repeat(390_000) },
});

describe("open request Graph patches", () => {
  const write = async (
    saved: ExternalInputRequest[] | undefined,
    change: OpenInputRequestChange,
  ) => {
    const patch =
      vi.fn<
        (
          graph: unknown,
          auth: unknown,
          update: { propertyPatches: PropertyPatchOperation[] },
        ) => Promise<void>
      >();
    vi.mocked(getFlowRunEntityByWorkflowId).mockResolvedValue({
      properties: { [property]: saved },
      metadata: { recordId: { entityId: "run", editionId: "edition-1" } },
      patch,
    } as never);
    await saveOpenInputRequests({
      graphApiClient: {} as never,
      temporalWorkflowId: "run",
      userAuthentication: { actorId: "actor" as never },
      change,
    });
    return patch.mock.calls[0]?.[2].propertyPatches;
  };
  it("adds only the incoming request and replaces it at the same index on retry", async () => {
    const saved = [decision("b"), decision("a")];
    const change = { opened: decision("c") };
    const patches = await write(saved, change);
    expect(patches).toMatchObject([
      {
        op: "add",
        path: [property, 0],
        property: { value: { requestId: "c" } },
      },
    ]);
    expect(Buffer.byteLength(JSON.stringify(patches))).toBeLessThan(
      2 * 1024 * 1024,
    );
    expect(await write([change.opened, ...saved], change)).toMatchObject([
      { op: "replace", path: [property, 0] },
    ]);
    expect(await write(undefined, change)).toMatchObject([
      {
        op: "add",
        path: [property],
        property: { value: [{ value: { requestId: "c" } }] },
      },
    ]);
  });
  it("removes precisely the closed request and skips a retried removal", async () => {
    const change = { removedRequestId: "a" };
    expect(await write([decision("b"), decision("a")], change)).toEqual([
      { op: "remove", path: [property, 1] },
    ]);
    expect(await write([decision("b")], change)).toBeUndefined();
  });
  it("rechecks the request ID when reset changes the edition before a removal", async () => {
    const stale = vi.fn().mockRejectedValue(
      Object.assign(new Error("edition changed"), {
        status: { code: "ABORTED", contents: [] },
      }),
    );
    const current = vi.fn();
    const getEntity = vi.mocked(getFlowRunEntityByWorkflowId);
    getEntity
      .mockResolvedValueOnce({
        properties: { [property]: [decision("a"), decision("b")] },
        metadata: { recordId: { entityId: "run", editionId: "old" } },
        patch: stale,
      } as never)
      .mockResolvedValueOnce({
        properties: { [property]: [decision("b")] },
        metadata: { recordId: { entityId: "run", editionId: "new" } },
        patch: current,
      } as never);
    await saveOpenInputRequests({
      graphApiClient: {} as never,
      temporalWorkflowId: "run",
      userAuthentication: { actorId: "actor" as never },
      change: { removedRequestId: "a" },
    });
    expect(stale.mock.calls[0]?.[2]).toMatchObject({
      expectedEditionId: "old",
      propertyPatches: [{ op: "remove", path: [property, 0] }],
    });
    expect(current).not.toHaveBeenCalled();
  });
});
