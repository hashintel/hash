import { code, h1, h2, h3, ul } from "md-pen";

import type { StaleReason } from "./compile-claims";
import type {
  LedgerProjection,
  ProjectedClaim,
  ProjectedEntity,
  ProjectedObligation,
  ProjectedQuestion,
} from "./project-ledger";

const codes = (addresses: readonly string[]) =>
  addresses.map((address) => code(address)).join(", ");

const tag = (address: string) => ` ${code(address)}`;

const staleReason = ({ rests, on, problem, see }: StaleReason) => {
  const now = codes([...see]);
  return `It ${rests} ${code(on.address)}, which ${problem}${now && `: see ${now}`}.`;
};

/** A claim without its history, which Markdown doesn't show and which costs to read. */
type ShownClaim = Omit<ProjectedClaim, "history">;

const claimLine = ({ record, lead, stale }: ShownClaim) => {
  const mark = stale.length > 0 ? " \u00b7 stale" : "";
  return `${lead}${record.text} \u2014 ${record.origin} \u00b7 ${record.status}${mark}${tag(record.address)}`;
};

/** One list item as `ul` writes it, `depth` levels down. */
const item = (text: string, depth = 0) => {
  const indent = "  ".repeat(depth);
  return `${indent}${ul([text]).replaceAll("\n", `\n${indent}`)}`;
};

/** The claims with what is beneath each. Refinements can nest thousands deep, so this and `item` stand in for a nested `ul`, which recurses. */
const claimItems = (claims: readonly ShownClaim[], depth: number) => {
  const items: string[] = [];
  const waiting = claims.map((claim) => ({ claim, depth })).toReversed();
  for (let next = waiting.pop(); next; next = waiting.pop()) {
    const { claim, depth: level } = next;
    items.push(item(claimLine(claim), level));
    for (const reason of claim.stale)
      items.push(item(staleReason(reason), level + 1));
    for (const refinement of claim.refinements.toReversed())
      waiting.push({ claim: refinement, depth: level + 1 });
  }
  return items;
};

const entityItems = (entity: ProjectedEntity, withKind = false): string[] => {
  const { record, claims } = entity;
  const kindNote = withKind ? `${record.kind} \u00b7 ` : "";
  const externalNote = record.external ? "external \u00b7 " : "";
  const heading = `**${record.name}** \u2014 ${kindNote}${externalNote}${record.origin} \u00b7 ${record.status}${tag(record.address)}`;
  return [item(heading), ...claimItems(claims, 1)];
};

const questionItems = ({
  kind,
  claims,
  candidates,
  context,
}: ProjectedQuestion): string[] => {
  const proposals = candidates.map(
    ({ record, stale, refinements }): ShownClaim => ({
      record,
      lead: `Proposed to reconcile ${codes(record.reconciles ?? [])}: `,
      stale,
      refinements,
    }),
  );
  if (kind === "conflict")
    return [item(context), ...claimItems([...claims, ...proposals], 1)];
  return claims.flatMap((claim) => [
    item(
      kind === "stale"
        ? claimLine(claim)
        : `${claim.record.text}${tag(claim.record.address)}`,
    ),
    item(context, 1),
    ...claim.stale.map((reason) => item(staleReason(reason), 1)),
    ...claimItems(claim.refinements, 1),
  ]);
};

const obligationLine = ({ record, concerns }: ProjectedObligation) => {
  const about = concerns.length > 0 ? ` \u2014 ${concerns.join(", ")}` : "";
  const tests =
    (record.claims?.length ?? 0) > 0
      ? ` \u00b7 tests ${codes(record.claims ?? [])}`
      : "";
  return `${record.text}${about}${tests}${tag(record.address)}`;
};

/**
 * The Ledger as Markdown for the model: the projection's structure with record
 * addresses and canonical kind tokens inline, so freeform references resolve
 * to records.
 */
export const renderLedgerMarkdown = (projection: LedgerProjection): string => {
  const blocks: string[] = [h1(projection.title)];
  for (const section of projection.sections) {
    blocks.push(h2(section.title));
    for (const group of section.kinds) {
      blocks.push(h3(`${group.label} ${code(group.kind)}`));
      blocks.push(
        group.entities.flatMap((entity) => entityItems(entity)).join("\n"),
      );
    }
  }
  if (projection.questions.length > 0) {
    blocks.push(h2("Open questions"));
    blocks.push(
      projection.questions
        .flatMap((question) => questionItems(question))
        .join("\n"),
    );
  }
  if (projection.owed.length > 0) {
    blocks.push(h2("Checks still owed"));
    blocks.push(
      ul(projection.owed.map((obligation) => obligationLine(obligation))),
    );
  }
  if (projection.met.length > 0) {
    blocks.push(h2("Checks met"));
    blocks.push(
      ul(
        projection.met.flatMap((obligation) => [
          obligationLine(obligation),
          obligation.dischargedBy.map(
            (reflection) => `${reflection.text}${tag(reflection.address)}`,
          ),
        ]),
      ),
    );
  }
  if (projection.openComments.length > 0) {
    blocks.push(h2("Open comments"));
    blocks.push(
      ul(
        projection.openComments.map(
          ({ id, text, records }) =>
            `${text} \u2014 on ${codes(records)}${tag(id)}`,
        ),
      ),
    );
  }
  if (projection.excluded.length > 0) {
    blocks.push(h2("Excluded from the model"));
    blocks.push(
      projection.excluded
        .flatMap((entity) => entityItems(entity, true))
        .join("\n"),
    );
  }
  return blocks.join("\n\n");
};
