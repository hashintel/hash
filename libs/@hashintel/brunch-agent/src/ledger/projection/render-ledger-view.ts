import { questionStatuses } from "../shared/epistemics";

import type { LedgerState } from "./records";

const addressNumber = (address: string) => Number(address.slice(1));

const byAddress = (first: { address: string }, second: { address: string }) =>
  addressNumber(first.address) - addressNumber(second.address);

/**
 * A compact view of the Ledger as plain lines, for the model to read beside
 * the user's message: every entity with its ID, name and kind; the current
 * claims that are not open questions, with origin and status; and the open
 * and conflicted claims, listed only as questions. Superseded claims,
 * reflections, obligations and comments are left out, as is anything the
 * Markdown map adds. Absent for a Ledger with no entities or claims.
 */
export const renderLedgerView = ({
  state,
  revision,
}: {
  state: LedgerState;
  revision: number;
}): string | undefined => {
  const superseded = new Set(
    state.claims.flatMap((claim) => claim.supersedes ?? []),
  );
  const current = state.claims
    .filter((claim) => !superseded.has(claim.address))
    .sort(byAddress);
  const settled = current.filter(
    (claim) => !questionStatuses.has(claim.status),
  );
  const questions = current.filter((claim) =>
    questionStatuses.has(claim.status),
  );
  const entities = [...state.entities].sort(byAddress);
  if (entities.length === 0 && current.length === 0) return undefined;

  return [
    `<ledger-view revision="${revision}">`,
    "The system supplied this view; it lists what the Ledger holds before this message.",
    "",
    "Entities (id · name · kind):",
    ...entities.map(({ address, name, kind }) =>
      [address, name, kind].join(" · "),
    ),
    "",
    "Current claims (id · origin, status · text):",
    ...settled.map(({ address, origin, status, text }) =>
      [address, `${origin}, ${status}`, text].join(" · "),
    ),
    "",
    "Open questions and gaps (id · text):",
    ...questions.map(({ address, text }) => [address, text].join(" · ")),
    "</ledger-view>",
  ].join("\n");
};
