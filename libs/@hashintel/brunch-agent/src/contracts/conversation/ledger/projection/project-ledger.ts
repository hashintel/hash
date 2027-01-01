import {
  entityKindNames,
  entityKinds,
  entityStages,
  type EntityKind,
  type EntityStage,
} from "../elicitation/entity-kinds";
import {
  add,
  compileClaims,
  type CompiledClaims,
  type ReplacedClaim,
  type StaleReason,
} from "./compile-claims";

import type {
  ClaimRecord,
  CommentRecord,
  EntityRecord,
  LedgerState,
  ObligationRecord,
  ReflectionRecord,
} from "./records";

/** Obligations no reflection has discharged, in recording order. */
export const owedObligations = (ledger: LedgerState): ObligationRecord[] => {
  const discharged = new Set(
    ledger.reflections.flatMap((reflection) => reflection.discharges ?? []),
  );
  return ledger.obligations.filter(
    (obligation) => !discharged.has(obligation.address),
  );
};

/** The user's comments no entry has resolved, in the order they were sent. */
export const openComments = (ledger: LedgerState): CommentRecord[] =>
  ledger.comments.filter((comment) => comment.resolvedBy === undefined);

export interface ProjectedClaim {
  record: ClaimRecord;
  /** What it is to the question it is shown under, such as a partial answer; empty when it needs no saying. */
  lead: string;
  /** The earlier claims it stands in place of, oldest first; worked out when read, so a spread of the claim works it out too. */
  readonly history: readonly ReplacedClaim[];
  /** Why it is stale; empty when it isn't. */
  stale: readonly StaleReason[];
  /** The claims shown beneath it that refine it. */
  refinements: ProjectedClaim[];
}

export interface ProjectedEntity {
  record: EntityRecord;
  /** The claims about it that stand, each nested under one it refines if that is here too. */
  claims: ProjectedClaim[];
  /**
   * Reflections on how the net represents this entity: those naming it, a claim
   * about it that nothing replaced, standing or in question, or a claim one of
   * those replaced, in recording order. Renderers choose whether to
   * show them; the model's Markdown does not, so they are worked out when read.
   */
  readonly reflections: ReflectionRecord[];
}

export interface ProjectedKindGroup {
  kind: EntityKind;
  /** User-facing plural label; the canonical kind stays agent-facing. */
  label: string;
  entities: ProjectedEntity[];
}

export interface ProjectedSection {
  title: string;
  kinds: ProjectedKindGroup[];
}

/** One item under Open questions. */
export interface ProjectedQuestion {
  kind: "open" | "conflicted" | "conflict" | "stale";
  /** Every account of a conflict; otherwise the one claim in question. */
  claims: ProjectedClaim[];
  /** Tentative claims proposed to reconcile a conflict. */
  candidates: ProjectedClaim[];
  context: string;
}

export interface ProjectedObligation {
  record: ObligationRecord;
  /** Names of the entities it concerns. */
  concerns: string[];
}

export interface ProjectedMetObligation extends ProjectedObligation {
  /** The reflections that discharged it, in recording order. */
  dischargedBy: ReflectionRecord[];
}

export interface LedgerProjection {
  title: string;
  sections: ProjectedSection[];
  excluded: ProjectedEntity[];
  questions: ProjectedQuestion[];
  owed: ProjectedObligation[];
  met: ProjectedMetObligation[];
  openComments: CommentRecord[];
  /**
   * Reflections placed nowhere above: under no entity, no claim's entity and
   * no obligation they discharge. Those citing only net elements are here.
   * Worked out when read, from every entity's reflections.
   */
  readonly otherReflections: ReflectionRecord[];
}

const stageTitles: Record<EntityStage, string> = {
  framing: "Framing",
  scope: "Scope",
  input: "Inputs",
  system: "The system",
  output: "Outputs",
  case: "Cases",
};

/** User-facing plural labels; the canonical kind stays agent-facing. */
const kindLabels: Record<EntityKind, string> = {
  purpose: "Purpose",
  appetite: "Session time",
  horizon: "Time spans",
  boundary: "Boundaries",
  lever: "Levers",
  thing: "Items",
  resource: "Resources",
  variable: "Changing quantities",
  signal: "Signals",
  activity: "Activities",
  event: "Events",
  sequence: "Routes",
  rule: "Policies",
  person: "People",
  device: "Devices",
  metric: "Measures",
  objective: "Aims",
  constraint: "Limits",
  case: "Occurrences to reproduce",
};

/** Computes a value on its first read and keeps it. */
const once = <Value extends object>(compute: () => Value) => {
  let value: Value | undefined;
  return () => {
    value ??= compute();
    return value;
  };
};

const addressNumber = (address: string) => Number(address.slice(1));

/**
 * The deterministic fold from committed records to the sectioned view
 * structure. Reflections are construction-mode records: each entity carries
 * the ones about it, and renderers decide whether to show them.
 */
export const projectLedger = (ledger: LedgerState): LedgerProjection => {
  const compiled = compileClaims(ledger.claims);
  const projectClaim = (record: ClaimRecord): ProjectedClaim => ({
    record,
    lead: "",
    get history() {
      return compiled.historyOf(record);
    },
    stale: compiled.stale.get(record.address) ?? [],
    refinements: [],
  });
  const claims = compiled.current.map(projectClaim);
  const claimsAbout = new Map<string, ProjectedClaim[]>();
  for (const claim of claims)
    for (const entity of new Set(claim.record.entities))
      add(claimsAbout, entity, claim);

  const projectEntity = (record: EntityRecord): ProjectedEntity => {
    const about = claimsAbout.get(record.address) ?? [];
    const shown = new Map<string, ProjectedClaim>();
    const top: ProjectedClaim[] = [];
    for (const claim of about) {
      const { address, refines = [] } = claim.record;
      if (!compiled.standing.has(address)) continue;
      const here = projectClaim(claim.record);
      const base = refines.find((earlier) => shown.has(earlier));
      (shown.get(base ?? "")?.refinements ?? top).push(here);
      shown.set(address, here);
    }
    const reflections = once(() => {
      const claimAddresses = new Set(
        about.flatMap(({ record: claim, history }) => [
          claim.address,
          ...history.map(({ record: earlier }) => earlier.address),
        ]),
      );
      return ledger.reflections.filter(
        (reflection) =>
          reflection.entities?.includes(record.address) === true ||
          reflection.claims?.some((claim) => claimAddresses.has(claim)) ===
            true,
      );
    });
    return {
      record,
      claims: top,
      get reflections() {
        return reflections();
      },
    };
  };

  const included = ledger.entities.filter(
    (entity) => entity.status !== "out-of-scope",
  );
  const excluded = ledger.entities
    .filter((entity) => entity.status === "out-of-scope")
    .map(projectEntity);

  const sections = entityStages
    .map((stage) => ({
      title: stageTitles[stage],
      kinds: entityKindNames
        .filter((kind) => entityKinds[kind].stage === stage)
        .map((kind) => ({
          kind,
          label: kindLabels[kind],
          entities: included
            .filter((entity) => entity.kind === kind)
            .sort(
              (first, second) =>
                addressNumber(first.address) - addressNumber(second.address),
            )
            .map(projectEntity),
        }))
        .filter((group) => group.entities.length > 0),
    }))
    .filter((section) => section.kinds.length > 0);

  const names = new Map(
    ledger.entities.map(({ address, name }) => [address, name]),
  );
  const nameOf = (address: string) => names.get(address) ?? address;
  const owed = owedObligations(ledger).map((record) => ({
    record,
    concerns: (record.entities ?? []).map(nameOf),
  }));
  const met = ledger.obligations.flatMap((record) => {
    const dischargedBy = ledger.reflections.filter((reflection) =>
      reflection.discharges?.includes(record.address),
    );
    return dischargedBy.length === 0
      ? []
      : [
          {
            record,
            concerns: (record.entities ?? []).map(nameOf),
            dischargedBy,
          },
        ];
  });

  const otherReflections = once(() => {
    const placed = new Set(
      [
        ...sections.flatMap((section) =>
          section.kinds.flatMap((group) => group.entities),
        ),
        ...excluded,
      ]
        .flatMap((entity) => entity.reflections)
        .concat(met.flatMap((obligation) => obligation.dischargedBy))
        .map((reflection) => reflection.address),
    );
    return ledger.reflections.filter(
      (reflection) => !placed.has(reflection.address),
    );
  });

  return {
    title: ledger.title,
    sections,
    excluded,
    questions: projectQuestions(claims, compiled, nameOf),
    owed,
    met,
    openComments: openComments(ledger),
    get otherReflections() {
      return otherReflections();
    },
  };
};

const questionContexts: Record<ProjectedQuestion["kind"], string> = {
  open: "It matters and is not settled yet.",
  conflicted: "Accounts disagree and nobody has said which holds.",
  conflict: "Accounts disagree and nobody has said which holds.",
  stale: "It rests on a claim that does not stand.",
};

/** Each claim that nothing replaced and that does not stand, once: an item of its own, or part of one. */
const projectQuestions = (
  claims: readonly ProjectedClaim[],
  { conflicts, stale, ...compiled }: CompiledClaims,
  nameOf: (address: string) => string,
): ProjectedQuestion[] => {
  const items = compiled.questions.map((record) => ({
    record,
    claims: [] as ProjectedClaim[],
    candidates: [] as ProjectedClaim[],
    concerns: new Set<string>(),
  }));
  const itemOf = new Map(items.map((item) => [item.record.address, item]));
  const byAddress = new Map(
    claims.map((claim) => [claim.record.address, claim]),
  );
  for (const claim of claims) {
    const { address, entities } = claim.record;
    const answered = compiled.answers.get(address);
    const item = itemOf.get(compiled.shownWith(address));
    // Only a claim that stands has none.
    if (item === undefined) continue;
    if (answered !== undefined) {
      const base = byAddress.get(answered);
      if (base?.record.status === "open") claim.lead = "Partial answer: ";
      base?.refinements.push(claim);
    } else if (compiled.candidates.has(address)) {
      claim.lead = "Proposed reconciliation: ";
      item.candidates.push(claim);
    } else item.claims.push(claim);
    itemOf.set(address, item);
    for (const entity of entities) item.concerns.add(nameOf(entity));
  }
  return items.map(({ record: { address, status }, concerns, ...item }) => {
    const kind = conflicts.has(address)
      ? "conflict"
      : stale.has(address)
        ? "stale"
        : status === "open"
          ? "open"
          : "conflicted";
    const names = [...concerns].join(", ");
    const context = `${questionContexts[kind]}${names && ` Concerns: ${names}.`}`;
    return { ...item, kind, context };
  });
};
