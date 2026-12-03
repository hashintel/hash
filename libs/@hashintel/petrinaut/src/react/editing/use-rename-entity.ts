import { use } from "react";

import {
  documentEntityKinds,
  entityIdsInScope,
  entityRenameEffects,
  validateEntityId,
  type EntityIdKind,
  type EntityRenameEffects,
  type SDCPN,
  type SelectionMap,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { SDCPNContext } from "../document/sdcpn-context";
import { useEditorActions } from "../state/editor-context";
import { usePetrinautMutations } from "./use-petrinaut-mutations";

/** An entity of the open net, or of the document, and the id it takes. */
export type EntityRename = {
  kind: EntityIdKind;
  /** The id the entity has now. */
  id: string;
  /** The id it takes. */
  to: string;
  /** The token type of an attribute, or the scenario of a scenario parameter. */
  ownerId?: string;
};

export type EntityIdDraftResult =
  | { valid: true; id: string }
  | { valid: false; error: string };

/**
 * Whether `draft` can be the id of the entity: an id of its kind that no
 * other entity of its namespace has. The id the entity has now is valid. An
 * entity that does not exist yet has no `id`.
 */
export const validateEntityIdDraft = (
  sdcpn: SDCPN,
  entity: {
    kind: EntityIdKind;
    id?: string;
    ownerId?: string;
    componentId: string | null;
  },
  draft: string,
): EntityIdDraftResult => {
  const result = validateEntityId(entity.kind, draft.trim());
  if (!result.valid || result.id === entity.id) {
    return result;
  }
  const taken = entityIdsInScope(sdcpn, {
    kind: entity.kind,
    componentId: entity.componentId,
    ownerId: entity.ownerId,
  });
  return taken.has(result.id)
    ? {
        valid: false,
        error: `The ID \`${result.id}\` is taken. Every ID is unique.`,
      }
    : result;
};

/** `selection` with the item of id `from` listed under `to`, in its place. */
const renameInSelection = (
  selection: SelectionMap,
  kind: EntityIdKind,
  from: string,
  to: string,
): SelectionMap => {
  const item = selection.get(from);
  if (item === undefined || item.type !== kind) {
    return selection;
  }
  return new Map(
    [...selection].map(([id, selected]) =>
      id === from ? [to, { ...selected, id: to }] : [id, selected],
    ),
  );
};

/**
 * The one way the editor changes an id. The rename goes through the edit
 * guard to Core, which rewrites every arc, reference and piece of code that
 * names the entity. What the editor holds of the entity follows in the same
 * update: its selection, and the open net when the component it shows is the
 * one renamed. Answers whether the change was made.
 *
 * Core throws on an id that is not valid or is taken: check a draft with
 * `validate` first, and call `rename` with what it returns.
 *
 * `effects` says what a rename to a draft would rewrite, before it is made:
 * null for a draft the entity cannot take, and for the id it has.
 */
export const useRenameEntity = (): {
  rename: (rename: EntityRename) => boolean;
  validate: (
    entity: Omit<EntityRename, "to">,
    draft: string,
  ) => EntityIdDraftResult;
  effects: (
    entity: Omit<EntityRename, "to">,
    draft: string,
  ) => EntityRenameEffects | null;
} => {
  const { renameEntity } = usePetrinautMutations();
  const { petriNetDefinition } = use(SDCPNContext);
  const { activeComponentId, setActiveComponentId } = use(ActiveNetContext);
  const { setSelection } = useEditorActions();

  const validate = (
    entity: Omit<EntityRename, "to">,
    draft: string,
  ): EntityIdDraftResult =>
    validateEntityIdDraft(
      petriNetDefinition,
      { ...entity, componentId: activeComponentId },
      draft,
    );

  return {
    validate,
    effects: (entity, draft) => {
      const result = validate(entity, draft);
      if (!result.valid || result.id === entity.id) {
        return null;
      }
      return entityRenameEffects(petriNetDefinition, {
        kind: entity.kind,
        // What belongs to the document is in none of its nets.
        componentId: documentEntityKinds.has(entity.kind)
          ? null
          : activeComponentId,
        ...(entity.ownerId === undefined ? {} : { ownerId: entity.ownerId }),
        from: entity.id,
        to: result.id,
      });
    },
    rename: ({ kind, id, to, ownerId }) => {
      if (to === id) {
        return false;
      }
      const renamed = renameEntity(
        ownerId === undefined ? { kind, id, to } : { kind, id, to, ownerId },
      );
      if (!renamed) {
        return false;
      }
      if (kind === "component" && activeComponentId === id) {
        setActiveComponentId(to);
      } else {
        setSelection((selection) => renameInSelection(selection, kind, id, to));
      }
      return true;
    },
  };
};
