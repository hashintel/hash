/**
 * The fields a tree row edits in place: a definition's name, and the one
 * value a reader most often reaches for — a parameter's default, a token
 * type's colour, the type a place or an equation applies to. Everything else
 * stays in the Properties panel and the inspectors. The fields keep their
 * events to themselves, so typing in one never selects or walks the list.
 */

import { use, useRef, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { usePetrinautMutations } from "../../../../../../../react/hooks/use-petrinaut-mutations";
import { ActiveNetContext } from "../../../../../../../react/state/active-net-context";
import { useIsReadOnly } from "../../../../../../../react/state/use-is-read-only";
import { useDraftField } from "../../../../../../hooks/use-draft-field";

import type { SelectionItem } from "@hashintel/petrinaut-core";

const fieldStyle = css({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  marginLeft: "auto",
});

const inputStyle = css({
  width: "[9ch]",
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s115",
  textAlign: "right",
  backgroundColor: "[transparent]",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "[transparent]",
  borderRadius: "sm",
  paddingX: "1",
  _hover: { borderColor: "neutral.s40" },
  _focus: { borderColor: "blue.s70", outline: "[none]" },
});

const selectStyle = css({
  maxWidth: "[11ch]",
  fontFamily: "mono",
  fontSize: "xs",
  color: "neutral.s100",
  backgroundColor: "[transparent]",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "[transparent]",
  borderRadius: "sm",
  _hover: { borderColor: "neutral.s40" },
  _focus: { borderColor: "blue.s70", outline: "[none]" },
});

const swatchStyle = css({
  width: "4",
  height: "4",
  padding: "[0]",
  borderWidth: "[0]",
  borderRadius: "full",
  backgroundColor: "[transparent]",
  cursor: "pointer",
  "&::-webkit-color-swatch-wrapper": { padding: "[0]" },
  "&::-webkit-color-swatch": { borderRadius: "full", borderWidth: "[0]" },
});

const badgeStyle = css({
  flexShrink: 0,
  marginLeft: "auto",
  fontFamily: "mono",
  fontSize: "[10px]",
  color: "neutral.s80",
});

const renameInputStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s115",
  backgroundColor: "neutral.s00",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "blue.s70",
  borderRadius: "sm",
  paddingX: "1",
  outline: "[none]",
});

/**
 * Keeps a field's pointer and key events out of the row around it, which
 * would otherwise select the row on click and walk the list on arrows.
 * Escape hands focus back to the row.
 */
const InlineField: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the wrapper only fences its child's events.
  <span
    className={fieldStyle}
    onClick={(event) => event.stopPropagation()}
    onPointerDown={(event) => event.stopPropagation()}
    onDoubleClick={(event) => event.stopPropagation()}
    onKeyDown={(event) => {
      event.stopPropagation();
      if (event.key === "Escape") {
        event.currentTarget.closest<HTMLElement>("[role='option']")?.focus();
      }
    }}
  >
    {children}
  </span>
);

/** Renames a definition through the mutation its kind takes. */
const useRenameDefinition = () => {
  const mutations = usePetrinautMutations();
  return (item: SelectionItem, name: string) => {
    switch (item.type) {
      case "place":
        mutations.updatePlace({ placeId: item.id, update: { name } });
        return;
      case "transition":
        mutations.updateTransition({
          transitionId: item.id,
          update: { name },
        });
        return;
      case "type":
        mutations.updateType({ typeId: item.id, update: { name } });
        return;
      case "differentialEquation":
        mutations.updateDifferentialEquation({
          equationId: item.id,
          update: { name },
        });
        return;
      case "parameter":
        mutations.updateParameter({ parameterId: item.id, update: { name } });
        return;
      case "arc":
      case "componentInstance":
        return;
    }
  };
};

/**
 * The name being edited in place of a row's label. Enter commits, Escape
 * cancels, leaving the field commits unless Escape got there first.
 */
export const RenameField: React.FC<{
  item: SelectionItem;
  name: string;
  onDone: () => void;
}> = ({ item, name, onDone }) => {
  const rename = useRenameDefinition();
  const [draft, setDraft] = useState(name);
  const cancelledRef = useRef(false);

  const commit = () => {
    const trimmed = draft.trim();
    if (!cancelledRef.current && trimmed !== "" && trimmed !== name) {
      rename(item, trimmed);
    }
    onDone();
  };

  return (
    <InlineField>
      <input
        // eslint-disable-next-line jsx-a11y/no-autofocus -- the field replaces the label the user just chose to rename.
        autoFocus
        aria-label="Name"
        className={renameInputStyle}
        value={draft}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            cancelledRef.current = true;
            onDone();
          }
        }}
      />
    </InlineField>
  );
};

/** A parameter's default value, committed on Enter or when the field is left. */
export const ParameterValueField: React.FC<{ parameterId: string }> = ({
  parameterId,
}) => {
  const {
    activeNet: { parameters },
  } = use(ActiveNetContext);
  const { updateParameter } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const parameter = parameters.find(({ id }) => id === parameterId);
  const value = parameter?.defaultValue ?? "";
  const draft = useDraftField({ sourceId: parameterId, sourceValue: value });

  if (!parameter) {
    return null;
  }

  const commit = () => {
    if (!isReadOnly && draft.value !== value) {
      updateParameter({
        parameterId,
        update: { defaultValue: draft.value },
      });
    }
  };

  return (
    <InlineField>
      <input
        tabIndex={-1}
        aria-label={`Default value of ${parameter.name}`}
        className={inputStyle}
        readOnly={isReadOnly}
        value={draft.value}
        onChange={(event) => draft.setValue(event.target.value)}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
            event.currentTarget.blur();
          } else if (event.key === "Escape") {
            draft.setValue(value);
          }
        }}
      />
    </InlineField>
  );
};

/** A token type's display colour, as a swatch that opens the colour picker. */
export const TypeColorField: React.FC<{ typeId: string }> = ({ typeId }) => {
  const {
    activeNet: { types },
  } = use(ActiveNetContext);
  const { updateType } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const color = types.find(({ id }) => id === typeId);

  return color === undefined ? null : (
    <InlineField>
      <input
        type="color"
        tabIndex={-1}
        aria-label={`Colour of ${color.name}`}
        className={swatchStyle}
        disabled={isReadOnly}
        value={color.displayColor}
        onChange={(event) =>
          updateType({ typeId, update: { displayColor: event.target.value } })
        }
      />
    </InlineField>
  );
};

const UNTYPED = "";

/** The token type a place holds, or none. */
export const PlaceTypeField: React.FC<{ placeId: string }> = ({ placeId }) => {
  const {
    activeNet: { places, types },
  } = use(ActiveNetContext);
  const { updatePlace } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const place = places.find(({ id }) => id === placeId);

  return place === undefined ? null : (
    <InlineField>
      <select
        tabIndex={-1}
        aria-label={`Token type of ${place.name}`}
        className={selectStyle}
        disabled={isReadOnly}
        value={place.colorId ?? UNTYPED}
        onChange={(event) =>
          updatePlace({
            placeId,
            update: {
              colorId:
                event.target.value === UNTYPED ? null : event.target.value,
            },
          })
        }
      >
        <option value={UNTYPED}>untyped</option>
        {types.map((color) => (
          <option key={color.id} value={color.id}>
            {color.name || color.id}
          </option>
        ))}
      </select>
    </InlineField>
  );
};

/** The token type a differential equation applies to. */
export const EquationTypeField: React.FC<{ equationId: string }> = ({
  equationId,
}) => {
  const {
    activeNet: { differentialEquations, types },
  } = use(ActiveNetContext);
  const { updateDifferentialEquation } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const equation = differentialEquations.find(({ id }) => id === equationId);

  return equation === undefined ? null : (
    <InlineField>
      <select
        tabIndex={-1}
        aria-label={`Type ${equation.name} applies to`}
        className={selectStyle}
        disabled={isReadOnly}
        value={equation.colorId ?? UNTYPED}
        onChange={(event) =>
          updateDifferentialEquation({
            equationId,
            update: {
              colorId:
                event.target.value === UNTYPED ? null : event.target.value,
            },
          })
        }
      >
        <option value={UNTYPED}>no type</option>
        {types.map((color) => (
          <option key={color.id} value={color.id}>
            {color.name || color.id}
          </option>
        ))}
      </select>
    </InlineField>
  );
};

/** How a transition decides to fire, read off its rate code's kind. */
export const TransitionKindBadge: React.FC<{ transitionId: string }> = ({
  transitionId,
}) => {
  const {
    activeNet: { transitions },
  } = use(ActiveNetContext);
  const transition = transitions.find(({ id }) => id === transitionId);

  return transition === undefined ? null : (
    <span className={badgeStyle} title="Firing rule">
      {transition.lambdaType}
    </span>
  );
};
