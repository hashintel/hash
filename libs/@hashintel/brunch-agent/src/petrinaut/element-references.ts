/**
 * Which positions of a tool's input name an existing net element, which give
 * an ID to an element the call creates, and the one walk that resolves the
 * references written there. The server resolves with the conversation's short
 * element IDs before a call is issued or a commit is prepared; the browser and
 * any reader of a recorded call resolve with the map recorded beside the
 * call's result.
 *
 * The positions are read from the tool's Zod schema once per tool, into a
 * plan the walk follows on every call. A schema the reading can't follow
 * throws, naming the tool, so a change in Zod or Petrinaut that hides the
 * positions stops the tool rather than letting short IDs pass unresolved.
 */

import {
  canonicalizeArcId,
  generateArcId,
  getArcEndpointKey,
  parseArcEndpointKey,
  parseArcId,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { petrinautAiTools } from "@hashintel/petrinaut-core/ai";

import { brunchTools } from "../constants";
import {
  hashPetrinautTools,
  isHashPetrinautToolName,
} from "../hash/petrinaut-tools";
import { draftPetrinautExperimentInputSchema } from "./draft-experiment";
import { nameHoldingId, netElementLookupOf } from "./net-element-lookup";

import type { NetStructure } from "./net-readers";
import type { ResolvedElementIds } from "./resolved-element-ids";

/** Gives the stored ID a written reference names, or undefined to leave it as written. */
export type StoredIdOf = (written: string) => string | undefined;

/** Resolution by a recorded map: only the references it records. */
export const storedIdIn =
  (resolved: ResolvedElementIds | undefined): StoredIdOf =>
  (written) =>
    resolved !== undefined && Object.hasOwn(resolved, written)
      ? resolved[written]
      : undefined;

/** A Zod schema node, read only through its definition. */
interface SchemaNode {
  readonly _zod: { readonly def: { readonly type: string } };
  readonly safeParse: (value: unknown) => { readonly success: boolean };
}

/** A Zod schema or check: anything Zod gives a definition. */
const hasZodDef = (
  value: unknown,
): value is { readonly _zod: { readonly def: object } } =>
  typeof value === "object" &&
  value !== null &&
  "_zod" in value &&
  typeof value._zod === "object" &&
  value._zod !== null &&
  "def" in value._zod;

const isSchemaNode = (value: unknown): value is SchemaNode =>
  hasZodDef(value) &&
  "safeParse" in value &&
  typeof value.safeParse === "function";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const defOf = (node: {
  readonly _zod: { readonly def: object };
}): Record<string, unknown> => node._zod.def as Record<string, unknown>;

/** How an ID position's string is read: one ID, or a generated arc ID holding two. */
type IdForm = "id" | "arcId";

/**
 * Whether an ID position names an element that exists, or gives an ID to an
 * element the call creates.
 */
export type ElementIdRole = "reference" | "created";

/** How Petrinaut's schema converts a string in this position, if it is an ID. */
const idFormOf = (schema: SchemaNode): IdForm | undefined => {
  const checks = defOf(schema).checks;
  if (!Array.isArray(checks)) return undefined;
  for (const check of checks) {
    const transform: unknown = hasZodDef(check) ? defOf(check).tx : undefined;
    if (transform === toPetrinautId) return "id";
    if (transform === canonicalizeArcId) return "arcId";
  }
  return undefined;
};

/**
 * Where a tool's input holds element IDs, read once from its schema. Parts
 * of the input that hold none have no plan.
 */
type PositionPlan =
  | { readonly kind: "id"; readonly form: IdForm; readonly role: ElementIdRole }
  | {
      readonly kind: "object";
      readonly fields: ReadonlyMap<string, PositionPlan>;
      readonly catchall?: PositionPlan;
    }
  | {
      readonly kind: "record";
      readonly key?: PositionPlan;
      readonly value?: PositionPlan;
    }
  | { readonly kind: "array"; readonly element: PositionPlan }
  | {
      readonly kind: "tuple";
      readonly items: readonly (PositionPlan | undefined)[];
      readonly rest?: PositionPlan;
    }
  | {
      readonly kind: "union";
      readonly options: readonly {
        readonly schema: SchemaNode;
        readonly plan?: PositionPlan;
      }[];
    }
  | { readonly kind: "all"; readonly plans: readonly PositionPlan[] };

/** Schema wrappers whose value is their inner schema's. */
const innerTypeWrappers = new Set([
  "optional",
  "nullable",
  "default",
  "prefault",
  "nonoptional",
  "readonly",
  "catch",
  "success",
]);

/** Schema types that hold no string, so no ID. */
const leafTypes = new Set([
  "number",
  "int",
  "boolean",
  "bigint",
  "literal",
  "enum",
  "null",
  "undefined",
  "void",
  "any",
  "unknown",
  "never",
  "nan",
  "date",
  "symbol",
  "template_literal",
]);

/**
 * The rule that tells a created ID from a reference. An object that carries a
 * `name` is an element written whole, which only a create writes: the field
 * that identifies it, `id` (a colour element's is `elementId`), is the ID the
 * call gives the element it adds, whether it is the tool's own element or one
 * nested inside it (a component's places, a type's elements). Every other ID
 * position names an element that exists: an object that only points at an
 * element (`{ id }`, `{ type, id }`, a position commit) never carries a name,
 * and an update's fields omit the element's own ID.
 */
const selfIdKeyOf = (
  fields: Readonly<Record<string, unknown>>,
): string | undefined => {
  if (!Object.hasOwn(fields, "name")) return undefined;
  if (Object.hasOwn(fields, "id")) return "id";
  if (Object.hasOwn(fields, "elementId")) return "elementId";
  return undefined;
};

const unreadable = (toolName: string, detail: string) =>
  new Error(
    `The element reference walk can't read the input schema of the tool ${toolName}: ${detail}.`,
  );

/** Whether a JSON Schema document names a property as an ID: `id`, or a name ending `Id` or `Ids`. */
const namesIdProperty = (jsonSchema: unknown): boolean => {
  if (Array.isArray(jsonSchema)) return jsonSchema.some(namesIdProperty);
  if (!isRecord(jsonSchema)) return false;
  const { properties } = jsonSchema;
  if (
    isRecord(properties) &&
    Object.keys(properties).some((key) => /^id$|Ids?$/u.test(key))
  )
    return true;
  return Object.values(jsonSchema).some(namesIdProperty);
};

const jsonSchemaOf = (schema: unknown): unknown => {
  if (!isRecord(schema)) return undefined;
  const standard = schema["~standard"];
  if (!isRecord(standard) || !isRecord(standard.jsonSchema)) return undefined;
  const { input } = standard.jsonSchema;
  return typeof input === "function"
    ? (input as (options: { target: string }) => unknown)({
        target: "draft-2020-12",
      })
    : undefined;
};

/**
 * The plan of a tool's input schema. Throws, naming the tool, when the schema
 * is not a Zod schema, holds a node the reading doesn't know, or finds no ID
 * position where the tool's JSON Schema names one.
 */
const planInputSchema = ({
  toolName,
  inputSchema,
}: {
  readonly toolName: string;
  readonly inputSchema: unknown;
}): PositionPlan | undefined => {
  if (!isSchemaNode(inputSchema))
    throw unreadable(toolName, "it is not a Zod schema");
  const active = new Set<SchemaNode>();
  const reentered = new Set<SchemaNode>();
  const plan = (
    schema: SchemaNode,
    role: ElementIdRole,
  ): PositionPlan | undefined => {
    const def = defOf(schema);
    const { type } = schema._zod.def;
    const child = (key: string): SchemaNode | undefined => {
      const node = def[key];
      if (node === undefined) return undefined;
      if (!isSchemaNode(node))
        throw unreadable(toolName, `a ${type} node's ${key} is not a schema`);
      return node;
    };
    const required = (key: string): SchemaNode => {
      const node = child(key);
      if (!node) throw unreadable(toolName, `a ${type} node has no ${key}`);
      return node;
    };
    if (type === "string") {
      const form = idFormOf(schema);
      return form === undefined
        ? undefined
        : { kind: "id", form, role: form === "arcId" ? "reference" : role };
    }
    if (leafTypes.has(type)) return undefined;
    if (innerTypeWrappers.has(type)) return plan(required("innerType"), role);
    switch (type) {
      case "pipe":
        return plan(required("in"), role);
      case "lazy": {
        if (active.has(schema)) {
          reentered.add(schema);
          return undefined;
        }
        const getter = def.getter;
        const inner: unknown =
          typeof getter === "function"
            ? (getter as () => unknown)()
            : undefined;
        if (!isSchemaNode(inner))
          throw unreadable(toolName, "a lazy node gives no schema");
        active.add(schema);
        const lazyPlan = plan(inner, role);
        active.delete(schema);
        if (lazyPlan && reentered.has(schema))
          throw unreadable(toolName, "a recursive schema holds ID positions");
        return lazyPlan;
      }
      case "intersection": {
        const plans = [
          plan(required("left"), role),
          plan(required("right"), role),
        ].filter((each) => each !== undefined);
        return plans.length > 0 ? { kind: "all", plans } : undefined;
      }
      case "union": {
        const options = def.options;
        if (!Array.isArray(options) || !options.every(isSchemaNode))
          throw unreadable(toolName, "a union's options are not schemas");
        const planned = options.map((option: SchemaNode) => {
          const optionPlan = plan(option, role);
          return optionPlan
            ? { schema: option, plan: optionPlan }
            : { schema: option };
        });
        return planned.some((option) => option.plan !== undefined)
          ? { kind: "union", options: planned }
          : undefined;
      }
      case "object": {
        const shape = def.shape;
        if (!isRecord(shape))
          throw unreadable(toolName, "an object node has no shape");
        const selfIdKey = selfIdKeyOf(shape);
        const fields = new Map<string, PositionPlan>();
        for (const [key, field] of Object.entries(shape)) {
          if (!isSchemaNode(field))
            throw unreadable(toolName, `the field ${key} is not a schema`);
          const fieldPlan = plan(
            field,
            key === selfIdKey ? "created" : "reference",
          );
          if (fieldPlan) fields.set(key, fieldPlan);
        }
        const catchallSchema = child("catchall");
        const catchall = catchallSchema
          ? plan(catchallSchema, "reference")
          : undefined;
        if (fields.size === 0 && !catchall) return undefined;
        return catchall
          ? { kind: "object", fields, catchall }
          : { kind: "object", fields };
      }
      case "record": {
        const key = plan(required("keyType"), "reference");
        const value = plan(required("valueType"), "reference");
        if (!key && !value) return undefined;
        return {
          kind: "record",
          ...(key ? { key } : {}),
          ...(value ? { value } : {}),
        };
      }
      case "array": {
        const element = plan(required("element"), "reference");
        return element ? { kind: "array", element } : undefined;
      }
      case "tuple": {
        const items = def.items;
        if (!Array.isArray(items) || !items.every(isSchemaNode))
          throw unreadable(toolName, "a tuple's items are not schemas");
        const itemPlans = items.map((item: SchemaNode) =>
          plan(item, "reference"),
        );
        const restSchema = child("rest");
        const rest = restSchema ? plan(restSchema, "reference") : undefined;
        if (!rest && itemPlans.every((each) => each === undefined))
          return undefined;
        return rest
          ? { kind: "tuple", items: itemPlans, rest }
          : { kind: "tuple", items: itemPlans };
      }
      default:
        throw unreadable(toolName, `it holds a ${type} node`);
    }
  };
  const planned = plan(inputSchema, "reference");
  if (!planned && namesIdProperty(jsonSchemaOf(inputSchema)))
    throw unreadable(
      toolName,
      "its JSON Schema names an ID property, but no position converts an ID",
    );
  return planned;
};

/** One ID position of a tool's input. */
export interface ElementIdPosition {
  /**
   * Where it is: field names joined by `.`, `[]` for an array's items, `{key}`
   * for a record's keys and `{}` for its values.
   */
  readonly path: string;
  readonly role: ElementIdRole;
  /** `arcId` for a generated arc ID, whose two IDs are each a reference. */
  readonly form: IdForm;
}

const positionsInPlan = (
  plan: PositionPlan | undefined,
  path = "",
): ElementIdPosition[] => {
  if (!plan) return [];
  const field = (key: string) => (path === "" ? key : `${path}.${key}`);
  switch (plan.kind) {
    case "id":
      return [{ path, role: plan.role, form: plan.form }];
    case "object":
      return [
        ...[...plan.fields].flatMap(([key, fieldPlan]) =>
          positionsInPlan(fieldPlan, field(key)),
        ),
        ...positionsInPlan(plan.catchall, `${path}{}`),
      ];
    case "record":
      return [
        ...positionsInPlan(plan.key, `${path}{key}`),
        ...positionsInPlan(plan.value, `${path}{}`),
      ];
    case "array":
      return positionsInPlan(plan.element, `${path}[]`);
    case "tuple":
      return [
        ...plan.items.flatMap((item, index) =>
          positionsInPlan(item, `${path}[${index}]`),
        ),
        ...positionsInPlan(plan.rest, `${path}[]`),
      ];
    case "union":
      return plan.options.flatMap((option) =>
        positionsInPlan(option.plan, path),
      );
    case "all":
      return plan.plans.flatMap((each) => positionsInPlan(each, path));
  }
};

const isPetrinautAiToolName = (
  toolName: string,
): toolName is keyof typeof petrinautAiTools =>
  Object.hasOwn(petrinautAiTools, toolName);

/** The input schema of a tool whose element ID positions are read from its schema. */
const inputSchemaOf = (toolName: string): unknown => {
  if (toolName === brunchTools.draftPetrinautExperiment)
    return draftPetrinautExperimentInputSchema;
  if (isPetrinautAiToolName(toolName))
    return petrinautAiTools[toolName].inputSchema;
  if (isHashPetrinautToolName(toolName))
    return hashPetrinautTools[toolName].inputSchema;
  throw new Error(
    `No element reference positions are known for the tool ${toolName}.`,
  );
};

const plans = new Map<string, PositionPlan | undefined>();

/** A tool's plan, read from its schema the first time it is asked for. */
const planOf = (toolName: string): PositionPlan | undefined => {
  if (plans.has(toolName)) return plans.get(toolName);
  const planned = planInputSchema({
    toolName,
    inputSchema: inputSchemaOf(toolName),
  });
  plans.set(toolName, planned);
  return planned;
};

/** A plan's positions, each once: union options can repeat one. */
const distinctPositionsIn = (
  plan: PositionPlan | undefined,
): ElementIdPosition[] => {
  const seen = new Set<string>();
  return positionsInPlan(plan).filter((position) => {
    const key = `${position.path} ${position.role} ${position.form}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

/**
 * The ID positions of an input schema, each once. Throws, naming the tool,
 * when the schema can't be read.
 */
export const elementIdPositionsIn = (options: {
  readonly toolName: string;
  readonly inputSchema: unknown;
}): ElementIdPosition[] => distinctPositionsIn(planInputSchema(options));

/**
 * A tool's ID positions, each once. A tool's mount asks for them, so a schema
 * the walk can't read stops the mount, naming the tool, instead of a call
 * passing its references unresolved. Read once per tool and process.
 */
export const elementIdPositionsOf = (toolName: string): ElementIdPosition[] =>
  distinctPositionsIn(planOf(toolName));

type Resolve = (written: string) => string;

/** A generated arc ID with each ID inside it resolved; any other string as written. */
const resolveArcId = (arcId: string, resolve: Resolve): string => {
  const parsed = parseArcId(arcId);
  if (parsed === null) return arcId;
  const resolveSide = (side: string): string => {
    const endpoint = parseArcEndpointKey(side);
    if (endpoint === null) return resolve(side);
    return getArcEndpointKey(
      endpoint.kind === "place"
        ? { ...endpoint, placeId: resolve(endpoint.placeId) }
        : {
            ...endpoint,
            componentInstanceId: resolve(endpoint.componentInstanceId),
            portPlaceId: resolve(endpoint.portPlaceId),
          },
    );
  };
  const resolved = generateArcId({
    inputId: resolveSide(parsed.sourceId),
    outputId: resolveSide(parsed.targetId),
  });
  return resolved ===
    generateArcId({ inputId: parsed.sourceId, outputId: parsed.targetId })
    ? arcId
    : resolved;
};

/**
 * The stored ID a written element ID names, by `storedOf`: the ID as a whole,
 * or a generated arc ID with each ID inside it resolved, as the walk reads an
 * arc ID position. Undefined when nothing in it resolves, so it passes as
 * written. A Ledger address and a basis query's selector name elements this
 * way.
 */
export const storedElementIdOf = (
  written: string,
  storedOf: StoredIdOf,
): string | undefined => {
  const whole = storedOf(written);
  if (whole !== undefined) return whole;
  const resolved = resolveArcId(written, (side) => storedOf(side) ?? side);
  return resolved === written ? undefined : resolved;
};

/** What the walk does at each ID position it meets in a value. */
interface PositionVisitor {
  readonly reference: Resolve;
  readonly created: (written: string) => void;
}

/** `value` with each reference the plan locates resolved, and each created ID visited. */
const followPlan = (
  plan: PositionPlan | undefined,
  value: unknown,
  visit: PositionVisitor,
): unknown => {
  if (!plan) return value;
  switch (plan.kind) {
    case "id": {
      if (typeof value !== "string") return value;
      if (plan.role === "created") {
        visit.created(value);
        return value;
      }
      return plan.form === "id"
        ? visit.reference(value)
        : resolveArcId(value, visit.reference);
    }
    case "object": {
      if (!isRecord(value)) return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => [
          key,
          followPlan(plan.fields.get(key) ?? plan.catchall, item, visit),
        ]),
      );
    }
    case "record": {
      if (!isRecord(value)) return value;
      return Object.fromEntries(
        Object.entries(value).map(([key, item]) => {
          const resolvedKey = followPlan(plan.key, key, visit);
          return [
            typeof resolvedKey === "string" ? resolvedKey : key,
            followPlan(plan.value, item, visit),
          ];
        }),
      );
    }
    case "array": {
      if (!Array.isArray(value)) return value;
      const list: unknown[] = value;
      return list.map((item) => followPlan(plan.element, item, visit));
    }
    case "tuple": {
      if (!Array.isArray(value)) return value;
      const list: unknown[] = value;
      return list.map((item, index) =>
        followPlan(plan.items[index] ?? plan.rest, item, visit),
      );
    }
    case "union": {
      // The option the value takes: a short ID is a string like any other,
      // so the option Petrinaut would parse it with is the first that does.
      const option = plan.options.find(
        (candidate) => candidate.schema.safeParse(value).success,
      );
      return followPlan(option?.plan, value, visit);
    }
    case "all":
      return plan.plans.reduce(
        (through, each) => followPlan(each, through, visit),
        value,
      );
  }
};

/** A batch with each `reflection/create` entry's `netElements` IDs resolved. */
const resolveLedgerAddresses = (input: unknown, resolve: Resolve): unknown => {
  if (!isRecord(input) || !Array.isArray(input.entries)) return input;
  return {
    ...input,
    entries: input.entries.map((entry: unknown): unknown => {
      if (!Array.isArray(entry)) return entry;
      const parts: unknown[] = entry;
      const [route, payload, ...rest] = parts;
      if (
        route !== "reflection/create" ||
        !isRecord(payload) ||
        !Array.isArray(payload.netElements)
      )
        return entry;
      return [
        route,
        {
          ...payload,
          netElements: payload.netElements.map((address: unknown) =>
            isRecord(address) && typeof address.id === "string"
              ? { ...address, id: resolve(address.id) }
              : address,
          ),
        },
        ...rest,
      ];
    }),
  };
};

/** Whether the walk knows which positions of this tool's input name an element. */
export const resolvesElementReferences = (toolName: string): boolean =>
  toolName === brunchTools.ledgerCommit ||
  toolName === brunchTools.draftPetrinautExperiment ||
  isPetrinautAiToolName(toolName) ||
  isHashPetrinautToolName(toolName);

/**
 * A tool input with each element reference resolved, and what was resolved.
 * Only element-ID positions are read, never values elsewhere: `"1000"` in an
 * expression is a valid four-character hex string. An ID a create gives an
 * element it adds is not a reference and is never resolved. A reference
 * `storedOf` does not know passes as written.
 */
export const resolveElementReferences = ({
  toolName,
  input,
  storedOf,
}: {
  readonly toolName: string;
  readonly input: unknown;
  readonly storedOf: StoredIdOf;
}): {
  readonly input: unknown;
  readonly resolved: ResolvedElementIds;
} => {
  const resolved: Record<string, string> = {};
  const resolve: Resolve = (written) => {
    const stored = storedOf(written);
    if (stored === undefined) return written;
    resolved[written] = stored;
    return stored;
  };
  if (toolName === brunchTools.ledgerCommit)
    // The fold reads an address through the recorded map as a whole, so an
    // arc address is recorded as written, not side by side.
    return {
      input: resolveLedgerAddresses(input, (written) => {
        const stored = storedElementIdOf(written, storedOf);
        if (stored === undefined) return written;
        resolved[written] = stored;
        return stored;
      }),
      resolved,
    };
  return {
    input: followPlan(planOf(toolName), input, {
      reference: resolve,
      created: () => {},
    }),
    resolved,
  };
};

/**
 * The IDs a call gives the elements it creates, as written, nested ones
 * included: a create's own `id`, and the IDs of the parts it adds with it.
 * Empty for a tool that creates nothing.
 */
export const createdIdsOf = (toolName: string, input: unknown): string[] => {
  if (toolName === brunchTools.ledgerCommit) return [];
  const created: string[] = [];
  followPlan(planOf(toolName), input, {
    reference: (written) => written,
    created: (written) => {
      created.push(written);
    },
  });
  return created;
};

/**
 * Why a call may not give an element the ID `id`. Either the element
 * `storedId` names holds it: the server refuses before a call is issued,
 * when `id` is an element's short ID, and the browser refuses when the
 * document holds an element with that ID. Both name the holder's kind and
 * name as `net` shows them, so the model reads the same refusal from either,
 * and the server says so when `net` no longer holds the element. Or `id`
 * reads as a short ID, which the server refuses whether or not an element
 * holds it.
 */
export const heldIdRefusal = (
  refused:
    | {
        readonly id: string;
        readonly storedId: string;
        readonly net: NetStructure | undefined;
      }
    | { readonly id: string; readonly readsAsShortId: true },
): string => {
  const { id } = refused;
  if ("readsAsShortId" in refused)
    return `The ID ${id} reads as a short ID, which only existing elements have. Give the new element an ID that is not only hex digits, such as a descriptive name.`;
  const { storedId, net } = refused;
  const [held] = net ? netElementLookupOf(net)({ id: storedId }) : [];
  if (net && !held)
    return `The ID ${id} was the short ID of an element since removed. Give the new element an ID of its own.`;
  const name = net ? nameHoldingId(net, storedId) : undefined;
  return `The ID ${id} is already held by the ${held?.kind ?? "element"}${name === undefined ? "" : ` ${JSON.stringify(name)}`}. Give the new element an ID of its own.`;
};
