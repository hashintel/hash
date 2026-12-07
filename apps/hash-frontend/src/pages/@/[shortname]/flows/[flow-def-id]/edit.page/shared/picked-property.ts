import { useContext, useEffect, useMemo } from "react";

import {
  compareOntologyTypeVersions,
  validateBaseUrl,
} from "@blockprotocol/type-system";

import { PropertyTypesContext } from "../../../../../../../shared/property-types-context";
import { getOutputLabel } from "./name-label";
import { getActionDefinition } from "./step-display";

import type {
  BaseUrl,
  PropertyTypeWithMetadata,
} from "@blockprotocol/type-system";
import type {
  FlowDefinition,
  PayloadKind,
  StepDefinition,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";

const isEntityPropertyValue = (
  value: unknown,
): value is { kind: "entityProperty"; propertyTypeBaseUrl: BaseUrl } => {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }

  const keys = Object.keys(value);

  if (
    keys.length !== 2 ||
    !keys.includes("kind") ||
    !keys.includes("propertyTypeBaseUrl")
  ) {
    return false;
  }

  const record = value as Record<string, unknown>;

  return (
    record.kind === "entityProperty" &&
    typeof record.propertyTypeBaseUrl === "string" &&
    validateBaseUrl(record.propertyTypeBaseUrl).type === "Ok"
  );
};

/** The base URL of an `EntityProperty` payload's property, if it carries one. */
export const getEntityPropertyBaseUrl = (payload: {
  kind: PayloadKind;
  value: unknown;
}): BaseUrl | null =>
  payload.kind === "EntityProperty" && isEntityPropertyValue(payload.value)
    ? payload.value.propertyTypeBaseUrl
    : null;

/** The base URL of the property an input that takes an entity property is given, if it's given one as a fixed value. */
export const getPickedProperty = (
  source: StepInputSource | undefined,
): BaseUrl | null =>
  source?.kind === "constant" ? getEntityPropertyBaseUrl(source.payload) : null;

/** The base URL of the property a step reads, if its action takes one `EntityProperty` input set to a fixed value. */
export const getStepPickedProperty = (
  step: StepDefinition<string>,
): BaseUrl | null => {
  if (step.kind !== "action") {
    return null;
  }

  const propertyInput = getActionDefinition(
    step.actionDefinitionId,
  )?.inputs.find(
    (input) =>
      "oneOfPayloadKinds" in input &&
      input.oneOfPayloadKinds.length === 1 &&
      input.oneOfPayloadKinds[0] === "EntityProperty" &&
      !input.array,
  );

  return propertyInput
    ? getPickedProperty(step.inputs[propertyInput.name])
    : null;
};

/**
 * The label for a step's output: for an output whose kind comes from a type parameter on a step that picks a property
 * (such as Read entity's), that property's title when known, else the action's output label.
 */
export const getStepOutputLabel = (
  step: StepDefinition<string>,
  outputName: string,
  propertyTitles?: ReadonlyMap<BaseUrl, string>,
): string => {
  if (step.kind === "action") {
    const output = getActionDefinition(step.actionDefinitionId)?.outputs.find(
      ({ name }) => name === outputName,
    );

    if (output && "typeParameter" in output && propertyTitles) {
      const picked = getStepPickedProperty(step);
      const title = picked ? propertyTitles.get(picked) : undefined;

      if (title) {
        return title;
      }
    }
  }

  return getOutputLabel(
    step.kind === "action" ? step.actionDefinitionId : undefined,
    outputName,
  );
};

const collectFlowPropertyUrls = (
  steps: StepDefinition<string>[],
): BaseUrl[] => {
  const urls: BaseUrl[] = [];

  for (const step of steps) {
    if (step.kind === "for-each") {
      urls.push(...collectFlowPropertyUrls(step.steps));
    } else {
      const picked = getStepPickedProperty(step);

      if (picked) {
        urls.push(picked);
      }
    }
  }

  return urls;
};

/**
 * Latest titles (including archived property types) for the requested property base URLs. Fetches property types only
 * when `baseUrls` is non-empty.
 */
export const usePropertyTitles = (
  baseUrls: readonly BaseUrl[],
): ReadonlyMap<BaseUrl, string> => {
  const context = useContext(PropertyTypesContext);
  const ensureFetched = context?.ensureFetched;
  const propertyTypes = context?.propertyTypes ?? null;
  const key = [...new Set(baseUrls)].sort().join(" ");

  useEffect(() => {
    if (key !== "") {
      ensureFetched?.();
    }
  }, [key, ensureFetched]);

  return useMemo(() => {
    const titles = new Map<BaseUrl, string>();

    if (key === "" || !propertyTypes) {
      return titles;
    }

    const requested = new Set(key.split(" "));
    const latestByBaseUrl = new Map<BaseUrl, PropertyTypeWithMetadata>();

    for (const propertyType of Object.values(propertyTypes)) {
      const { baseUrl, version } = propertyType.metadata.recordId;

      if (!requested.has(baseUrl)) {
        continue;
      }

      const previous = latestByBaseUrl.get(baseUrl);

      if (
        !previous ||
        compareOntologyTypeVersions(
          version,
          previous.metadata.recordId.version,
        ) > 0
      ) {
        latestByBaseUrl.set(baseUrl, propertyType);
      }
    }

    for (const [baseUrl, propertyType] of latestByBaseUrl) {
      titles.set(baseUrl, propertyType.schema.title);
    }

    return titles;
  }, [key, propertyTypes]);
};

/** Latest titles for every property picked on a step in `flowDefinition`, fetching only when at least one is. */
export const useFlowPropertyTitles = (
  flowDefinition: FlowDefinition<string>,
): ReadonlyMap<BaseUrl, string> => {
  const baseUrls = useMemo(
    () => collectFlowPropertyUrls(flowDefinition.steps),
    [flowDefinition.steps],
  );

  return usePropertyTitles(baseUrls);
};

/** The title of the latest version of one property type (including archived ones), fetching only when non-null. */
export const usePropertyTitle = (baseUrl: BaseUrl | null) => {
  const baseUrls = useMemo(() => (baseUrl ? [baseUrl] : []), [baseUrl]);
  const titles = usePropertyTitles(baseUrls);

  return baseUrl ? titles.get(baseUrl) : undefined;
};
