/**
 * The HASH agent's Petrinaut tools: Brunch's own names over Petrinaut's
 * canonical operations, each addressed to an editor by `editor_id`. A tool
 * runs one canonical operation, or, for a merged update, several mutations in
 * a fixed order within one call. The HASH agent mounts them in place of the
 * operations they map, and HASH's process page runs them; the website's agent
 * keeps Petrinaut's names.
 */

import { z } from "zod";

import {
  mutationActionInputSchemas,
  petrinautAiTools,
  petrinautExperimentRequestSchema,
  readPetrinautDocToolInputSchema,
  setNetTitleToolInputSchema,
  type PetrinautAiMutationToolInput,
  type PetrinautAiMutationToolName,
  type PetrinautAiToolName,
} from "@hashintel/petrinaut-core/ai";

import { noNetViewRefusalNaming } from "../petrinaut/no-net-view-refusal";

/**
 * The one editor HASH's process page shows. While a page shows one editor,
 * every Petrinaut tool names it; a call naming any other is not started.
 */
export const hashProcessEditorId = "process-editor";

/** Why a call naming another editor was not started. */
export const unknownEditorRefusal = (editorId: string) =>
  `Not started: editor_id ${JSON.stringify(editorId)} names no open editor; the open editor is ${JSON.stringify(hashProcessEditorId)}.`;

/** Why a change with no current view of the net in context was not started, naming HASH's read. */
export const hashNoNetViewRefusal = noNetViewRefusalNaming("petrinaut_get_net");

const editorIdSchema = z.string().meta({
  description: "The editor to act on, as your instructions name it.",
});

/** How much of the net `petrinaut_get_net` returns. */
export const netDetailSchema = z.enum(["outline", "structure", "full"]);

/** One call of a canonical operation, as Petrinaut's mutation execution takes it. */
export type PetrinautOperationCall = {
  [Operation in PetrinautAiMutationToolName]: {
    readonly toolName: Operation;
    readonly input: PetrinautAiMutationToolInput<Operation>;
  };
}[PetrinautAiMutationToolName];

interface HashPetrinautTool {
  /** Every canonical operation the tool may run, in the order it runs them. */
  readonly operations: readonly [PetrinautAiToolName, ...PetrinautAiToolName[]];
  readonly description: string;
  readonly inputSchema: z.ZodType<{ editor_id: string }>;
  /**
   * The editor a call names, the rest of its input, and the canonical
   * mutations it makes there, in order (none for a tool that changes no
   * element). A merged update runs its one step that can fail first, so a
   * call either changes nothing or completes.
   */
  readonly parseCall: (input: unknown) => {
    readonly editorId: string;
    readonly input: Readonly<Record<string, unknown>>;
    readonly calls: readonly PetrinautOperationCall[];
  };
}

/** A canonical call, its input parsed by the operation's own schema. */
const operationCall = (
  toolName: PetrinautAiMutationToolName,
  input: Record<string, unknown>,
): PetrinautOperationCall =>
  // Indexed by a union, the schema's output is any operation's input; this one
  // is `toolName`'s own.
  ({
    toolName,
    input: mutationActionInputSchemas[toolName].parse(
      Object.fromEntries(
        Object.entries(input).filter(([, value]) => value !== undefined),
      ),
    ),
  }) as PetrinautOperationCall;

/**
 * A tool that runs one canonical operation, with the operation's input and
 * description, and `check`'s further rules on that input.
 */
const mapped = (
  operation: PetrinautAiMutationToolName,
  check?: (
    input: Readonly<Record<string, unknown>>,
    context: z.RefinementCtx,
  ) => void,
): HashPetrinautTool => {
  const base = mutationActionInputSchemas[operation].extend({
    editor_id: editorIdSchema,
  });
  const inputSchema = check ? base.superRefine(check) : base;
  return {
    operations: [operation],
    description: petrinautAiTools[operation].description,
    inputSchema,
    parseCall: (input) => {
      const { editor_id: editorId, ...operationInput } =
        inputSchema.parse(input);
      return {
        editorId,
        input: operationInput,
        calls: [operationCall(operation, operationInput)],
      };
    },
  };
};

/**
 * A tool standing in for one canonical operation that changes no element (a
 * read, the title, the layout, an experiment): HASH's page runs it from the
 * call's input, with no canonical mutation calls.
 */
const standIn = ({
  operation,
  description = petrinautAiTools[operation].description,
  shape,
  check,
}: {
  readonly operation: PetrinautAiToolName;
  readonly description?: string;
  readonly shape: z.core.$ZodShape;
  readonly check?: (
    input: Readonly<Record<string, unknown>>,
    context: z.RefinementCtx,
  ) => void;
}): HashPetrinautTool => {
  const base = z.strictObject({ ...shape, editor_id: editorIdSchema });
  const inputSchema = check ? base.superRefine(check) : base;
  return {
    operations: [operation],
    description,
    inputSchema,
    parseCall: (input) => {
      const { editor_id: editorId, ...rest } = inputSchema.parse(input);
      return { editorId, input: rest, calls: [] };
    },
  };
};

/**
 * A tool that runs several canonical operations in one call: its input
 * combines theirs, requiring only what every one of them requires, and
 * `split` gives the calls it makes, in `operations` order.
 */
const merged = <Shape extends z.core.$ZodShape>({
  operations,
  description,
  shape,
  check,
  split,
}: {
  readonly operations: readonly [
    PetrinautAiMutationToolName,
    ...PetrinautAiMutationToolName[],
  ];
  readonly description: string;
  readonly shape: Shape;
  readonly check?: (
    input: z.output<z.ZodObject<Shape>>,
    context: z.RefinementCtx,
  ) => void;
  readonly split: (
    input: z.output<z.ZodObject<Shape>>,
  ) => readonly PetrinautOperationCall[];
}): HashPetrinautTool => {
  const base = z.strictObject({
    ...shape,
    editor_id: editorIdSchema,
  });
  // Generic in `Shape`, zod can't see `editor_id` in the object's output.
  const inputSchema = (check
    ? base.superRefine((input, context) =>
        check(input as unknown as z.output<z.ZodObject<Shape>>, context),
      )
    : base) as unknown as z.ZodType<
    z.output<z.ZodObject<Shape>> & { editor_id: string }
  >;
  return {
    operations,
    description,
    inputSchema,
    parseCall: (input) => {
      const { editor_id: editorId, ...rest } = inputSchema.parse(input);
      return {
        editorId,
        input: rest,
        calls: split(rest as z.output<z.ZodObject<Shape>>),
      };
    },
  };
};

const schemas = mutationActionInputSchemas;

/**
 * Refuses an ad-hoc initial state set at `path`. Petrinaut evaluates an
 * ad-hoc state's expressions in the page itself, so the agent leaves that
 * variant to the in-app form; an existing ad-hoc scenario's other fields stay
 * editable, and it can be switched to per-place state.
 */
const refuseAdHocInitialState =
  (path: readonly string[]) =>
  (input: Readonly<Record<string, unknown>>, context: z.RefinementCtx) => {
    const initialState = path.reduce<unknown>(
      (value, key) =>
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)[key]
          : undefined,
      input,
    );
    if (
      typeof initialState === "object" &&
      initialState !== null &&
      (initialState as { type?: unknown }).type === "adhoc"
    ) {
      context.addIssue({
        code: "custom",
        path: [...path, "type"],
        message:
          'You cannot author an "adhoc" initial state; it belongs to the in-app form. Use `initialState.type` "per_place", with `content` keyed by place ID.',
      });
    }
  };

const nodeIdSchemas = {
  placeId: schemas.updatePlace.shape.placeId,
  transitionId: schemas.updateTransition.shape.transitionId,
  instanceId: schemas.updateComponentInstance.shape.instanceId,
};

/**
 * An update of an element's fields, its canvas position, or both: the fields
 * first, since only their validation can fail.
 */
const mergedNodeUpdate = (
  update: "updatePlace" | "updateTransition" | "updateComponentInstance",
  position:
    | "updatePlacePosition"
    | "updateTransitionPosition"
    | "updateComponentInstancePosition",
  key: keyof typeof nodeIdSchemas,
  description: string,
) =>
  merged({
    operations: [update, position],
    description,
    shape: {
      [key]: nodeIdSchemas[key],
      update: schemas[update].shape.update.optional(),
      position: schemas[position].shape.position.optional(),
      targetComponentId: schemas[update].shape.targetComponentId,
    },
    split: ({ update: fields, position: at, targetComponentId, ...rest }) => {
      const id = rest[key];
      return [
        ...(fields === undefined
          ? []
          : [
              operationCall(update, {
                [key]: id,
                update: fields,
                targetComponentId,
              }),
            ]),
        ...(at === undefined
          ? []
          : [
              operationCall(position, {
                [key]: id,
                position: at,
                targetComponentId,
              }),
            ]),
      ];
    },
  });

/** HASH's Petrinaut tools, by model-facing name. */
export const hashPetrinautTools = {
  petrinaut_create_place: mapped("addPlace"),
  petrinaut_update_place: mergedNodeUpdate(
    "updatePlace",
    "updatePlacePosition",
    "placeId",
    "Update fields on an existing place, its canvas position, or both.",
  ),
  petrinaut_remove_place: mapped("removePlace"),
  petrinaut_create_transition: mapped("addTransition"),
  petrinaut_update_transition: mergedNodeUpdate(
    "updateTransition",
    "updateTransitionPosition",
    "transitionId",
    "Update a transition's properties, arcs or executable code, its canvas position, or both.",
  ),
  petrinaut_remove_transition: mapped("removeTransition"),
  petrinaut_create_arc: mapped("addArc"),
  petrinaut_update_arc: merged({
    operations: ["updateArcPlace", "updateArcType", "updateArcWeight"],
    description:
      "Update an existing arc, identified by its transition, direction and current endpoint (`placeId` or `endpoint`): its endpoint (`newPlaceId` or `newEndpoint`), its input arc type, its weight, or several at once.",
    shape: {
      transitionId: schemas.updateArcWeight.shape.transitionId,
      arcDirection: schemas.updateArcWeight.shape.arcDirection,
      placeId: schemas.updateArcWeight.shape.placeId,
      endpoint: schemas.updateArcWeight.shape.endpoint,
      newPlaceId: schemas.updateArcPlace.shape.newPlaceId,
      newEndpoint: schemas.updateArcPlace.shape.newEndpoint,
      type: schemas.updateArcType.shape.type.optional(),
      weight: schemas.updateArcWeight.shape.weight.optional(),
      targetComponentId: schemas.updateArcWeight.shape.targetComponentId,
    },
    check: (input, context) => {
      const {
        transitionId,
        arcDirection,
        placeId,
        endpoint,
        newPlaceId,
        newEndpoint,
        type,
        weight,
        targetComponentId,
      } = input;
      const current = { transitionId, placeId, endpoint, targetComponentId };
      // Validate the requested operation at the advertised schema boundary,
      // retaining the canonical endpoint rules without inventing a no-op policy.
      const parsed =
        newPlaceId !== undefined || newEndpoint !== undefined
          ? schemas.updateArcPlace.safeParse({
              transitionId,
              arcDirection,
              oldPlaceId: placeId,
              oldEndpoint: endpoint,
              newPlaceId,
              newEndpoint,
              targetComponentId,
            })
          : weight !== undefined
            ? schemas.updateArcWeight.safeParse({
                ...current,
                arcDirection,
                weight,
              })
            : type !== undefined
              ? schemas.updateArcType.safeParse({ ...current, type })
              : undefined;
      if (parsed && !parsed.success) {
        for (const issue of parsed.error.issues) {
          context.addIssue({
            ...issue,
            path: issue.path.map((part) =>
              part === "oldEndpoint"
                ? "endpoint"
                : part === "oldPlaceId"
                  ? "placeId"
                  : part,
            ),
          });
        }
      }
      if (input.arcDirection === "output" && input.type !== undefined) {
        context.addIssue({
          code: "custom",
          path: ["type"],
          message:
            'Output arcs do not have an input arc type. Omit `type` when `arcDirection` is "output".',
        });
      }
    },
    split: ({
      transitionId,
      arcDirection,
      placeId,
      endpoint,
      newPlaceId,
      newEndpoint,
      type,
      weight,
      targetComponentId,
    }) => {
      // The retarget is the one step that can fail, so it runs first; the
      // others then find the arc at its new endpoint.
      const retargeted = newPlaceId !== undefined || newEndpoint !== undefined;
      const at = retargeted
        ? { placeId: newPlaceId, endpoint: newEndpoint }
        : { placeId, endpoint };
      return [
        ...(retargeted
          ? [
              operationCall("updateArcPlace", {
                transitionId,
                arcDirection,
                oldPlaceId: placeId,
                oldEndpoint: endpoint,
                newPlaceId,
                newEndpoint,
                targetComponentId,
              }),
            ]
          : []),
        ...(type === undefined
          ? []
          : [
              operationCall("updateArcType", {
                transitionId,
                ...at,
                type,
                targetComponentId,
              }),
            ]),
        ...(weight === undefined
          ? []
          : [
              operationCall("updateArcWeight", {
                transitionId,
                arcDirection,
                ...at,
                weight,
                targetComponentId,
              }),
            ]),
      ];
    },
  }),
  petrinaut_remove_arc: mapped("removeArc"),
  petrinaut_create_type: mapped("addType"),
  petrinaut_update_type: mapped("updateType"),
  petrinaut_remove_type: mapped("removeType"),
  petrinaut_create_enum: mapped("addEnum"),
  petrinaut_update_enum: mapped("updateEnum"),
  petrinaut_remove_enum: mapped("removeEnum"),
  petrinaut_create_type_element: mapped("addTypeElement"),
  petrinaut_update_type_element: merged({
    operations: ["updateTypeElement", "moveTypeElement"],
    description:
      "Update fields on an existing type element, move it to another index within its type, or both.",
    shape: {
      typeId: schemas.updateTypeElement.shape.typeId,
      elementId: schemas.updateTypeElement.shape.elementId,
      update: schemas.updateTypeElement.shape.update.optional(),
      toIndex: schemas.moveTypeElement.shape.toIndex.optional(),
      targetComponentId: schemas.updateTypeElement.shape.targetComponentId,
    },
    split: ({ typeId, elementId, update, toIndex, targetComponentId }) => [
      ...(update === undefined
        ? []
        : [
            operationCall("updateTypeElement", {
              typeId,
              elementId,
              update,
              targetComponentId,
            }),
          ]),
      ...(toIndex === undefined
        ? []
        : [
            operationCall("moveTypeElement", {
              typeId,
              elementId,
              toIndex,
              targetComponentId,
            }),
          ]),
    ],
  }),
  petrinaut_remove_type_element: mapped("removeTypeElement"),
  petrinaut_create_equation: mapped("addDifferentialEquation"),
  petrinaut_update_equation: mapped("updateDifferentialEquation"),
  petrinaut_remove_equation: mapped("removeDifferentialEquation"),
  petrinaut_create_parameter: mapped("addParameter"),
  petrinaut_update_parameter: mapped("updateParameter"),
  petrinaut_remove_parameter: mapped("removeParameter"),
  petrinaut_create_scenario: mapped(
    "addScenario",
    refuseAdHocInitialState(["initialState"]),
  ),
  petrinaut_update_scenario: mapped(
    "updateScenario",
    refuseAdHocInitialState(["update", "initialState"]),
  ),
  petrinaut_remove_scenario: mapped("removeScenario"),
  petrinaut_create_metric: mapped("addMetric"),
  petrinaut_update_metric: mapped("updateMetric"),
  petrinaut_remove_metric: mapped("removeMetric"),
  petrinaut_create_constraint: mapped("addConstraint"),
  petrinaut_update_constraint: mapped("updateConstraint"),
  petrinaut_remove_constraint: mapped("removeConstraint"),
  petrinaut_create_component: mapped("addComponent"),
  petrinaut_update_component: mapped("updateComponent"),
  petrinaut_remove_component: mapped("removeComponent"),
  petrinaut_set_implementation: mapped("setImplementation"),
  petrinaut_create_component_instance: mapped("addComponentInstance"),
  petrinaut_update_component_instance: mergedNodeUpdate(
    "updateComponentInstance",
    "updateComponentInstancePosition",
    "instanceId",
    "Update fields on an existing component instance, its canvas position, or both.",
  ),
  petrinaut_remove_component_instance: mapped("removeComponentInstance"),
  petrinaut_create_fusion: mapped("addFusion"),
  petrinaut_remove_fusion: mapped("removeFusion"),
  petrinaut_create_fusion_member: mapped("addFusionMember"),
  petrinaut_remove_fusion_member: mapped("removeFusionMember"),
  petrinaut_replace_fusion_member: mapped("replaceFusionMember"),
  petrinaut_get_net: standIn({
    operation: "getLatestNetDefinition",
    description:
      "Read the net open in the editor at one level of detail. Returns { title, definition, extensions }: the user-visible net title, the net, and the extension capabilities enabled for this document. Where the net imports libraries or the editor offers some, also `imports`: each library with its `status` and, once `resolved`, its `name` and `components`, each with its `id`, whether it is an `interface`, its `ports` and its `parameters`. Place an instance of one with `petrinaut_create_component_instance` and `component: { from: <library id>, id: <component id> }`.",
    shape: {
      detail: netDetailSchema.meta({
        description:
          "`outline`: ids, names and core properties of places, transitions with their input and output arcs, token types, parameters, equations, scenarios, metrics, components and component instances; code and expressions (lambda, kernel, equation and metric code, parameter overrides, component parameter values, scenario initial states other than the shape of an ad-hoc one), canvas positions, visual settings and host metadata are left out. `structure`: every core property, code and expressions included; canvas positions, visualizer code, icons, colours and host metadata left out. `full`: the complete definition, positions and visualizer code included.",
      }),
    },
  }),
  petrinaut_get_diagnostics: standIn({
    operation: "getNetCompilationErrors",
    shape: {},
  }),
  petrinaut_set_net_title: standIn({
    operation: "setNetTitle",
    shape: setNetTitleToolInputSchema.shape,
  }),
  petrinaut_layout_auto: standIn({
    operation: "applyAutoLayout",
    description:
      "Reposition every place and transition of the net the editor shows, using an ELK layered layout. Use it once you have finished adding or restructuring places and transitions. It applies at once, and the user can undo it in one step.",
    shape: {},
  }),
  petrinaut_create_experiment: standIn({
    operation: "createExperiment",
    shape: petrinautExperimentRequestSchema.shape,
    check: ({ editor_id: _editorId, ...rest }, context) => {
      const parsed = petrinautExperimentRequestSchema.safeParse(rest);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) {
          context.addIssue({
            code: "custom",
            path: issue.path,
            message: issue.message,
          });
        }
      }
    },
  }),
  petrinaut_read_guide: standIn({
    operation: "readPetrinautDoc",
    shape: readPetrinautDocToolInputSchema.shape,
  }),
} as const satisfies Record<string, HashPetrinautTool>;

export type HashPetrinautToolName = keyof typeof hashPetrinautTools;

export const isHashPetrinautToolName = (
  toolName: string,
): toolName is HashPetrinautToolName =>
  Object.hasOwn(hashPetrinautTools, toolName);

/**
 * The canonical operation one of HASH's Petrinaut tools presents as: the one
 * it runs, or, for a merged update, the first of the mutations it may run.
 * `undefined` for any other name.
 */
export const hashPetrinautPrimaryOperation = (
  toolName: string,
): PetrinautAiToolName | undefined =>
  isHashPetrinautToolName(toolName)
    ? hashPetrinautTools[toolName].operations[0]
    : undefined;
