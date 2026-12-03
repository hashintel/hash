import { useRenameEntity } from "../../../../../react/editing/use-rename-entity";
import { describeRenameEffects } from "./describe-rename-effects";
import { DraftFieldInput } from "./draft-field-input";

import type { EntityIdKind } from "@hashintel/petrinaut-core";

interface EntityIdFieldProps {
  kind: EntityIdKind;
  /** The id the entity has now. */
  id: string;
  /** The token type of an attribute, or the scenario of a scenario parameter. */
  ownerId?: string;
  disabled?: boolean;
  /** Tooltip shown when hovering the input itself (eg. a read-only hint). */
  tooltip?: string;
}

/**
 * The id of an entity, as a field of its properties. A draft is checked on
 * blur: it must be an id of the kind that nothing else in the namespace has.
 * A valid one renames the entity, and every arc, reference and piece of code
 * that names it follows. While a draft is typed, a note under the field
 * counts what the rename would rewrite.
 */
export const EntityIdField: React.FC<EntityIdFieldProps> = ({
  kind,
  id,
  ownerId,
  disabled,
  tooltip,
}) => {
  const { rename, validate, effects } = useRenameEntity();
  const entity = ownerId === undefined ? { kind, id } : { kind, id, ownerId };

  return (
    <DraftFieldInput
      label="ID"
      sourceId={id}
      sourceValue={id}
      validate={(draft) => {
        const result = validate(entity, draft);
        return result.valid ? { valid: true, name: result.id } : result;
      }}
      onCommit={(to) => rename({ ...entity, to })}
      describeDraft={(draft) => {
        const renameEffects = effects(entity, draft);
        return renameEffects === null
          ? null
          : describeRenameEffects(renameEffects);
      }}
      monospace
      disabled={disabled}
      tooltip={tooltip}
    />
  );
};
