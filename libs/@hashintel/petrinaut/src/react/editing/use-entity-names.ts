import { use } from "react";

import {
  newEntityName,
  takenEntityNames,
  uniqueEntityName,
  validateEntityNameAt,
  type EntityNameSite,
  type EntityNameValidation,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { usePetrinautInstance } from "../document/use-petrinaut-instance";

type WithoutNet<Site> = Site extends unknown
  ? Omit<Site, "componentId">
  : never;

/**
 * Where an entity of the open document is named. An entity of a net is in
 * the open net, so the site does not say which net.
 */
export type OpenNameSite = WithoutNet<EntityNameSite>;

export type EntityNames = {
  /**
   * `input` as the name of an entity at `site`, or why it cannot be one: it
   * has the form of its kind, and nothing else has it there. `exceptId` is
   * the entity being renamed, which can keep its own name.
   */
  validate: (
    site: OpenNameSite,
    input: string,
    exceptId?: string,
  ) => EntityNameValidation;
  /** Whether `name` can be the name at `site` as it is written. */
  accepts: (site: OpenNameSite, name: string, exceptId?: string) => boolean;
  /** The name a new entity at `site` starts with: `Place1`, then `Place2`. */
  next: (site: OpenNameSite) => string;
  /**
   * `desired` as a name nothing has at `site`: `Hospital Ward` gives
   * `HospitalWard`, then `HospitalWard2`.
   */
  unique: (site: OpenNameSite, desired: string) => string;
};

const inNet = (
  site: OpenNameSite,
  componentId: string | null,
): EntityNameSite => {
  switch (site.kind) {
    case "metric":
    case "constraint":
    case "scenario":
    case "component":
    case "scenarioParameter":
      return site;
    case "typeElement":
      return { ...site, componentId };
    default:
      return { kind: site.kind, componentId };
  }
};

/**
 * The names of the open document, for a field that takes a name and for an
 * action that adds an entity.
 *
 * Each function reads the document when it is called, so the hook renders
 * its component for no edit. Call them from an event handler. A component
 * that shows whether a name can stand while it renders reads the document
 * from `SDCPNContext` and asks Core's `validateEntityNameAt` itself.
 */
export const useEntityNames = (): EntityNames => {
  const instance = usePetrinautInstance();
  const { activeComponentId } = use(ActiveNetContext);

  const validate: EntityNames["validate"] = (site, input, exceptId) =>
    validateEntityNameAt(
      instance.definition.get(),
      inNet(site, activeComponentId),
      input,
      exceptId,
    );
  const taken = (site: OpenNameSite) =>
    takenEntityNames(instance.definition.get(), inNet(site, activeComponentId));

  return {
    validate,
    accepts: (site, name, exceptId) => {
      const result = validate(site, name, exceptId);
      return result.valid && result.name === name;
    },
    next: (site) => newEntityName(site.kind, taken(site)),
    unique: (site, desired) =>
      uniqueEntityName(site.kind, desired, taken(site)),
  };
};
