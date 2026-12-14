/**
 * @layerRoot core.schemas
 * @role Zod schemas for document entities, metrics and scenarios, and the descriptions the AI tools read
 */

import { z } from "zod";

import { fusionMemberIssues } from "../composition/fusions";
import { portDirections } from "../composition/ports";
import { MAX_DIFFERENTIAL_EQUATION_ARITY } from "../document/equation-arity";
import { getParameterValueError } from "../document/parameter-values";
import { canonicalizeArcId, petrinautIdSchema } from "../document/petrinaut-id";
import { COLOR_ELEMENT_TYPES, MAX_ENUM_VALUES } from "../tokens/type-policies";
import {
  ENTITY_NAME_MAX_LENGTH,
  entityNameSchema,
} from "../validation/entity-name";
import { titleSchema } from "../validation/title";

import type {
  ArcEndpoint,
  Color,
  Component,
  ComponentInstance,
  ComponentReference,
  DifferentialEquation,
  EnumDefinition,
  EnumValue,
  Fusion,
  FusionMember,
  Import,
  InputArc,
  OutputArc,
  Parameter,
  Place,
  Transition,
} from "../types/sdcpn";

export const idSchema = petrinautIdSchema.meta({
  description:
    "Stable identifier for an SDCPN entity, a UUID. A new entity takes an ID no other object of the document has: an entity added under a taken ID is refused. Any other string is converted to a stable UUID, so the same string always names the same entity.",
});

export const arcIdSchema = z.string().min(1).overwrite(canonicalizeArcId).meta({
  description:
    "An arc ID in Petrinaut's generated arc ID format. The place and transition IDs inside it are converted like any other ID.",
});

export const descriptionSchema = z.string().optional().meta({
  description: "Optional human-readable summary shown to users.",
});

export const metadataSchema = z.record(z.string(), z.json()).optional().meta({
  description:
    "Optional host-defined data. Petrinaut treats it as opaque and never renders it.",
});

export const positionSchema = z
  .strictObject({
    x: z.number().meta({
      description: "Horizontal canvas position.",
    }),
    y: z.number().meta({
      description: "Vertical canvas position.",
    }),
  })
  .meta({
    description: "Canvas position for a place or transition.",
  });

export const nodePositionCommitSchema = z
  .strictObject({
    id: idSchema,
    itemType: z.enum(["place", "transition", "componentInstance"]).meta({
      description:
        "Whether the positioned node is a place, transition, or component instance.",
    }),
    position: positionSchema,
  })
  .meta({
    description: "A pending canvas-position update for one node.",
  });

export const arcEndpointSchema = z
  .discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("place"),
      placeId: idSchema.meta({
        description: "ID of a place in the same net as the transition.",
      }),
    }),
    z.strictObject({
      kind: z.literal("componentPort"),
      componentInstanceId: idSchema.meta({
        description:
          "ID of a component instance in the same net as the transition.",
      }),
      portPlaceId: idSchema.meta({
        description:
          "ID of a place marked `isPort: true` in the component the instance instantiates.",
      }),
    }),
  ])
  .meta({
    description:
      "Arc endpoint. Normal arcs reference a place in the same net; component-port arcs reference a port place on a component instance.",
  }) satisfies z.ZodType<ArcEndpoint>;

const assertSingleArcEndpoint = (ctx: {
  value: { placeId?: string; endpoint?: ArcEndpoint };
  issues: {
    push(issue: {
      code: "custom";
      path: string[];
      message: string;
      input: unknown;
    }): void;
  };
}) => {
  const { placeId, endpoint } = ctx.value;
  if ((placeId === undefined) === (endpoint === undefined)) {
    ctx.issues.push({
      code: "custom",
      path: ["endpoint"],
      message: "Provide exactly one of `placeId` or `endpoint`.",
      input: ctx.value,
    });
  }
};

export const inputArcSchema = z
  .strictObject({
    placeId: idSchema.optional().meta({
      description:
        "Legacy shorthand for a normal input place endpoint. Prefer `endpoint` for new data.",
    }),
    endpoint: arcEndpointSchema.optional().meta({
      description:
        'Input endpoint. Use `kind: "componentPort"` to consume/read/inhibit tokens from a component instance port.',
    }),
    weight: z.number().positive().meta({
      description:
        "Token multiplicity for this input arc. Standard arcs consume this many tokens; read arcs require and expose this many tokens without consuming them; inhibitor arcs require the source place to have fewer than this many tokens. For coloured standard/read input places this also determines the tuple length the transition's lambda and kernel see at `input.PlaceName` (weight 2 means a 2-token array).",
    }),
    type: z.enum(["standard", "inhibitor", "read"]).meta({
      description:
        "Standard arcs consume tokens from the input place; read arcs require and expose tokens to the lambda/kernel but do NOT consume them; inhibitor arcs prevent firing when the source place has at least the weight indicated and are NOT present in the lambda or kernel `input`.",
    }),
  })
  .check(assertSingleArcEndpoint)
  .meta({
    description: "Input arc from a place or component port into a transition.",
  }) satisfies z.ZodType<InputArc>;

export const outputArcSchema = z
  .strictObject({
    placeId: idSchema.optional().meta({
      description:
        "Legacy shorthand for a normal output place endpoint. Prefer `endpoint` for new data.",
    }),
    endpoint: arcEndpointSchema.optional().meta({
      description:
        'Output endpoint. Use `kind: "componentPort"` to produce tokens into a component instance port.',
    }),
    weight: z.number().positive().meta({
      description: "Number of tokens produced into the output place.",
    }),
  })
  .check(assertSingleArcEndpoint)
  .meta({
    description: "Output arc from a transition into a place or component port.",
  }) satisfies z.ZodType<OutputArc>;

export const arcDirectionSchema = z.enum(["input", "output"]).meta({
  description:
    "Whether the arc connects a place into a transition or a transition out to a place.",
});

export const enumValueSchema = z
  .strictObject({
    id: idSchema.meta({
      description: "Stable identifier for this enum value.",
    }),
    name: z
      .string()
      .max(ENTITY_NAME_MAX_LENGTH)
      .regex(/^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/, {
        error:
          "An enum value is named in snake_case: a lowercase letter, then lowercase letters and digits with single underscores between words, as in in_transit",
      })
      .meta({
        description:
          'snake_case name of the value, unique in its enum. Code and stored token values write it as a string: `token.status === "idle"`, `{ status: "busy" }`. At most 32 characters.',
      }),
    title: titleSchema,
  })
  .meta({
    description: "One value of an enum.",
  }) satisfies z.ZodType<EnumValue>;

const enumValuesSchema = z.array(enumValueSchema).max(MAX_ENUM_VALUES);

export const colorElementSchema = z
  .strictObject({
    id: idSchema.meta({
      description: "Stable identifier for this token attribute.",
    }),
    name: entityNameSchema("typeElement").meta({
      description:
        "snake_case name of the token attribute, unique in its type and used DIRECTLY in code. Lambdas, kernels, dynamics, visualizers, and metrics destructure tokens as `{ <name> }` (e.g. `machine_damage_ratio`, `x`, `velocity`). At most 32 characters.",
    }),
    type: z.enum(COLOR_ELEMENT_TYPES).meta({
      description:
        "`real` is continuous and may be updated by dynamics. `integer`, `boolean`, `uuid`, and `string` are discrete token attributes updated by transition kernels. `integer` values are stored as Float64 and rounded on read/write: they are exact only within ±2^53 (±9,007,199,254,740,992); values beyond that lose precision silently. `uuid` is a 128-bit RFC 4122 identifier: runtime code sees it as a `bigint`, frame buffers store it as two little-endian 64-bit lanes, and at-rest data (documents, scenarios) uses canonical lowercase strings. `uuid` fields are OPTIONAL in kernel outputs — omitted values are auto-generated deterministically from the seeded simulation RNG — and non-UUID inputs are converted deterministically via UUIDv5. `string` is variable-length text, compared by value: runtime code sees plain JS strings, and each distinct value is stored once per run via interning — frame buffers hold 64-bit pool references. Kernels and markings write `string` values (missing values become the empty string); dynamics can read but never update them. `enum` is one of a fixed list of named values, given by `values` or by `enumId`: runtime code sees the name of the value as a string and the checker refuses a name the enum does not have, frame buffers hold the ordinal of the value in one byte, and a missing value becomes the first of the list.",
    }),
    values: enumValuesSchema.optional().meta({
      description:
        "For an `enum` attribute that lists its own values: those values, in order. The first is the default. Leave out when `enumId` is set, and on every other type.",
    }),
    enumId: idSchema.optional().meta({
      description:
        "For an `enum` attribute that shares its values with others: the ID of an enum of the same net (an entry of `enums`), whose values the attribute takes. Leave out when `values` is set, and on every other type.",
    }),
  })
  .meta({
    description: "One typed attribute on a coloured token.",
  });

export const placeSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("place").meta({
      description:
        "PascalCase identifier used DIRECTLY in user code: lambdas and kernels reference input/output places as `input.PlaceName` and `{ PlaceName: [...] }`, metrics access them as `state.places.PlaceName.count`, scenario code-mode initial state keys are place names, and visualizer scope is implicitly per-place. Renaming a place with updatePlace rewrites the code that reads it.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    colorId: idSchema.nullable().meta({
      description:
        "ID of the token colour/type accepted by this place, or null for uncoloured token counts. Uncoloured places have no token attributes and do not appear in lambda/kernel `input` objects.",
    }),
    dynamicsEnabled: z.boolean().meta({
      description:
        "Whether the equations in `dynamics` update this place's tokens during simulation. Dynamics only run when this is true AND `dynamics` lists at least one equation AND `colorId` is set.",
    }),
    dynamics: z
      .array(
        z.strictObject({
          differentialEquationId: idSchema.meta({
            description:
              "ID of a differential equation whose `colorId` matches this place's `colorId`.",
          }),
        }),
      )
      .optional()
      .meta({
        description:
          "The differential equations composed into this place's dynamics, in order. A token's derivative is the SUM of every equation's contribution: an equation with `arity` n contributes to every unordered combination of n distinct tokens. Omit or leave empty for a place without dynamics.",
      }),
    capacity: z.int().nonnegative().nullable().optional().meta({
      description:
        "Optional maximum number of tokens this place will hold. A transition whose firing would take this place past its capacity is NOT enabled, exactly like a transition without enough input tokens — so a full place blocks the transitions that feed it and the limit is never exceeded. The check uses the net change per firing, so a transition that both consumes from and produces into this place is not blocked by its own output. A capacity of 0 means the place can never receive tokens. Omit or set null for unbounded. The initial marking must not exceed it.",
    }),
    isPort: z.boolean().optional().meta({
      description:
        "When true, this place is exposed as a component port on instances of the component that contains it.",
    }),
    portDirection: z.enum(portDirections).optional().meta({
      description:
        'For a port: the direction the component promises. `"in"`: the component\'s transitions only consume from the port. `"out"`: they only produce into it. `"inout"`: both. A read or an inhibitor arc moves no token and counts as neither. Omit to infer it from the component\'s arcs on the port and on what the component fuses it with.',
    }),
    visualizerCode: z.string().optional().meta({
      description:
        'Optional JavaScript function body with JSX returning one `<Visualizer.Svg>…</Visualizer.Svg>`. `tokens` holds this place\'s current tokens; `parameters` is keyed by each parameter\'s `name`. Ambient `width` and `height` are the drawable window dimensions. Optional root properties: `origin` ("top-left" or "center"), `viewBox` (instead of origin), and `navigation` ("none" or "pan-zoom"). Native `<svg>` is forbidden. No function wrapper or export is needed. Use `backgroundColor="#eff6ff"` for the background; Petrinaut controls the SVG size and window corners. SVG elements only; no imports, hooks or event handlers. Legacy `export default Visualization(({ tokens, parameters }) => …)` wrappers remain supported.',
    }),
    showAsInitialState: z.boolean().optional().meta({
      description:
        "Optional UI hint to show this place in the initial-state view.",
    }),
    x: z.number().meta({
      description: "Horizontal canvas position.",
    }),
    y: z.number().meta({
      description: "Vertical canvas position.",
    }),
  })
  .meta({
    description:
      "A Petri net place. Places store tokens and may optionally use colours and continuous dynamics.",
  }) satisfies z.ZodType<Place>;

export const transitionSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("transition").meta({
      description:
        "PascalCase name of the transition (e.g. ServeCustomer), unique in its net and at most 32 characters. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    metadata: metadataSchema,
    inputArcs: z.array(inputArcSchema).meta({
      description:
        "Input arcs that gate transition firing. Standard arcs consume tokens, read arcs observe tokens without consuming them, and inhibitor arcs block firing based on token counts.",
    }),
    outputArcs: z.array(outputArcSchema).meta({
      description:
        "Output arcs that receive tokens after this transition fires.",
    }),
    lambdaType: z.enum(["predicate", "stochastic"]).meta({
      description:
        "Use predicate for boolean enabling logic when transition lambda authoring is available; use stochastic for rate-based firing when stochasticity is available.",
    }),
    lambdaCode: z.string().meta({
      description: [
        "Optional function body ending in `return`, with `input` and `parameters` ambient (the legacy `export default Lambda((input, parameters) => …)` module form is also accepted).",
        "Lambda code is meaningful only when stochasticity is enabled OR when colours are enabled and the transition has at least one standard or read input arc from a coloured place.",
        "`input` is keyed by INPUT PLACE NAME (PascalCase) for coloured standard and read arcs, and the value is a tuple sized to that arc's weight (weight 2 means a 2-token array).",
        "Read arc tokens are present in `input` but are not consumed when the transition fires.",
        "Inhibitor arcs and uncoloured input places are NOT present in `input`.",
        "Each token is an object keyed by the colour type's element names (e.g. `{ x, y, velocity }`).",
        "`parameters` is keyed by each parameter's `name` (snake_case, e.g. `parameters.infection_rate`).",
        "Predicate lambdas MUST return a boolean (true = enabled given these tokens, false = disabled).",
        "Stochastic lambdas MUST return a non-negative number = expected firings per simulation second (0 disables, Infinity always fires).",
        "Lambda is called per token combination satisfying arc weights, so it MUST be deterministic — put randomness in the transition kernel, not here.",
        "Leave empty when lambda authoring is unavailable; the runtime supplies the always-enabled default.",
      ].join(" "),
    }),
    transitionKernelCode: z.string().meta({
      description: [
        "Optional function body ending in `return`, with `input` and `parameters` ambient (the legacy `export default TransitionKernel((input, parameters) => …)` module form is also accepted).",
        "Transition kernel code is meaningful only when colours are enabled and the transition has at least one coloured output place.",
        "`input` and `parameters` have the same shape as the transition's lambda.",
        "MUST return an object keyed by OUTPUT PLACE NAME with a tuple sized to that arc's weight. Coloured output places MUST be present; uncoloured output places MUST be omitted (they are auto-populated with empty tokens).",
        "Token attribute values must match the output type: real/integer use numbers, boolean uses booleans. When stochasticity is enabled, `real` attributes may also use `Distribution.Gaussian(mean, sd)` / `Distribution.Uniform(min, max)` / `Distribution.Lognormal(mu, sigma)` (discrete attributes always take plain values); each distribution is sampled once per token, and chained `.map(fn)` calls on the same distribution share that single sample.",
        "Leave empty when no coloured outputs exist.",
      ].join(" "),
    }),
    x: z.number().meta({
      description: "Horizontal canvas position.",
    }),
    y: z.number().meta({
      description: "Vertical canvas position.",
    }),
  })
  .meta({
    description:
      "A Petri net transition. Transitions connect places and define firing logic.",
  }) satisfies z.ZodType<Transition>;

export const colorSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("type").meta({
      description:
        "PascalCase name of the colour/type (e.g. Customer), unique in its net and at most 32 characters. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    iconSlug: z.string().min(1).meta({
      description:
        'Short icon identifier used by the UI for this colour/type. Typical values are `"circle"` or `"square"`; the UI defaults to `"circle"`.',
    }),
    displayColor: z.string().min(1).meta({
      description:
        'CSS colour string for the UI badge, e.g. `"#1E90FF"` or `"rgb(30,144,255)"`.',
    }),
    elements: z.array(colorElementSchema).meta({
      description:
        "Typed token attributes available on tokens of this colour/type. Element order matters: coloured initial state in scenario per_place mode supplies rows in this order.",
    }),
  })
  .meta({
    description:
      "A coloured-token type. Coloured places store token objects with these attributes.",
  }) satisfies z.ZodType<Color>;

export const enumDefinitionSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("enum").meta({
      description:
        "PascalCase name of the enum (e.g. MachineStatus), unique among the enums of its net and at most 32 characters. Code never writes it: code writes the names of the values. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    values: enumValuesSchema.meta({
      description:
        "The values an `enum` attribute naming this enum through `enumId` can take, in order. The first is the default.",
    }),
  })
  .meta({
    description:
      "A list of values that several `enum` attributes of the net's token types share.",
  }) satisfies z.ZodType<EnumDefinition>;

export const differentialEquationSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("differentialEquation").meta({
      description:
        "PascalCase name of the dynamics (e.g. Cooling), unique in its net and at most 32 characters. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    colorId: idSchema.nullable().meta({
      description:
        "ID of the colour/type whose token attributes this dynamics function updates. MUST match the `colorId` of every place that lists this equation in `dynamics`.",
    }),
    code: z.string().meta({
      description: [
        "Function body ending in `return`, with the input and `parameters` ambient (the module form `export default Dynamics((token, parameters) => …)`, with one parameter per coupled token, is also accepted).",
        "With `arity` 1 the input is `token`, ONE token of THIS place (`return { level: -token.level };`), and `tokens` is NOT defined. With `arity` 2 and above the input is `tokens`, a tuple of exactly `arity` tokens of THIS place (`const [a, b] = tokens;`). Neither is all tokens of the place, and neither holds other places' tokens.",
        "MUST return real-valued derivatives (i.e. dx/dt, NOT the new value): one record for arity 1, an array of `arity` records (one per token, in order) above that.",
        "Integer and boolean elements are discrete and remain unchanged by dynamics.",
        "`parameters` is keyed by each parameter's `name` (snake_case, e.g. `parameters.damage_per_second`).",
      ].join(" "),
    }),
    arity: z
      .int()
      .positive()
      .max(MAX_DIFFERENTIAL_EQUATION_ARITY)
      .meta({
        description: `How many tokens the equation couples, from 1 to ${MAX_DIFFERENTIAL_EQUATION_ARITY}. The simulator applies the code to every unordered combination of that many distinct tokens of the place, in index order, and sums the contributions into each token's derivative: 1 is a per-token equation (the usual case), 2 a pairwise interaction such as an attraction between every two tokens.`,
      }),
  })
  .meta({
    description:
      "A differential equation for continuous dynamics on coloured tokens. The `colorId` MUST match the colour of every place that lists this equation in `dynamics`, and returned derivatives only update that colour's real-valued elements.",
  }) satisfies z.ZodType<DifferentialEquation>;

export const parameterObjectSchema = z.strictObject({
  id: idSchema,
  name: entityNameSchema("parameter").meta({
    description:
      "snake_case name used DIRECTLY in user code as `parameters.<name>` (e.g. `parameters.crash_threshold`, NOT `parameters.crashThreshold`). Starts with a lowercase letter, holds only `[a-z0-9_]`, is unique in its net and at most 32 characters. Put free text for readers in `title`.",
  }),
  title: titleSchema,
  type: z.enum(["real", "integer", "boolean"]).meta({
    description:
      'Primitive parameter type. Real and integer values use numeric strings; boolean values use the literal strings `"true"` and `"false"`.',
  }),
  defaultValue: z.string().meta({
    description:
      'Default parameter value as a plain string: numeric for real/integer parameters (e.g. `"3"`, `"0.05"`) and `"true"` or `"false"` for booleans. Expressions are NOT supported here — use scenario `parameterOverrides` for expressions.',
  }),
});

export const parameterSchema = parameterObjectSchema
  .superRefine((parameter, context) => {
    const error = getParameterValueError(
      parameter.type,
      parameter.defaultValue,
    );
    if (error) {
      context.addIssue({
        code: "custom",
        path: ["defaultValue"],
        message: `Default value ${error}`,
      });
    }
  })
  .meta({
    description:
      "A net-level parameter available to executable SDCPN code and scenarios.",
  }) satisfies z.ZodType<Parameter>;

export const importSchema = z
  .strictObject({
    id: z.string().min(1).meta({
      description:
        "The library's ID, as its publisher writes it, e.g. `@hashintel/logistics`. Kept as written.",
    }),
  })
  .meta({
    description:
      "A library the document takes components from. Only its ID is stored: what it holds is resolved when the document is opened.",
  }) satisfies z.ZodType<Import>;

export const componentReferenceSchema = z
  .union([
    z.strictObject({
      id: idSchema.meta({
        description:
          "The ID of a component of the document, a UUID. Any other string is converted to a stable UUID.",
      }),
    }),
    z.strictObject({
      from: z.string().min(1).meta({
        description: "The ID of the import the component comes from.",
      }),
      id: z.string().min(1).meta({
        description:
          "The component's ID inside that library, as the library writes it.",
      }),
    }),
  ])
  .meta({
    description:
      "A reference to a component: `{ id }` names a component of the document, `{ from, id }` a component of an import.",
  }) satisfies z.ZodType<ComponentReference>;

export const componentInstanceSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("componentInstance").meta({
      description:
        "PascalCase name for the component instance (e.g. MainProcessor, Ward2). Used as a code-level identifier.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    metadata: metadataSchema,
    component: componentReferenceSchema.meta({
      description:
        "The component this instance instantiates, as `{ id }` for a component of the document or `{ from, id }` for a component of an import.",
    }),
    parameterValues: z.record(idSchema, z.string()).meta({
      description:
        "Per-instance parameter values keyed by parameter ID from the referenced component.",
    }),
    implementation: componentReferenceSchema.optional().meta({
      description:
        "For an instance of an interface: the component to run, as `{ id }` for a component of the document or `{ from, id }` for a component of an import. Omit to run the document's default implementation for the interface.",
    }),
    x: z.number().meta({
      description: "Horizontal canvas position.",
    }),
    y: z.number().meta({
      description: "Vertical canvas position.",
    }),
  })
  .meta({
    description:
      "A placed instance of a component: a component of the document, or a component of an import. Parent nets connect to its ports with fusions and transition arcs.",
  }) satisfies z.ZodType<ComponentInstance>;

/** A fusion member names a place the way an arc endpoint does. */
export const fusionMemberSchema = arcEndpointSchema.meta({
  description:
    'A fusion member: `kind: "place"` names a place of the net the fusion belongs to; `kind: "componentPort"` names a port of one of that net\'s component instances.',
}) satisfies z.ZodType<FusionMember>;

export const fusionSchema = z
  .strictObject({
    id: idSchema,
    members: z
      .array(fusionMemberSchema)
      .min(2)
      .check((context) => {
        const { duplicates, multipleAnchors } = fusionMemberIssues(
          context.value,
        );
        for (const index of duplicates) {
          context.issues.push({
            code: "custom",
            path: [index],
            message: "A fusion names each place or port once.",
            input: context.value[index],
          });
        }
        if (multipleAnchors) {
          context.issues.push({
            code: "custom",
            message:
              "A fusion holds at most one place of its own net; the other members are ports of component instances.",
            input: context.value,
          });
        }
      })
      .meta({
        description:
          "The places and ports that are one place when the net runs: at most one place of the net itself, plus ports of its component instances. At least two members.",
      }),
  })
  .meta({
    description:
      "A fusion set: a place of the net and ports of its component instances that act as one place in simulation.",
  }) satisfies z.ZodType<Fusion>;

/** The longest icon a component may carry, in characters of SVG markup. */
export const maxComponentIconLength = 16_384;

/** The elements an icon may hold: the root, groups and plain shapes. */
const componentIconElements = [
  "svg",
  "g",
  "path",
  "rect",
  "circle",
  "ellipse",
  "line",
  "polyline",
  "polygon",
];

/**
 * The first element of icon markup that an icon may not hold, as the markup
 * writes it, or `undefined` when there is none. A name in another case or
 * under a prefix is another element. What is left out can load, run or draw
 * without bound: a `use` draws another element again, so groups that each
 * use the one before twice ask for a billion shapes from an icon well under
 * the length limit.
 *
 * Every `<name` and `</name` counts, in a comment or an attribute too, and a
 * name ends where an HTML parser ends it, so nothing a parser may take for a
 * tag gets past.
 */
export const disallowedComponentIconElement = (
  markup: string,
): string | undefined => {
  const tagNames = /<\/?([^\t\n\f\r <>/!?][^\t\n\f\r <>/]*)/g;
  for (const [, name] of markup.matchAll(tagNames)) {
    if (name !== undefined && !componentIconElements.includes(name)) {
      return name;
    }
  }
  return undefined;
};

/** Why an icon that holds `element` is refused. */
export const describeDisallowedComponentIconElement = (
  element: string,
): string =>
  `An icon cannot hold a \`${element}\` element: only ${componentIconElements.slice(0, -1).join(", ")} and ${componentIconElements.at(-1)}.`;

export const componentSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("component").meta({
      description:
        "PascalCase name of the component (e.g. PackingLine), unique among the document's components and at most 32 characters. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    description: descriptionSchema,
    metadata: metadataSchema,
    iconSvg: z
      .string()
      .min(1)
      .max(maxComponentIconLength)
      .check((context) => {
        const element = disallowedComponentIconElement(context.value);
        if (element !== undefined) {
          context.issues.push({
            code: "custom",
            message: describeDisallowedComponentIconElement(element),
            input: context.value,
          });
        }
      })
      .optional()
      .meta({
        description:
          "SVG markup for the component's icon. Its shape is drawn in one colour on the component's instances, in place of the default cube. Keep it small: one `<svg>` with a `viewBox` that holds only `g`, `path`, `rect`, `circle`, `ellipse`, `line`, `polyline` and `polygon` elements. Any other element is refused.",
      }),
    displayColor: z.string().min(1).optional().meta({
      description:
        'CSS colour string for the component\'s icon and its tile, e.g. `"#1E90FF"`. Omit for the default glyph colour.',
    }),
    interface: z.literal(true).optional().meta({
      description:
        "When true, the component is an interface: a signature of ports, types and parameters with no transitions, which implements no interface itself. Instances of it run the implementation bound to them.",
    }),
    implements: z.array(idSchema).optional().meta({
      description:
        "IDs of the interface components this component implements: it has a port of the same name and token type for each of theirs, and a parameter of each name. Not for a component that is an interface: an interface cannot implement an interface.",
    }),
    places: z.array(placeSchema).meta({
      description: "Places local to this component.",
    }),
    transitions: z.array(transitionSchema).meta({
      description: "Transitions local to this component.",
    }),
    types: z.array(colorSchema).meta({
      description: "Token types local to this component.",
    }),
    enums: z.array(enumDefinitionSchema).optional().meta({
      description:
        "Enums local to this component, shared by the `enum` attributes of its token types.",
    }),
    differentialEquations: z.array(differentialEquationSchema).meta({
      description: "Differential equations local to this component.",
    }),
    parameters: z.array(parameterSchema).meta({
      description: "Parameters local to this component.",
    }),
    componentInstances: z.array(componentInstanceSchema).optional().meta({
      description: "Component instances placed inside this component.",
    }),
    fusions: z.array(fusionSchema).optional().meta({
      description:
        "Fusions among this component's places and the ports of the instances inside it.",
    }),
  })
  .meta({
    description:
      "A component: a net of its own, placed in other nets as component instances.",
  }) satisfies z.ZodType<Component>;

export type PlaceSchema = typeof placeSchema;
export type TransitionSchema = typeof transitionSchema;
export type ColorSchema = typeof colorSchema;
export type EnumDefinitionSchema = typeof enumDefinitionSchema;
export type DifferentialEquationSchema = typeof differentialEquationSchema;
export type ParameterSchema = typeof parameterSchema;
export type ComponentInstanceSchema = typeof componentInstanceSchema;
export type ComponentSchema = typeof componentSchema;
export type FusionSchema = typeof fusionSchema;
