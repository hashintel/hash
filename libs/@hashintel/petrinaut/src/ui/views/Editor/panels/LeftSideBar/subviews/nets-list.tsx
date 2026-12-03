import { use, useEffect, useRef, useState } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css, cva } from "@hashintel/ds-helpers/css";
import {
  entityIdsInScope,
  formatEntityId,
  isInterface,
  newEntityId,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { usePetrinautDefinitionSelector } from "../../../../../../react/document/use-document";
import { usePetrinautInstance } from "../../../../../../react/document/use-petrinaut-instance";
import { useIsReadOnly } from "../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { useRenameEntity } from "../../../../../../react/editing/use-rename-entity";
import { usePetrinautPresentation } from "../../../../../presentation/presentation-context";
import { ComponentGlyph } from "../../../../../shared/component-glyph";
import { focusLands } from "../../../../../worksheet/focus-flow";
import { useFocusStops } from "../../../../../worksheet/use-focus-stops";
import { UI_MESSAGES } from "../../../shared/ui-messages";
import { ComponentOptionsPopover } from "./component-options-popover";
import { RowActionCell } from "./row-action-cell";

import type {
  FocusStop,
  FocusStopTarget,
} from "../../../../../worksheet/use-focus-stops";

const listStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[1px]",
  mx: "-1",
});

const itemStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "1.5",
    minHeight: "8",
    p: "1",
    borderRadius: "lg",
    fontSize: "sm",
    fontWeight: "medium",
    color: "neutral.s115",
    cursor: "pointer",
    transition: "[background-color 100ms ease-out]",
    _hover: {
      backgroundColor: "neutral.bg.surface.hover",
      "& [data-row-action]": { display: "flex" },
    },
    _focus: {
      outline: "none",
      backgroundColor: "neutral.bg.surface.hover",
    },
    /* The row's buttons show on hover or while the row or a button holds
       focus. Hidden with `display` so they take no width until shown. */
    "& [data-row-action]": {
      display: "none",
    },
    "&:focus-within [data-row-action]": {
      display: "flex",
    },
    /* The options popover hangs off the gear: the gear has to stay laid out
       while it is open, or the popover loses its anchor. */
    "&[data-options-open] [data-row-action]": {
      display: "flex",
    },
  },
  variants: {
    active: {
      true: {
        backgroundColor: "blue.s30",
        fontWeight: "semibold",
        _hover: {
          backgroundColor: "blue.s40",
        },
        _focus: {
          backgroundColor: "blue.s40",
        },
      },
    },
  },
});

const iconStyle = css({
  flexShrink: 0,
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  color: "neutral.s70",
});

const nameStyle = css({
  flex: "1",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  minWidth: "0",
});

const renameInputStyle = css({
  flex: "1",
  minWidth: "0",
  fontSize: "sm",
  fontWeight: "medium",
  background: "[transparent]",
  border: "none",
  outline: "none",
  color: "[inherit]",
  padding: "0",
  width: "full",
  "&[aria-invalid=true]": {
    color: "red.s90",
  },
});

/**
 * The id a typed text stands for: the nearest id of a component, so
 * `packing line` is `PackingLine`. Empty text stays empty, for the check of
 * an id to refuse.
 */
const componentIdOf = (text: string): string =>
  text.trim() === "" ? "" : formatEntityId("component", text);

export const NetsHeaderAction: React.FC = () => {
  // The document is read when a component is added, so the button renders
  // for no edit.
  const instance = usePetrinautInstance();
  const { addComponent } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  return (
    <Button
      aria-label="Add component"
      size="xs"
      variant="ghost"
      iconName="plus"
      disabled={isReadOnly}
      tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : "Add component"}
      onClick={() => {
        addComponent({
          id: newEntityId(
            "component",
            entityIdsInScope(instance.definition.get(), {
              kind: "component",
              componentId: null,
            }),
          ),
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [],
          componentInstances: [],
        });
      }}
    />
  );
};

const ROOT_STOP_ID = "root";

const targetKey = (target: FocusStopTarget): string =>
  `${target.stopId}:${target.column}`;

export const NetNavigationList: React.FC<{
  /** Called after a net is picked, so a menu host can close itself. */
  onSelect?: () => void;
}> = ({ onSelect }) => {
  const presentation = usePetrinautPresentation();
  const components = usePetrinautDefinitionSelector(
    (definition) => definition.components,
  );
  const { activeComponentId, setActiveComponentId } = use(ActiveNetContext);
  const { removeComponent } = usePetrinautMutations();
  const { rename, validate } = useRenameEntity();
  const isReadOnly = useIsReadOnly();
  const mutationActionsVisible = presentation.showMutationActions;

  // The component whose id is being typed, and the text typed so far.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // Enter and Escape take the input away, and a browser blurs it as it
  // goes: that blur commits nothing.
  const closedByKeyRef = useRef(false);
  const targets = useRef<Map<string, HTMLElement>>(new Map());
  const [optionsAnchor, setOptionsAnchor] = useState<{
    componentId: string;
    element: Element;
  } | null>(null);
  const optionsComponent = optionsAnchor
    ? (components ?? []).find(({ id }) => id === optionsAnchor.componentId)
    : undefined;

  const stops: FocusStop[] = [
    { id: ROOT_STOP_ID, kind: "row" },
    ...(components ?? []).map((component): FocusStop => ({
      id: component.id,
      kind: "row",
    })),
  ];

  const {
    onKeyDown: onStopsKeyDown,
    onFocusTarget,
    tabIndexFor,
    attach,
  } = useFocusStops({
    stops,
    // Column 0 is the row, column 1 its options button, column 2 its
    // delete button.
    columnCount: 3,
    focusTarget: (target) => focusLands(targets.current.get(targetKey(target))),
  });

  const registerTarget =
    (target: FocusStopTarget) => (element: HTMLElement | null) => {
      if (element) {
        targets.current.set(targetKey(target), element);
      } else {
        targets.current.delete(targetKey(target));
      }
    };

  useEffect(() => {
    if (editingId !== null) {
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  }, [editingId]);

  const handleSelect = (componentId: string | null) => {
    setActiveComponentId(componentId);
    onSelect?.();
  };

  const startEditing = (componentId: string) => {
    if (isReadOnly) return;
    closedByKeyRef.current = false;
    setEditingId(componentId);
    setDraft(componentId);
  };

  /** Whether the id the draft stands for can be the component's. */
  const draftCheck =
    editingId === null
      ? null
      : validate({ kind: "component", id: editingId }, componentIdOf(draft));

  /** Renames the component to the id the draft stands for; a refused id reverts. */
  const commitRename = () => {
    if (editingId === null) return;
    if (draftCheck?.valid) {
      rename({ kind: "component", id: editingId, to: draftCheck.id });
    }
    setEditingId(null);
  };

  const deleteComponent = (componentId: string) => {
    if (activeComponentId === componentId) {
      setActiveComponentId(null);
    }
    removeComponent({ componentId });
  };

  const onRowKeyDown =
    (stopId: string, select: () => void): React.KeyboardEventHandler =>
    (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        select();
        return;
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        stopId !== ROOT_STOP_ID &&
        !isReadOnly &&
        // A keyboard delete is a mutation, so a presentation that hides the
        // delete button has to refuse the shortcut too.
        mutationActionsVisible
      ) {
        event.preventDefault();
        event.stopPropagation();
        // Focus a neighbour before the row unmounts, so arrows keep working.
        const index = stops.findIndex((stop) => stop.id === stopId);
        const neighbour = stops[index + 1] ?? stops[index - 1];
        if (neighbour) {
          focusLands(
            targets.current.get(targetKey({ stopId: neighbour.id, column: 0 })),
          );
        }
        deleteComponent(stopId);
        return;
      }
      onStopsKeyDown({ stopId, column: 0 })(event);
    };

  const rowFocusProps = (stopId: string) => {
    const rowTarget: FocusStopTarget = { stopId, column: 0 };
    return {
      ref: registerTarget(rowTarget),
      onFocus: (event: React.FocusEvent) => {
        // Focus bubbles: the rename input and the row's buttons report their
        // own positions.
        if (event.target === event.currentTarget) {
          onFocusTarget(rowTarget);
        }
      },
    };
  };

  return (
    <div ref={attach} className={listStyle} role="listbox" aria-label="Nets">
      <div
        {...rowFocusProps(ROOT_STOP_ID)}
        className={itemStyle({ active: activeComponentId === null })}
        onClick={() => handleSelect(null)}
        onKeyDown={onRowKeyDown(ROOT_STOP_ID, () => handleSelect(null))}
        role="option"
        aria-selected={activeComponentId === null}
        tabIndex={tabIndexFor({ stopId: ROOT_STOP_ID, column: 0 })}
      >
        <span className={iconStyle}>
          <Icon name="diagramProject" size="xs" />
        </span>
        Root
      </div>
      {(components ?? []).map((component) => {
        const optionsTarget: FocusStopTarget = {
          stopId: component.id,
          column: 1,
        };
        const deleteTarget: FocusStopTarget = {
          stopId: component.id,
          column: 2,
        };
        return (
          <div
            key={component.id}
            {...rowFocusProps(component.id)}
            className={itemStyle({
              active: activeComponentId === component.id,
            })}
            data-options-open={
              optionsAnchor?.componentId === component.id ? "" : undefined
            }
            onClick={() => {
              if (editingId !== component.id) {
                handleSelect(component.id);
              }
            }}
            onDoubleClick={() => {
              if (mutationActionsVisible) {
                startEditing(component.id);
              }
            }}
            onKeyDown={onRowKeyDown(component.id, () =>
              handleSelect(component.id),
            )}
            role="option"
            aria-selected={activeComponentId === component.id}
            tabIndex={tabIndexFor({ stopId: component.id, column: 0 })}
          >
            <span
              className={iconStyle}
              style={{ color: component.displayColor }}
            >
              <ComponentGlyph
                iconSvg={component.iconSvg}
                fallback={
                  isInterface(component) ? "puzzlePiece" : "diagramNested"
                }
                size="xs"
              />
            </span>
            {editingId === component.id ? (
              <input
                ref={inputRef}
                className={renameInputStyle}
                aria-label="Component ID"
                aria-invalid={draftCheck?.valid === false}
                title={
                  draftCheck?.valid === false ? draftCheck.error : undefined
                }
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onBlur={() => {
                  if (closedByKeyRef.current) {
                    closedByKeyRef.current = false;
                    return;
                  }
                  commitRename();
                }}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === "Enter") {
                    closedByKeyRef.current = true;
                    commitRename();
                  }
                  if (e.key === "Escape") {
                    closedByKeyRef.current = true;
                    setEditingId(null);
                  }
                }}
                onClick={(e) => e.stopPropagation()}
              />
            ) : (
              <span className={nameStyle}>{component.id}</span>
            )}
            {mutationActionsVisible && editingId !== component.id && (
              <>
                <RowActionCell
                  registerButton={registerTarget(optionsTarget)}
                  onArrowKeyDown={onStopsKeyDown(optionsTarget)}
                  onButtonFocus={() => onFocusTarget(optionsTarget)}
                >
                  <Button
                    aria-label="Component options"
                    size="xs"
                    variant="ghost"
                    iconName="gear"
                    tooltip="Interface, icon and colour"
                    onClick={(event) =>
                      setOptionsAnchor({
                        componentId: component.id,
                        element: event.currentTarget,
                      })
                    }
                  />
                </RowActionCell>
                <RowActionCell
                  registerButton={registerTarget(deleteTarget)}
                  onArrowKeyDown={onStopsKeyDown(deleteTarget)}
                  onButtonFocus={() => onFocusTarget(deleteTarget)}
                >
                  <Button
                    aria-label="Delete component"
                    size="xs"
                    variant="ghost"
                    tone="error"
                    iconName="trash"
                    disabled={isReadOnly}
                    tooltip={
                      isReadOnly
                        ? UI_MESSAGES.READ_ONLY_MODE
                        : "Delete component"
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteComponent(component.id);
                    }}
                  />
                </RowActionCell>
              </>
            )}
          </div>
        );
      })}
      {optionsAnchor && optionsComponent && (
        <ComponentOptionsPopover
          // One popover per component: opening another row's starts afresh.
          key={optionsComponent.id}
          component={optionsComponent}
          anchor={optionsAnchor.element}
          onClose={() => setOptionsAnchor(null)}
        />
      )}
    </div>
  );
};
