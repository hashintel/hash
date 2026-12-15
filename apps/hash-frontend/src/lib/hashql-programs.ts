import { Array as $Array, Order, Result, pipe } from "effect";

import { parseEntityIdTarget } from "@local/hash-graph-sdk/hashql-queries";
import { timeInstantTemporalAxes } from "@local/hash-graph-sdk/temporal-axes";
import { Program } from "@local/hashql";
import * as Draft from "@local/hashql/Draft";

import type { EntityId } from "@blockprotocol/type-system";

/** Combines `values` pairwise into a tree, which nests none of them deeper than ⌈log₂⌉ of their number. */
const combineBalanced = <A>(
  values: $Array.NonEmptyReadonlyArray<A>,
  combine: (left: A, right: A) => A,
): A =>
  $Array.isReadonlyArrayNonEmpty($Array.tailNonEmpty(values))
    ? combineBalanced(
        $Array.map($Array.chunksOf(values, 2), ([first, ...others]) =>
          $Array.reduce(others, first, combine),
        ),
        combine,
      )
    : $Array.headNonEmpty(values);

/**
 * Queries the edition at `now` of every entity that has the UUID of one of `entityIds`, in any web
 * and archived or not.
 *
 * `includeDrafts` adds the drafts of those entities to the live ones.
 *
 * Two lists with the same UUIDs make the same program.
 */
// TODO(BE-659): take the UUIDs as an input, so that one program reads every list
export const entitiesByUuidsProgram = (
  entityIds: readonly EntityId[],
  { includeDrafts }: { readonly includeDrafts: boolean },
) => {
  const entityUuids = pipe(
    entityIds,
    $Array.map((entityId) => parseEntityIdTarget(entityId).entityUuid),
    $Array.dedupe,
    $Array.sort(Order.String),
  );

  return Draft.program({ now: BigInt }, ($, { now }) => {
    const { core, graph } = $.modules();
    const { Uuid } = core.uuid;
    const { EntityUuid } =
      graph.modules.types.modules.knowledge.modules.entity.values;

    return $.query
      .entities(timeInstantTemporalAxes(now))
      .filter("vertex", (_, vertex) => {
        const entityId = vertex.metadata.record_id.entity_id;

        const hasUuid = $Array.match(
          $Array.map(entityUuids, (entityUuid) =>
            $.eq(entityId.entity_uuid, EntityUuid(Uuid($.literal(entityUuid)))),
          ),
          {
            onEmpty: () => $.literal(false),
            // The Graph's parser limits how deep a program nests.
            onNonEmpty: (conditions) =>
              combineBalanced(conditions, (left, right) => left.or(right)),
          },
        );

        // With the draft comparison first, Postgres compares the UUIDs in one `OR`. The other
        // order repeats the draft comparison for each UUID in a `CASE`.
        return includeDrafts
          ? hasUuid
          : $.and($.isNone(entityId.draft_id), hasUuid);
      })
      .collect();
  }).pipe(Result.getOrThrow, Program.program);
};
