import { Array as $Array, Result } from "effect";
import { useMemo } from "react";

import { parseEntityIdTarget } from "@local/hash-graph-sdk/hashql-queries";
import { fullDecisionTimeTemporalAxes } from "@local/hash-graph-sdk/temporal-axes";
import { Program } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import { mapHashqlEntities } from "../../../../../lib/hashql-client";
import { useHashqlProgram } from "../../../../../lib/use-hashql-program";

import type { EntityId } from "@blockprotocol/type-system";
import type { SDCPN } from "@hashintel/petrinaut";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { PetriNet } from "@local/hash-isomorphic-utils/system-types/petrinet";

/**
 * One past revision of a persisted Petri net entity. Index 0 in the
 * returned array is the most recent; the last entry is the oldest.
 */
export type PetriNetRevision = {
  /**
   * ISO timestamp at which this revision started being the truth.
   * Doubles as a stable key for React lists and the "decision-time"
   * coordinate for downstream queries.
   */
  decisionTime: string;
  title: string;
  definition: SDCPN;
};

/**
 * Queries every decision-time edition (live, draft, and archived) of a Petri net entity up to `now`. Ordering by `decisionTime` descending runs on the host after `.collect()`.
 */
const petriNetRevisionsProgram = Draft.program(
  {
    webId: String,
    entityUuid: String,
    now: BigInt,
  },
  ($, { webId, entityUuid, now }) => {
    const { core, graph } = $.modules();
    const { Uuid } = core.uuid;
    const { ActorGroupEntityUuid } =
      graph.modules.types.modules.principal.modules.actor_group.values;
    const { WebId } =
      graph.modules.types.modules.principal.modules.actor_group.modules.web
        .values;
    const { EntityUuid } =
      graph.modules.types.modules.knowledge.modules.entity.values;

    return $.query
      .entities(fullDecisionTimeTemporalAxes(now))
      .filter("vertex", (_, vertex) => {
        const isEntityUuid = $.eq(
          vertex.metadata.record_id.entity_id.entity_uuid,
          EntityUuid(Uuid(entityUuid)),
        );
        const isWebId = $.eq(
          vertex.metadata.record_id.entity_id.web_id,
          WebId(ActorGroupEntityUuid(Uuid(webId))),
        );

        return isEntityUuid.and(isWebId);
      })
      .collect();
  },
).pipe(Result.getOrThrow, Program.program);

const mapEntitiesToRevisions = (
  editions: readonly HashEntity<PetriNet>[],
): PetriNetRevision[] =>
  $Array
    .map(editions, (edition): PetriNetRevision => {
      const title =
        edition.properties["https://hash.ai/@h/types/property-type/title/"];

      const definition = edition.properties[
        "https://hash.ai/@h/types/property-type/definition-object/"
      ] as SDCPN;

      return {
        decisionTime:
          edition.metadata.temporalVersioning.decisionTime.start.limit,
        title,
        definition,
      };
    })
    .sort((left, right) => (left.decisionTime < right.decisionTime ? 1 : -1));

/**
 * Fetches every revision of a single Petri net entity.
 */
export const usePetriNetRevisions = (
  entityId: EntityId | null,
): {
  revisions: PetriNetRevision[];
  refetch: () => Promise<unknown>;
} => {
  const target = useMemo(
    () => (entityId !== null ? parseEntityIdTarget(entityId) : null),
    [entityId],
  );

  const { value, refetch } = useHashqlProgram(
    petriNetRevisionsProgram,
    { webId: target?.webId ?? "", entityUuid: target?.entityUuid ?? "" },
    { skip: target === null },
  );

  const revisions = useMemo<PetriNetRevision[]>(
    () =>
      value ? mapEntitiesToRevisions(mapHashqlEntities<PetriNet>(value)) : [],
    [value],
  );

  return { revisions, refetch };
};
