/**
 * Libraries: what a host hands over for an import of a document. A library
 * lists components under ids of its own, each with ports and parameters and,
 * when it runs, a body. A component without a body is an interface (see
 * `interfaces.ts`). A library is checked once, when it arrives, and each of
 * its components is read from then on in the shape a document's own
 * components have, so every reader takes both the same way.
 *
 * Every id of a library is kept as written, and is an id of its kind as a
 * document writes one (see `validation/entity-id.ts`): a component, a port
 * and a token type in PascalCase, a parameter and a token attribute in
 * snake_case.
 */

import { z } from "zod";

import { componentSchema } from "../schemas/entity-schemas";
import { COLOR_ELEMENT_TYPES } from "../tokens/type-policies";
import { colorsStructurallyEqual } from "./fusions";
import { portDirections } from "./ports";

import type {
  Color,
  ColorElementType,
  Component,
  DifferentialEquation,
  Parameter,
  Place,
  PortDirection,
  Transition,
} from "../types/sdcpn";

/** The tokens a port carries. Ports with the same elements can be fused. */
export type LibraryTokenType = {
  /** The id the token type has in the component. */
  id: string;
  /** CSS colour of the ports that carry these tokens. */
  displayColor: string;
  /** `id` is what code reads the attribute by: `token.<id>`. */
  elements: { id: string; type: ColorElementType }[];
};

export type LibraryPort = {
  /**
   * Unique among the component's ports, and the same from one version of the
   * library to the next: documents name the port by it, and code reads it as
   * `<instance id>::<id>`. For a component with a body, the id of the place
   * of the body the port is.
   */
  id: string;
  /** Absent, the direction is read off the body's arcs. */
  direction?: PortDirection;
  /** Absent, the port carries plain tokens. */
  tokenType?: LibraryTokenType;
};

/**
 * A parameter, under the id documents key an instance's values by and code
 * reads it by.
 */
export type LibraryParameter = Parameter;

/**
 * What a component runs, as a component of a document holds its own content.
 * The places `ports` name are its ports, whatever the places themselves say.
 * Its ids need only be distinct within it, as those of any net.
 */
export type LibraryComponentBody = {
  places: Place[];
  transitions: Transition[];
  types?: Color[];
  differentialEquations?: DifferentialEquation[];
};

export type LibraryComponent = {
  /**
   * Unique in the library, and the same from one version of the library to
   * the next: documents name the component by it.
   */
  id: string;
  description?: string;
  /** SVG markup, drawn as an image in one colour. */
  iconSvg?: string;
  /** CSS colour of the icon and its tile. */
  displayColor?: string;
  ports: LibraryPort[];
  parameters?: LibraryParameter[];
  /**
   * Absent, the component is an interface: an instance of it runs the
   * implementation bound to it.
   */
  body?: LibraryComponentBody;
};

export type Library = {
  /** The id documents import the library by. */
  id: string;
  name: string;
  components: LibraryComponent[];
};

/**
 * A library that passed its checks. Each component has the shape of a
 * document's own, and it and everything in it has the id the library gives
 * it, as written: a document names a component, a port and a parameter by
 * those ids.
 */
export type ResolvedLibrary = {
  id: string;
  name: string;
  components: Component[];
};

/** The libraries that resolved, by the id of their import. */
export type ResolvedLibraries = ReadonlyMap<string, ResolvedLibrary>;

const identified = z.looseObject({ id: z.string().min(1) });

const tokenTypeSchema = z.strictObject({
  id: z.string().min(1),
  displayColor: z.string().min(1),
  elements: z.array(
    z.strictObject({
      id: z.string().min(1),
      type: z.enum(COLOR_ELEMENT_TYPES),
    }),
  ),
});

const portSchema = z.strictObject({
  id: z.string().min(1),
  direction: z.enum(portDirections).optional(),
  tokenType: tokenTypeSchema.optional(),
});

/**
 * The outline of a library: enough to name what is wrong with it. What a
 * component holds is checked as a document's own is, in `toComponent`.
 */
const librarySchema = z.strictObject({
  id: z.string().min(1),
  name: z.string().min(1),
  components: z.array(
    z.strictObject({
      id: z.string().min(1),
      description: z.string().optional(),
      iconSvg: z.string().optional(),
      displayColor: z.string().optional(),
      ports: z.array(portSchema),
      parameters: z.array(identified).optional(),
      body: z
        .strictObject({
          places: z.array(z.unknown()),
          transitions: z.array(z.unknown()),
          types: z.array(z.unknown()).optional(),
          differentialEquations: z.array(z.unknown()).optional(),
        })
        .optional(),
    }),
  ),
});

type LibraryOutline = z.output<typeof librarySchema>;
type ComponentOutline = LibraryOutline["components"][number];
type PortOutline = ComponentOutline["ports"][number];

const describeIssues = (error: z.ZodError): string =>
  error.issues
    .map(({ path, message }) =>
      path.length > 0 ? `${path.join(".")}: ${message}` : message,
    )
    .join("; ");

/** Throws when two of `items` share an id. */
const assertDistinctIds = (
  items: readonly { id: string }[],
  what: string,
  owner: string,
): void => {
  const seen = new Set<string>();
  for (const { id } of items) {
    if (seen.has(id)) {
      throw new Error(`${owner} has two ${what} with the id \`${id}\`.`);
    }
    seen.add(id);
  }
};

/**
 * The token types the ports of a component without a body declare, one per
 * id. Throws when one id is declared in two ways.
 */
const declaredTypes = (component: ComponentOutline, owner: string): Color[] => {
  const typesById = new Map<string, Color>();
  for (const { tokenType } of component.ports) {
    if (!tokenType) {
      continue;
    }
    const declared = typesById.get(tokenType.id);
    if (declared && !colorsStructurallyEqual(declared, tokenType)) {
      throw new Error(
        `${owner} declares the token type \`${tokenType.id}\` in two ways.`,
      );
    }
    typesById.set(
      tokenType.id,
      declared ?? {
        id: tokenType.id,
        iconSlug: "circle",
        displayColor: tokenType.displayColor,
        elements: tokenType.elements.map((element) => ({ ...element })),
      },
    );
  }
  return [...typesById.values()];
};

/**
 * The places of a body with the ones `ports` name marked as its ports, and
 * no other. Throws when a port names no place, or a place of another token
 * type: the list of ports is what a reader of the library goes by.
 */
const markPorts = (
  body: Component,
  ports: readonly PortOutline[],
  owner: string,
): Place[] => {
  const portsById = new Map(ports.map((port) => [port.id, port]));
  for (const [id, port] of portsById) {
    const place = body.places.find((candidate) => candidate.id === id);
    if (!place) {
      throw new Error(
        `Port \`${port.id}\` of ${owner} names a place its body does not have.`,
      );
    }
    const placeType = body.types.find(
      ({ id: typeId }) => typeId === place.colorId,
    );
    if (!colorsStructurallyEqual(port.tokenType, placeType)) {
      throw new Error(
        `Port \`${port.id}\` of ${owner} declares another token type than the place of its body holds.`,
      );
    }
  }
  return body.places.map(
    ({ isPort: _isPort, portDirection: ownDirection, ...place }) => {
      const port = portsById.get(place.id);
      const direction = port?.direction ?? ownDirection;
      return port
        ? {
            ...place,
            isPort: true,
            ...(direction === undefined ? {} : { portDirection: direction }),
          }
        : place;
    },
  );
};

/** A component of a library in the shape of a document's own. Throws on one a document would not accept. */
const toComponent = (
  outline: ComponentOutline,
  libraryId: string,
): Component => {
  const owner = `component \`${outline.id}\` of library \`${libraryId}\``;
  assertDistinctIds(outline.ports, "ports", `The ${owner}`);
  assertDistinctIds(outline.parameters ?? [], "parameters", `The ${owner}`);

  const { body } = outline;
  const types = declaredTypes(outline, `The ${owner}`);
  const parsed = componentSchema.safeParse({
    id: outline.id,
    description: outline.description,
    iconSvg: outline.iconSvg,
    displayColor: outline.displayColor,
    parameters: outline.parameters ?? [],
    ...(body
      ? {
          places: body.places,
          transitions: body.transitions,
          types: body.types ?? [],
          differentialEquations: body.differentialEquations ?? [],
        }
      : {
          interface: true,
          places: outline.ports.map((port, index) => ({
            id: port.id,
            colorId: port.tokenType?.id ?? null,
            dynamicsEnabled: false,
            isPort: true,
            portDirection: port.direction,
            // A place needs a position: nothing opens a component of a
            // library to show these.
            x: 0,
            y: index * 100,
          })),
          transitions: [],
          types,
          differentialEquations: [],
        }),
  });
  if (!parsed.success) {
    throw new Error(
      `The ${owner} is not valid: ${describeIssues(parsed.error)}`,
    );
  }
  const component: Component = parsed.data;
  return body
    ? {
        ...component,
        places: markPorts(component, outline.ports, `the ${owner}`),
      }
    : component;
};

/**
 * Checks what a host resolved the import `importId` to, and gives each of its
 * components in the shape of a document's own. Throws, in a sentence a user
 * can read, on a library under another id, on two components, two ports or
 * two parameters that share an id, and on a component a document would not
 * accept.
 */
export const resolveLibrary = (
  importId: string,
  library: unknown,
): ResolvedLibrary => {
  const outline = librarySchema.safeParse(library);
  if (!outline.success) {
    throw new Error(
      `The library \`${importId}\` is not valid: ${describeIssues(outline.error)}`,
    );
  }
  const { id, name, components } = outline.data;
  if (id !== importId) {
    throw new Error(
      `The library resolved for \`${importId}\` has the id \`${id}\`.`,
    );
  }
  assertDistinctIds(components, "components", `The library \`${id}\``);
  return {
    id,
    name,
    components: components.map((declared) => toComponent(declared, id)),
  };
};
