import * as v from "valibot";

import {
  changePositionOf,
  changeTargets,
  type NetChangeOutcome,
  safeParseNetChangeInput,
} from "../petrinaut/net-change";
import { namesId } from "../petrinaut/net-element-ids";
import { ledgerAppendSchema, type LedgerAppend } from "./append";

import type { NetElementAddress } from "./construction/reflections";

/** A reflection of a call that is not recorded, by its index in the call, and why. */
export type NotRecordedReflection = {
  readonly reflection: number;
  readonly reason: string;
};

/**
 * Why a `net_change` call's reasons are refused before any change runs: a
 * `$m<n>` that names no change of the call (`unknown-address`), or an input
 * or reasons a schema rejects (`invalid-input`).
 */
export const netChangeRefusalCodes = [
  "unknown-address",
  "invalid-input",
] as const;

export type NetChangeRefusalCode = (typeof netChangeRefusalCodes)[number];

/** The Ledger entries a `net_change` call records, or why the call is refused. */
export type NetChangeLedgerEntries =
  | {
      readonly entries: LedgerAppend["entries"];
      readonly notRecorded: readonly NotRecordedReflection[];
    }
  | { readonly code: NetChangeRefusalCode; readonly refusal: string };

/**
 * Why a change's outcome keeps a reason that names it from being recorded,
 * or nothing when the change was applied. The one rule for which outcomes a
 * reason may be recorded on: the call's run and the fold both read it
 * through `netChangeLedgerEntries`. A change Petrinaut reports as unchanged
 * left the document as it was, which is not the same as finding it already
 * as the change asked (an arc between the same endpoints at another weight,
 * an update to an element that doesn't exist), so its reason is not
 * recorded either.
 */
const unrecordable = (outcome?: NetChangeOutcome): string | undefined => {
  switch (outcome?.status) {
    case "applied":
      return undefined;
    case undefined:
      return "has no recorded outcome.";
    case "not-attempted":
      return "was not attempted.";
    case "unchanged":
      return `left the net unchanged: ${outcome.reason}`;
    case "failed":
    case "refused":
      return `${outcome.status}: ${outcome.reason}`;
  }
};

/**
 * The `reflection/create` entries a `net_change` call records: one per
 * reflection, with each `$m<n>` replaced by the IDs of the elements the n-th
 * change targets, and every other address as written. With `outcomes`, a
 * reflection is recorded only when each change it names was applied: by
 * `$m<n>`, or by the ID of an element the change targets. The others are
 * listed with the reason. Without them, every reflection counts, as before
 * the changes are applied. A `$m<n>`
 * that names no change of the call refuses the whole call. Pure over the
 * recorded input and outcomes, so the server and the fold derive alike.
 */
export const netChangeLedgerEntries = ({
  input,
  outcomes,
}: {
  readonly input: unknown;
  readonly outcomes?: readonly NetChangeOutcome[];
}): NetChangeLedgerEntries => {
  const parsed = safeParseNetChangeInput(input);
  if (!parsed.success)
    return {
      code: "invalid-input",
      refusal: `The call's input is not one net_change takes: ${parsed.issues
        .map(({ path, message }) => `${path.join(".")}: ${message}`)
        .join("; ")}`,
    };
  const { changes, reflections = [] } = parsed.output;
  const notRecorded: NotRecordedReflection[] = [];
  const entries: unknown[] = [];
  for (const [index, reflection] of reflections.entries()) {
    const addresses = reflection.netElements ?? [];
    const positions = addresses.flatMap(({ id }) => {
      const position = changePositionOf(id);
      return position === undefined ? [] : [position];
    });
    const outOfRange = positions.find((position) => position >= changes.length);
    if (outOfRange !== undefined)
      return {
        code: "unknown-address",
        refusal: `Reflection ${index} names $m${outOfRange}, but this call has ${changes.length} ${changes.length === 1 ? "change" : "changes"} ($m0 to $m${changes.length - 1}).`,
      };
    const unapplied =
      outcomes === undefined
        ? undefined
        : (positions
            .map((position) => {
              const why = unrecordable(outcomes[position]);
              return why === undefined ? undefined : `$m${position} ${why}`;
            })
            .find((reason) => reason !== undefined) ??
          addresses
            .filter(({ id }) => changePositionOf(id) === undefined)
            .flatMap(({ id }) =>
              changes.flatMap((change, position) => {
                const why = unrecordable(outcomes[position]);
                return why !== undefined &&
                  changeTargets(change).some((target) => namesId(id, target))
                  ? [`${id} is a target of $m${position}, which ${why}`]
                  : [];
              }),
            )
            .at(0));
    if (unapplied !== undefined) {
      notRecorded.push({ reflection: index, reason: unapplied });
      continue;
    }
    const netElements: NetElementAddress[] = [
      ...new Set(
        addresses.flatMap(({ id }) => {
          const position = changePositionOf(id);
          const change = position === undefined ? undefined : changes[position];
          return change === undefined ? [id] : changeTargets(change);
        }),
      ),
    ].map((id) => ({ id }));
    const { netElements: _written, ...references } = reflection;
    const payload = {
      ...references,
      ...(netElements.length > 0 ? { netElements } : {}),
    };
    if (
      netElements.length === 0 &&
      (payload.claims?.length ?? 0) +
        (payload.entities?.length ?? 0) +
        (payload.discharges?.length ?? 0) ===
        0
    ) {
      notRecorded.push({
        reflection: index,
        reason: "It names no net element the changes it names target.",
      });
      continue;
    }
    entries.push(["reflection/create", payload]);
  }
  const batch = v.safeParse(ledgerAppendSchema, { entries });
  if (!batch.success)
    return {
      code: "invalid-input",
      refusal: `The call's reflections are not Ledger reflections: ${batch.issues
        .map(({ message }) => message)
        .join("; ")}`,
    };
  return { entries: batch.output.entries, notRecorded };
};
