import { code, h1, h2, h3, ul } from "md-pen";

import type { StaleReason } from "./compile-claims";
import type {
  LedgerProjection,
  ProjectedClaim,
  ProjectedEntity,
  ProjectedObligation,
  ProjectedQuestion,
} from "./project-ledger";

type ListItems = (string | ListItems)[];

const codes = (addresses: readonly string[]) =>
  addresses.map((address) => code(address)).join(", ");

const tag = (address: string) => ` ${code(address)}`;

const staleReason = ({ rests, on, problem, see }: StaleReason) => {
  const now = codes([...see]);
  return `It ${rests} ${code(on.address)}, which ${problem}${now && `: see ${now}`}.`;
};

const claimLine = ({ record, lead, stale }: ProjectedClaim) => {
  const mark = stale.length > 0 ? " \u00b7 stale" : "";
  return `${lead}${record.text} \u2014 ${record.origin} \u00b7 ${record.status}${mark}${tag(record.address)}`;
};

const itemsBeneath = ({ stale, refinements }: ProjectedClaim): ListItems => [
  ...stale.map(staleReason),
  ...refinements.flatMap(claimItems),
];

const claimItems = (claim: ProjectedClaim): ListItems => {
  const beneath = itemsBeneath(claim);
  return [claimLine(claim), ...(beneath.length > 0 ? [beneath] : [])];
};

const entityItems = (entity: ProjectedEntity, withKind = false): ListItems => {
  const { record, claims } = entity;
  const kindNote = withKind ? `${record.kind} \u00b7 ` : "";
  const externalNote = record.external ? "external \u00b7 " : "";
  const heading = `**${record.name}** \u2014 ${kindNote}${externalNote}${record.origin} \u00b7 ${record.status}${tag(record.address)}`;
  if (claims.length === 0) return [heading];
  return [heading, claims.flatMap(claimItems)];
};

const questionItems = ({
  kind,
  claims,
  candidates,
  context,
}: ProjectedQuestion): ListItems => {
  const proposals = candidates.map((claim) => ({
    ...claim,
    lead: `Proposed to reconcile ${codes(claim.record.reconciles ?? [])}: `,
  }));
  if (kind === "conflict")
    return [context, [...claims, ...proposals].flatMap(claimItems)];
  return claims.flatMap((claim) => [
    kind === "stale"
      ? claimLine(claim)
      : `${claim.record.text}${tag(claim.record.address)}`,
    [context, ...itemsBeneath(claim)],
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
      blocks.push(ul(group.entities.flatMap((entity) => entityItems(entity))));
    }
  }
  if (projection.questions.length > 0) {
    blocks.push(h2("Open questions"));
    blocks.push(
      ul(projection.questions.flatMap((question) => questionItems(question))),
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
      ul(projection.excluded.flatMap((entity) => entityItems(entity, true))),
    );
  }
  return blocks.join("\n\n");
};
