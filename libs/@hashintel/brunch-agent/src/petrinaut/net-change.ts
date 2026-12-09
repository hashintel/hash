import * as v from "valibot";
import { z } from "zod";

import {
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";
import {
  mutationActionInputSchemas,
  petrinautAiTools,
  type PetrinautAiMutationToolName,
} from "@hashintel/petrinaut-core/ai";

import {
  claimIdSchema,
  entityIdSchema,
  obligationIdSchema,
  resolvesField,
} from "../ledger/shared/references";

import type { ArcEndpoint } from "@hashintel/petrinaut-core";

/**
 * The mutations that only move nodes on the canvas. Layout credits no
 * element, so these stay tools of their own.
 */
export const layoutMutationNames = [
  "commitNodePositions",
  "updateComponentInstancePosition",
  "updatePlacePosition",
  "updateTransitionPosition",
] as const satisfies readonly PetrinautAiMutationToolName[];

export type NetChangeToolName =
  | Exclude<PetrinautAiMutationToolName, (typeof layoutMutationNames)[number]>
  | "setNetTitle";

/**
 * The canonical net-change tools a `net_change` call can name: every mutation
 * that changes what an element means, and the net's title.
 */
export const netChangeToolNames: readonly NetChangeToolName[] = [
  ...(
    Object.keys(mutationActionInputSchemas) as PetrinautAiMutationToolName[]
  ).filter(
    (name): name is Exclude<NetChangeToolName, "setNetTitle"> =>
      !(layoutMutationNames as readonly string[]).includes(name),
  ),
  "setNetTitle",
];

export const isNetChangeToolName = (name: string): name is NetChangeToolName =>
  (netChangeToolNames as readonly string[]).includes(name);

type MutationSchemas = typeof mutationActionInputSchemas;

/** Each change's input schema: the input its own tool takes. */
export const netChangeInputSchemas: {
  readonly [Name in NetChangeToolName]: Name extends keyof MutationSchemas
    ? MutationSchemas[Name]
    : (typeof petrinautAiTools)["setNetTitle"]["inputSchema"];
} = {
  ...mutationActionInputSchemas,
  setNetTitle: petrinautAiTools.setNetTitle.inputSchema,
};

/** One change, a canonical call: the tool's name and its parsed input. */
export type NetChange = {
  readonly [Name in NetChangeToolName]: readonly [
    Name,
    z.output<(typeof netChangeInputSchemas)[Name]>,
  ];
}[NetChangeToolName];

/** A change by position in its call: `$m<n>` names the n-th change, from zero. */
export const changePositionPattern = /^\$m(0|[1-9]\d*)$/;

/** The position an element ID names, if it names one. */
export const changePositionOf = (id: string): number | undefined => {
  const match = changePositionPattern.exec(id);
  return match?.[1] === undefined ? undefined : Number(match[1]);
};

export const netChangeReflectionSchema = v.pipe(
  v.strictObject({
    text: v.pipe(
      v.string(),
      v.minLength(1),
      v.description(
        "The reflection itself: why an accepted change was made, what referenced net elements represent, and any consequential approximation or omission, not a restatement of the change or its element descriptions. A stand-in or approximation a reported result rests on also gets an obligation in the exchange's closing ledger_commit, naming the run that would test it. Do not repeat tool outcomes (accepted, read back, diagnostics clean, not yet run) or revision IDs.",
      ),
    ),
    netElements: v.optional(
      v.pipe(
        v.array(
          v.pipe(
            v.strictObject({
              id: v.pipe(
                v.string(),
                v.minLength(1),
                v.description(
                  "A change in this call by its position: $m<n> names the element the n-th item of `changes` (zero-based) creates or changes. For an element no change in this call touches, the ID you gave it when you created it, or for an element you did not create the ID from an inspection; never a display name or Ledger entity ID.",
                ),
              ),
            }),
            v.description(
              "An address of a net element by its ID, or of a change in this call by its position. The system looks up the element's kind.",
            ),
          ),
        ),
        v.description(
          "Addresses of the observed net elements this reflection concerns, or changes in this call by position.",
        ),
      ),
    ),
    claims: v.optional(
      v.pipe(
        v.array(claimIdSchema),
        v.description(
          "Existing claims this reflection's reason rests on, such as those the exchange's opening commit recorded. Cite them here instead of restating them in the text.",
        ),
      ),
    ),
    entities: v.optional(
      v.pipe(
        v.array(entityIdSchema),
        v.description(
          "Existing entities this reflection concerns that its claims do not already reach. Cite them here instead of restating them in the text.",
        ),
      ),
    ),
    discharges: v.optional(
      v.pipe(
        v.array(obligationIdSchema),
        v.description(
          "Existing obligations this reflection discharges. The text names the run, calculation or inspection that met each one, with its observed result, the USER's explicit waiver, or the model change that left no result resting on it.",
        ),
      ),
    ),
    ...resolvesField,
  }),
  v.check(
    (reflection) =>
      (reflection.netElements?.length ?? 0) +
        (reflection.claims?.length ?? 0) +
        (reflection.entities?.length ?? 0) +
        (reflection.discharges?.length ?? 0) >
      0,
    "A reflection must reference at least one net element, claim, entity or obligation.",
  ),
  v.description(
    "Reflect on the constructed net: an accepted change, what net elements represent, or a consequential approximation or omission. Anchor it with at least one net element, claim or entity reference. The system supplies the reflection ID, conversation turn and change provenance. This neither executes a net change nor confirms any claim; epistemic status lives on the referenced claims and entities.",
  ),
);

export type NetChangeReflection = v.InferOutput<
  typeof netChangeReflectionSchema
>;

const netChangeReflectionsSchema = v.optional(
  v.array(netChangeReflectionSchema),
);

/** A `net_change` call's input, with each change's input parsed by its own tool's schema. */
export interface NetChangeInput {
  readonly changes: readonly NetChange[];
  readonly reflections?: readonly NetChangeReflection[];
}

/** Where in the input an issue lies, and what it is. */
export interface NetChangeInputIssue {
  readonly path: readonly (string | number)[];
  readonly message: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseChange = (
  value: unknown,
  index: number,
): { change: NetChange } | { issues: NetChangeInputIssue[] } => {
  const at = ["changes", index];
  if (!Array.isArray(value) || value.length !== 2)
    return {
      issues: [
        {
          path: at,
          message:
            "A change is exactly two members: [tool, input], naming one net-change tool and giving that tool's input.",
        },
      ],
    };
  const [toolName, input] = value as [unknown, unknown];
  if (typeof toolName !== "string" || !isNetChangeToolName(toolName))
    return {
      issues: [
        {
          path: [...at, 0],
          message: `Unknown net-change tool ${JSON.stringify(toolName)}; expected one of ${netChangeToolNames.join(", ")}.`,
        },
      ],
    };
  const parsed = (
    netChangeInputSchemas[toolName] as z.ZodType<unknown>
  ).safeParse(input);
  if (!parsed.success)
    return {
      issues: parsed.error.issues.map((issue) => ({
        path: [...at, 1, ...issue.path.map(String)],
        message: `${toolName}: ${issue.message}`,
      })),
    };
  return { change: [toolName, parsed.data] as unknown as NetChange };
};

/**
 * Parse a `net_change` call's input: each change by the schema of the tool
 * it names, the reflections by the Ledger's. Parsing converts IDs as each
 * tool's schema does, and is idempotent, so a recorded input and the input a
 * call ran with parse alike.
 */
export const safeParseNetChangeInput = (
  value: unknown,
):
  | { readonly success: true; readonly output: NetChangeInput }
  | { readonly success: false; readonly issues: NetChangeInputIssue[] } => {
  if (!isRecord(value))
    return {
      success: false,
      issues: [{ path: [], message: "Expected an object." }],
    };
  const issues: NetChangeInputIssue[] = Object.keys(value)
    .filter((key) => key !== "changes" && key !== "reflections")
    .map((key) => ({ path: [key], message: `Unknown key ${key}.` }));
  const changes: NetChange[] = [];
  if (!Array.isArray(value.changes) || value.changes.length === 0)
    issues.push({
      path: ["changes"],
      message: "Expected a list of at least one change.",
    });
  else
    for (const [index, item] of value.changes.entries()) {
      const parsed = parseChange(item, index);
      if ("issues" in parsed) issues.push(...parsed.issues);
      else changes.push(parsed.change);
    }
  const reflections = v.safeParse(
    netChangeReflectionsSchema,
    value.reflections,
  );
  if (!reflections.success)
    issues.push(
      ...reflections.issues.map((issue) => ({
        path: [
          "reflections",
          ...(issue.path ?? []).flatMap(({ key }) =>
            typeof key === "string" || typeof key === "number" ? [key] : [],
          ),
        ],
        message: issue.message,
      })),
    );
  if (issues.length > 0 || !reflections.success)
    return { success: false, issues };
  return {
    success: true,
    output: {
      changes,
      ...(reflections.output === undefined
        ? {}
        : { reflections: reflections.output }),
    },
  };
};

/** Parse a `net_change` call's input; throws on one the tool doesn't accept. */
export const parseNetChangeInput = (value: unknown): NetChangeInput => {
  const parsed = safeParseNetChangeInput(value);
  if (!parsed.success)
    throw new Error(
      `Invalid net_change input: ${parsed.issues
        .map(({ path, message }) => `${path.join(".")}: ${message}`)
        .join("; ")}`,
    );
  return parsed.output;
};

/** Whether a recorded `net_change` input gives reasons, and so writes to the Ledger. */
export const netChangeWritesLedger = (input: unknown): boolean =>
  isRecord(input) &&
  Array.isArray(input.reflections) &&
  input.reflections.length > 0;

type Arc = {
  readonly transitionId: string;
  readonly arcDirection: "input" | "output";
  readonly placeId?: string;
  readonly endpoint?: ArcEndpoint;
};

/** The ID Petrinaut generates for an arc, from the endpoints its input names. */
const arcIdOf = ({ transitionId, arcDirection, ...endpoint }: Arc): string => {
  const place = getArcEndpointKey(getArcEndpoint(endpoint));
  return arcDirection === "input"
    ? generateArcId({ inputId: place, outputId: transitionId })
    : generateArcId({ inputId: transitionId, outputId: place });
};

type ChangeInput<Name extends NetChangeToolName> = z.output<
  (typeof netChangeInputSchemas)[Name]
>;

/**
 * The IDs of the elements each change targets, from its input alone, for the
 * element kinds `petrinautToolEffects` gives the tool. A transition added
 * with its arcs targets the transition and those arcs; an arc, which has no
 * stored ID, by the ID Petrinaut generates from its endpoints. What a change
 * takes with it, such as a removed place's arcs, is not a target.
 */
const targetsOf: {
  readonly [Name in NetChangeToolName]: (
    input: ChangeInput<Name>,
  ) => readonly string[];
} = {
  addArc: (input) => [arcIdOf(input)],
  addComponent: ({ id }) => [id],
  addComponentInstance: ({ id }) => [id],
  addDifferentialEquation: ({ id }) => [id],
  addFusion: ({ id }) => [id],
  addFusionMember: ({ fusionId }) => [fusionId],
  addMetric: ({ id }) => [id],
  addParameter: ({ id }) => [id],
  addPlace: ({ id }) => [id],
  addScenario: ({ id }) => [id],
  addTransition: ({ id, inputArcs, outputArcs }) => [
    id,
    ...inputArcs.map((arc) =>
      arcIdOf({ transitionId: id, arcDirection: "input", ...arc }),
    ),
    ...outputArcs.map((arc) =>
      arcIdOf({ transitionId: id, arcDirection: "output", ...arc }),
    ),
  ],
  addType: ({ id }) => [id],
  addTypeElement: ({ typeId, element }) => [element.elementId, typeId],
  deleteItemsByIds: ({ items }) => items.map(({ id }) => id),
  moveTypeElement: ({ typeId, elementId }) => [elementId, typeId],
  removeArc: (input) => [arcIdOf(input)],
  removeComponent: ({ componentId }) => [componentId],
  removeComponentInstance: ({ instanceId }) => [instanceId],
  removeDifferentialEquation: ({ equationId }) => [equationId],
  removeFusion: ({ fusionId }) => [fusionId],
  removeFusionMember: ({ fusionId }) => [fusionId],
  removeMetric: ({ metricId }) => [metricId],
  removeParameter: ({ parameterId }) => [parameterId],
  removePlace: ({ placeId }) => [placeId],
  removeScenario: ({ scenarioId }) => [scenarioId],
  removeTransition: ({ transitionId }) => [transitionId],
  removeType: ({ typeId }) => [typeId],
  removeTypeElement: ({ typeId, elementId }) => [elementId, typeId],
  replaceFusionMember: ({ fusionId }) => [fusionId],
  setImplementation: ({ interfaceId, implementationId }) =>
    implementationId === null ? [interfaceId] : [interfaceId, implementationId],
  setNetTitle: () => [],
  updateArcPlace: ({ transitionId, arcDirection, newPlaceId, newEndpoint }) => [
    arcIdOf({
      transitionId,
      arcDirection,
      ...(newEndpoint === undefined
        ? newPlaceId === undefined
          ? {}
          : { placeId: newPlaceId }
        : { endpoint: newEndpoint }),
    }),
  ],
  updateArcType: (input) => [arcIdOf({ ...input, arcDirection: "input" })],
  updateArcWeight: (input) => [arcIdOf(input)],
  updateComponent: ({ componentId }) => [componentId],
  updateComponentInstance: ({ instanceId }) => [instanceId],
  updateDifferentialEquation: ({ equationId }) => [equationId],
  updateFusion: ({ fusionId }) => [fusionId],
  updateMetric: ({ metricId }) => [metricId],
  updateParameter: ({ parameterId }) => [parameterId],
  updatePlace: ({ placeId }) => [placeId],
  updateScenario: ({ scenarioId }) => [scenarioId],
  updateTransition: ({ transitionId }) => [transitionId],
  updateType: ({ typeId }) => [typeId],
  updateTypeElement: ({ typeId, elementId }) => [elementId, typeId],
};

/** The IDs of the elements a parsed change targets, without repeats. */
export const changeTargets = ([toolName, input]: NetChange): string[] => [
  ...new Set(
    (targetsOf[toolName] as (input: unknown) => readonly string[])(input),
  ),
];

/** What one change of a call came to in the browser, in the call's order. */
export const netChangeOutcomeSchema = v.variant("status", [
  v.object({ status: v.literal("applied"), title: v.string() }),
  /**
   * Petrinaut's mutation left the document as it was, with its reason. That
   * may be because the document was already as the change asked, or because
   * the mutation declined for a narrower reason (an arc between the same
   * endpoints at another weight, an update to an element that doesn't
   * exist). The changes after it are still attempted.
   */
  v.object({ status: v.literal("unchanged"), reason: v.string() }),
  /** It threw, or the editor refused it; the changes after it were not attempted. */
  v.object({
    status: v.picklist(["failed", "refused"]),
    reason: v.string(),
  }),
  v.object({ status: v.literal("not-attempted") }),
]);

export type NetChangeOutcome = v.InferOutput<typeof netChangeOutcomeSchema>;

/** What the browser returns for a call: one outcome per change, in order. */
export const netChangeBrowserOutputSchema = v.object({
  changes: v.array(netChangeOutcomeSchema),
});

export type NetChangeBrowserOutput = v.InferOutput<
  typeof netChangeBrowserOutputSchema
>;

/**
 * A `net_change` call's recorded result: each change's outcome, and the
 * Ledger's receipt when the call gave reasons. A call the Ledger refused
 * returns it bare; one that ran returns it inside the browser's envelope.
 * A call the person denied has neither.
 */
export const netChangeResultSchema = v.object({
  ...netChangeBrowserOutputSchema.entries,
  ledger: v.optional(v.unknown()),
});
