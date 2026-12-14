import { describe, expect, test } from "vitest";

import { parseEntityIdTarget } from "../src/hashql-queries.js";

import type {
  DraftId,
  EntityId,
  EntityUuid,
  WebId,
} from "@blockprotocol/type-system";

const webUuid = "36fb3cd2-a500-493e-ab1e-e0b3a40839aa" as WebId;
const entityUuidA = "17562306-35b5-4bb1-bda3-1c5ddea833ea" as EntityUuid;
const draftUuid = "22222222-35b5-4bb1-bda3-1c5ddea833ea" as DraftId;

const liveEntityIdA = `${webUuid}~${entityUuidA}` as EntityId;
const draftEntityIdA = `${webUuid}~${entityUuidA}~${draftUuid}` as EntityId;

describe("parseEntityIdTarget", () => {
  test("live entity id", () => {
    expect(parseEntityIdTarget(liveEntityIdA)).toEqual({
      entityId: liveEntityIdA,
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: undefined,
    });
  });

  test("draft entity id", () => {
    expect(parseEntityIdTarget(draftEntityIdA)).toEqual({
      entityId: draftEntityIdA,
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: draftUuid,
    });
  });

  test("upper-case entity id", () => {
    const upperCase = draftEntityIdA.toUpperCase() as EntityId;

    expect(parseEntityIdTarget(upperCase)).toEqual({
      entityId: upperCase,
      webId: webUuid,
      entityUuid: entityUuidA,
      draftId: draftUuid,
    });
  });

  test("malformed entity id rejection", () => {
    expect(() =>
      parseEntityIdTarget("not-a-valid-entity-id" as EntityId),
    ).toThrow("Invalid entityId");
  });

  test("trailing empty draft segment rejection", () => {
    expect(() =>
      parseEntityIdTarget(`${webUuid}~${entityUuidA}~` as EntityId),
    ).toThrow("Invalid entityId");
  });

  test("extra segment rejection", () => {
    expect(() =>
      parseEntityIdTarget(
        `${webUuid}~${entityUuidA}~${draftUuid}~extra` as EntityId,
      ),
    ).toThrow("Invalid entityId");
  });
});
