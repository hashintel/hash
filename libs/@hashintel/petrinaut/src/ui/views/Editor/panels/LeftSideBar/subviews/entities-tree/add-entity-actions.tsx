import { use } from "react";

import { Button } from "@hashintel/ds-components";
import {
  DEFAULT_DIFFERENTIAL_EQUATION_CODE,
  generatePetrinautId,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { useEditorActions } from "../../../../../../../react/state/editor-context";
import { UI_MESSAGES } from "../../../../shared/ui-messages";

// Pool of 10 well-differentiated colors for types
const TYPE_COLOR_POOL = [
  "#3b82f6", // Blue
  "#ef4444", // Red
  "#10b981", // Green
  "#f59e0b", // Amber
  "#8b5cf6", // Violet
  "#ec4899", // Pink
  "#14b8a6", // Teal
  "#f97316", // Orange
  "#6366f1", // Indigo
  "#84cc16", // Lime
];

/**
 * Get the next available color from the pool that's not currently in use.
 * If all colors are in use, cycle back to the beginning.
 */
const getNextAvailableColor = (existingColors: string[]): string => {
  const unusedColor = TYPE_COLOR_POOL.find(
    (color) => !existingColors.includes(color),
  );
  return unusedColor ?? TYPE_COLOR_POOL[0]!;
};

/** The Add button of a group's header. A read-only document disables it and says why. */
const AddEntityButton: React.FC<{ label: string; onClick: () => void }> = ({
  label,
  onClick,
}) => {
  const isReadOnly = useIsReadOnly();

  return (
    <Button
      aria-label={label}
      size="xs"
      variant="ghost"
      disabled={isReadOnly}
      tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : label}
      iconName="plus"
      onClick={onClick}
    />
  );
};

/** Adds a token type from the tree's Token Types group header. */
export const AddTypeAction: React.FC = () => {
  const {
    activeNet: { types },
  } = use(ActiveNetContext);
  const { addType } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add token type"
      onClick={() => {
        const id = generatePetrinautId();
        addType({
          id,
          name: names.next({ kind: "type" }),
          iconSlug: "circle",
          displayColor: getNextAvailableColor(
            types.map((type) => type.displayColor),
          ),
          elements: [
            {
              id: generatePetrinautId(),
              name: "dimension_1",
              type: "real",
            },
          ],
        });
        selectItem({ type: "type", id });
      }}
    />
  );
};

/** Adds an enum type from the tree's Enum Types group header. */
export const AddEnumTypeAction: React.FC = () => {
  const {
    activeNet: { types },
  } = use(ActiveNetContext);
  const { addType } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add enum type"
      onClick={() => {
        const id = generatePetrinautId();
        addType({
          id,
          name: names.next({ kind: "type" }),
          iconSlug: "circle",
          displayColor: getNextAvailableColor(
            types.map((type) => type.displayColor),
          ),
          elements: [],
          values: [{ id: generatePetrinautId(), name: "value_1" }],
        });
        selectItem({ type: "type", id });
      }}
    />
  );
};

/** Adds a differential equation from the tree's Differential Equations group header. */
export const AddDifferentialEquationAction: React.FC = () => {
  const {
    activeNet: { types },
  } = use(ActiveNetContext);
  const { addDifferentialEquation } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add differential equation"
      onClick={() => {
        const id = generatePetrinautId();
        addDifferentialEquation({
          id,
          name: names.next({ kind: "differentialEquation" }),
          colorId: types.length > 0 ? types[0]!.id : null,
          code: DEFAULT_DIFFERENTIAL_EQUATION_CODE,
          arity: 1,
        });
        selectItem({ type: "differentialEquation", id });
      }}
    />
  );
};

/** Adds a global parameter from the tree's Parameters group header. */
export const AddParameterAction: React.FC = () => {
  const { addParameter } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add parameter"
      onClick={() => {
        const id = generatePetrinautId();
        addParameter({
          id,
          name: names.next({ kind: "parameter" }),
          type: "real",
          defaultValue: "0",
        });
        selectItem({ type: "parameter", id });
      }}
    />
  );
};

/** Adds a metric to the document from the tree's Metrics group header. */
export const AddMetricAction: React.FC = () => {
  const { addMetric } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add metric"
      onClick={() => {
        const id = generatePetrinautId();
        // A metric starts as an expression with nothing in it yet.
        addMetric({
          id,
          name: names.next({ kind: "metric" }),
          expression: "",
        });
        selectItem({ type: "metric", id });
      }}
    />
  );
};

/** Adds a constraint to the document from the tree's Constraints group header. */
export const AddConstraintAction: React.FC = () => {
  const { addConstraint } = usePetrinautMutations();
  const names = useEntityNames();
  const { selectItem } = useEditorActions();

  return (
    <AddEntityButton
      label="Add constraint"
      onClick={() => {
        const id = generatePetrinautId();
        addConstraint({
          id,
          name: names.next({ kind: "constraint" }),
          expression: "",
        });
        selectItem({ type: "constraint", id });
      }}
    />
  );
};
