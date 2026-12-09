import * as v from "valibot";

import {
  changePositionOf,
  changeTargets,
  type NetChangeOutcome,
  safeParseNetChangeInput,
} from "../petrinaut/net-change";
import { ledgerAppendSchema, type LedgerAppend } from "./append";

import type { NetElementAddress } from "./construction/reflections";

/** A reflection of a call that is not recorded, by its index in the call, and why. */
export interface NotRecordedReflection {
  readonly reflection: number;
  readonly reason: string;
}

/** The Ledger entries a `net_change` call records, or why the call is refused. */
export type NetChangeLedgerEntries =
  | {
      readonly entries: LedgerAppend["entries"];
      readonly notRecorded: readonly NotRecordedReflection[];
    }
  | { readonly refusal: string };

const outcomeReason = (position: number, outcome?: NetChangeOutcome) => {
  switch (outcome?.status) {
    case undefined:
      return `$m${position} has no recorded outcome.`;
    case "not-attempted":
      return `$m${position} was not attempted.`;
    case "failed":
    case "refused":
      return `$m${position} ${outcome.status}: ${outcome.reason}`;
    default:
      return undefined;
  }
};

/**
 * The `reflection/create` entries a `net_change` call records: one per
 * reflection, with each `$m<n>` replaced by the IDs of the elements the n-th
 * change targets, and every other address as written. With `outcomes`, a
 * reflection is recorded only when each change it names was applied, or left
 * the document as it asked; the others are listed with the reason. Without
 * them, every reflection counts, as before the changes are applied. A `$m<n>`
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
        refusal: `Reflection ${index} names $m${outOfRange}, but this call has ${changes.length} ${changes.length === 1 ? "change" : "changes"} ($m0 to $m${changes.length - 1}).`,
      };
    const unapplied =
      outcomes === undefined
        ? undefined
        : positions
            .map((position) => outcomeReason(position, outcomes[position]))
            .find((reason) => reason !== undefined);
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
      refusal: `The call's reflections are not Ledger reflections: ${batch.issues
        .map(({ message }) => message)
        .join("; ")}`,
    };
  return { entries: batch.output.entries, notRecorded };
};
