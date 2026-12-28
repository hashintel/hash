import {
  getOversizedPersonAttributes,
  maxPersonAttributeValueBytes,
  validatePersonAttributeName,
} from "./person-attributes.js";
import {
  validatePropertiesWithMetadata,
  validatePropertyPatches,
} from "./property-values.js";
import {
  allPayloadKinds,
  payloadKindTraits,
  storedArrayPayloadKinds,
  storedPayloadKinds,
} from "./types.js";

import type { ConnectionSource, ConnectionTarget } from "./can-connect.js";
import type { PersonAttributes } from "./person-attributes.js";
import type {
  BuiltSource,
  FallbackValueSource,
  Payload,
  PayloadKind,
  PropertyValueSource,
  StepInputSource,
  ValueSource,
} from "./types.js";
import type {
  PropertyObjectWithMetadata,
  PropertyPatchOperation,
  PropertyWithMetadata,
} from "@blockprotocol/type-system";

/*
 * Sources that build one value from several: an entity's properties, the changes to them, or a person's attributes,
 * where each value has a source of its own. Every value a built source takes is one of its parts. Anything that follows
 * a step's connections reads them with `getValueSources`, and an executor builds the input's payload with
 * `buildSourcePayload` once it has a value for every part, or knows that an optional part's value won't come.
 */

const storedKinds: readonly PayloadKind[] = [
  ...storedPayloadKinds,
  ...storedArrayPayloadKinds,
];

/**
 * The kinds of value a property can take from a source: those that are one primitive value underneath. A kind that can
 * be stored by reference isn't one, as a reference built into properties is never resolved: an item of a stored list
 * of entity IDs is a reference to it.
 */
const propertyValueKinds: readonly PayloadKind[] = allPayloadKinds.filter(
  (kind) =>
    payloadKindTraits[kind].primitive !== null && !storedKinds.includes(kind),
);

/** What can feed a property's value: one value of a kind a property can hold, which is always present. */
export const propertyValueTarget: ConnectionTarget = {
  oneOfPayloadKinds: propertyValueKinds,
  array: false,
  required: true,
};

/**
 * What can feed a person's attribute: one text, number or boolean, which may be missing. A missing one is left out of
 * what Update person saves.
 */
export const personAttributeValueTarget: ConnectionTarget = {
  oneOfPayloadKinds: ["Text", "Number", "Boolean"],
  array: false,
  required: false,
};

export const isBuiltSource = (source: StepInputSource): source is BuiltSource =>
  source.kind === "properties" ||
  source.kind === "property-patches" ||
  source.kind === "person-attributes";

/** One of the values a built source takes. */
type SourcePart = {
  /** Identifies the part within its source. */
  key: string;
  /** Where the part's own source is within the built source, e.g. `["values", 0, "from"]`. */
  path: (string | number)[];
  from: ValueSource;
  /**
   * Whether the source is built without the part when its value is missing, once it's known that the value won't come.
   * A part that isn't optional is needed: without it, its step waits, or is skipped if the part's connection says so.
   */
  optional: boolean;
};

/*
 * A part is identified by its position in its source's list, as an invalid list may give one property two values, or
 * patch it twice.
 */
const getPartKey = (index: number) => String(index);

/** The values a built source takes, in the order it lists them. A removal takes none. */
export const getSourceParts = (source: BuiltSource): SourcePart[] => {
  switch (source.kind) {
    case "properties":
      return source.values.map(({ from }, valueIndex) => ({
        key: getPartKey(valueIndex),
        path: ["values", valueIndex, "from"],
        from,
        optional: false,
      }));
    case "property-patches":
      return source.patches.flatMap((patch, patchIndex) =>
        patch.op === "remove"
          ? []
          : [
              {
                key: getPartKey(patchIndex),
                path: ["patches", patchIndex, "from"],
                from: patch.from,
                optional: false,
              },
            ],
      );
    /* An attribute is left out when its value is missing, unless its connection skips the step instead. */
    case "person-attributes":
      return source.values.map(({ from }, valueIndex) => ({
        key: getPartKey(valueIndex),
        path: ["values", valueIndex, "from"],
        from,
        optional: from.kind === "constant" || from.whenMissing !== "skip",
      }));
  }
};

/** Every value a step input takes: its source, each part of a built one, or a value and its fallback. */
export const getValueSources = (source: StepInputSource): ValueSource[] =>
  isBuiltSource(source)
    ? getSourceParts(source).map(({ from }) => from)
    : source.kind === "fallback"
      ? [source.primary, source.fallback]
      : [source];

/**
 * A step input's source with each value source it takes replaced by what `mapValueSource` returns for it. Returns the
 * source itself if none changes.
 */
export const mapValueSources = (
  source: StepInputSource,
  mapValueSource: (valueSource: ValueSource) => ValueSource,
): StepInputSource => {
  if (source.kind === "fallback") {
    /* Only the step or output a value names changes, so a connected value stays one a fallback can have. */
    const primary = mapValueSource(source.primary) as FallbackValueSource;
    const fallback = mapValueSource(source.fallback) as FallbackValueSource;

    return primary === source.primary && fallback === source.fallback
      ? source
      : { ...source, primary, fallback };
  }

  if (!isBuiltSource(source)) {
    return mapValueSource(source);
  }

  const mapPart = <Part extends { from: ValueSource }>(part: Part): Part => {
    const from = mapValueSource(part.from);

    return from === part.from ? part : { ...part, from };
  };

  if (source.kind === "properties") {
    const values = source.values.map(mapPart);

    return values.every((value, index) => value === source.values[index])
      ? source
      : { ...source, values };
  }

  if (source.kind === "person-attributes") {
    const values = source.values.map(mapPart);

    return values.every((value, index) => value === source.values[index])
      ? source
      : { ...source, values };
  }

  const patches = source.patches.map((patch) =>
    patch.op === "remove" ? patch : mapPart(patch),
  );

  return patches.every((patch, index) => patch === source.patches[index])
    ? source
    : { ...source, patches };
};

/** The shape of the value a built source builds, which is always present. */
export const getBuiltSourceShape = (source: BuiltSource): ConnectionSource => {
  switch (source.kind) {
    case "properties":
      return {
        payloadKind: "PropertyObjectWithMetadata",
        array: false,
        required: true,
      };
    case "property-patches":
      return { payloadKind: "PropertyPatch", array: true, required: true };
    case "person-attributes":
      return { payloadKind: "PersonAttributes", array: false, required: true };
  }
};

/**
 * Builds the payload a built source gives its input, from the value of each of its parts: the same payload a constant
 * with those values would give. `getPartValue` gives `undefined` for an optional part whose value is missing, which is
 * left out.
 */
export const buildSourcePayload = (
  source: BuiltSource,
  getPartValue: (partKey: string) => unknown,
): Payload => {
  if (source.kind === "person-attributes") {
    return {
      kind: "PersonAttributes",
      /* Parts are checked as text, numbers or booleans when the definition is validated. */
      value: Object.fromEntries(
        source.values.flatMap(({ attribute }, valueIndex) => {
          const value = getPartValue(getPartKey(valueIndex));

          return value === undefined ? [] : [[attribute, value]];
        }),
      ) as PersonAttributes,
    };
  }

  /* A definition's strings are checked as base URLs and data type IDs when it's validated (`validateBuiltSource`). */
  const toProperty = (partKey: string, { dataTypeId }: PropertyValueSource) =>
    ({
      value: getPartValue(partKey),
      metadata: { dataTypeId },
    }) as PropertyWithMetadata;

  if (source.kind === "properties") {
    return {
      kind: "PropertyObjectWithMetadata",
      value: {
        value: Object.fromEntries(
          source.values.map((value, valueIndex) => [
            value.propertyBaseUrl,
            toProperty(getPartKey(valueIndex), value),
          ]),
        ),
      } as PropertyObjectWithMetadata,
    };
  }

  return {
    kind: "PropertyPatch",
    value: source.patches.map((patch, patchIndex) =>
      patch.op === "remove"
        ? { op: patch.op, path: patch.path }
        : {
            op: patch.op,
            path: patch.path,
            property: toProperty(getPartKey(patchIndex), patch),
          },
    ) as PropertyPatchOperation[],
  };
};

/**
 * Checks a built source apart from where its values come from, returning why it's invalid: what it builds must pass
 * the check a constant does, whatever values it's given. Properties are also checked for one given two values, which
 * the object they're built into can't show.
 */
export const validateBuiltSource = (
  source: BuiltSource,
): string | undefined => {
  if (source.kind === "person-attributes") {
    const givenNames = new Set<string>();

    for (const { attribute } of source.values) {
      const problem = validatePersonAttributeName(attribute);

      if (problem) {
        return problem;
      }

      if (givenNames.has(attribute)) {
        return `Attribute "${attribute}" is given a value more than once: give one value per attribute.`;
      }

      givenNames.add(attribute);
    }

    /* A fixed value is known now, so one Customer.io would refuse fails here rather than when the step runs. */
    const oversized = getOversizedPersonAttributes(
      buildSourcePayload(source, (partKey) => {
        const { from } = source.values[Number(partKey)]!;

        return from.kind === "constant" ? from.payload.value : undefined;
      }).value as PersonAttributes,
    );

    return oversized.length === 0
      ? undefined
      : `${oversized.map((name) => `"${name}"`).join(", ")} ${oversized.length === 1 ? "is" : "are"} longer than Customer.io's ${maxPersonAttributeValueBytes.toLocaleString("en")} bytes.`;
  }

  const { value } = buildSourcePayload(source, () => null);

  if (source.kind === "property-patches") {
    return validatePropertyPatches(value as PropertyPatchOperation[]);
  }

  const givenBaseUrls = new Set<string>();

  for (const { propertyBaseUrl } of source.values) {
    if (givenBaseUrls.has(propertyBaseUrl)) {
      return `Property ${propertyBaseUrl} is given a value more than once: give one value per property.`;
    }

    givenBaseUrls.add(propertyBaseUrl);
  }

  return validatePropertiesWithMetadata(value as PropertyObjectWithMetadata);
};
