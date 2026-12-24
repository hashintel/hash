import { useMemo, useState, useSyncExternalStore } from "react";

import { Button, Form, TextInput } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { generateFlowTriggersPath } from "@local/hash-isomorphic-utils/flows/frontend-paths";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";
import { getOutputsAvailableToFlow } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";

import { findStep } from "./shared/find-step";
import { useItemNames } from "./shared/item-name";
import {
  getPickedProperty,
  getStepOutputLabel,
  usePropertyTitle,
} from "./shared/picked-property";
import { PanelSection, PanelTitle, SidePanel } from "./shared/side-panel";
import {
  getActionDefinition,
  getStepDisplay,
  getStepOutputNames,
  startDisplay,
} from "./shared/step-display";
import { StepIconTile } from "./shared/step-icon-tile";
import { getStepPaths } from "./shared/step-paths";
import { useRunBlocker } from "./shared/use-run-blocker";
import { indexValueUses } from "./shared/value-uses";
import { AggregationField } from "./step-panel/aggregation-field";
import { CategoriesField } from "./step-panel/categories-field";
import { ClassifySubjectField } from "./step-panel/classify-subject-field";
import { ConditionField } from "./step-panel/condition-field";
import { EntityPropertyField } from "./step-panel/entity-property-field";
import { EntityTypeField } from "./step-panel/entity-type-field";
import {
  getFieldProblems,
  getForEachFieldProblems,
} from "./step-panel/field-problems";
import { FlowInputCard } from "./step-panel/flow-input-card";
import { CollectField, ListField } from "./step-panel/for-each-fields";
import { InputField } from "./step-panel/input-field";
import { getNewFlowInput } from "./step-panel/input-sources";
import { NamesField } from "./step-panel/names-field";
import { OutputField } from "./step-panel/output-field";
import { PanelField } from "./step-panel/panel-field";
import { PathsField } from "./step-panel/paths-field";
import { PeopleField } from "./step-panel/people-field";
import { PersonAttributesField } from "./step-panel/person-attributes-field";
import { PersonFilterField } from "./step-panel/person-filter-field";
import { PropertyRowsField } from "./step-panel/property-rows-field";
import { QueryField } from "./step-panel/query-field";
import { addButton } from "./step-panel/shared/add-button";
import { panelFields } from "./step-panel/shared/panel-fields";
import { SortKeyField } from "./step-panel/sort-key-field";
import { TextTransformField } from "./step-panel/text-transform-field";
import { TriggersPanelBody } from "./step-panel/triggers-panel";
import { useLeftFields } from "./step-panel/use-left-fields";
import { VendorField } from "./step-panel/vendor-field";

import type { FlowSchedules } from "./shared/flow-triggers";
import type { StepTone } from "./shared/step-display";
import type { FlowValue, ValueUse } from "./shared/value-uses";
import type { EntityId } from "@blockprotocol/type-system";
import type { IconName } from "@hashintel/ds-components";
import type { ConnectionTarget } from "@local/hash-isomorphic-utils/flows/can-connect";
import type {
  FlowEditor,
  FlowEditorState,
} from "@local/hash-isomorphic-utils/flows/flow-editor";
import type {
  FlowDefinition,
  InputDefinition,
  PayloadKind,
  StepDefinition,
} from "@local/hash-isomorphic-utils/flows/types";
import type { ReactNode } from "react";

type UsesOf = (value: FlowValue) => ValueUse[];

const takesKind = (input: InputDefinition, kind: PayloadKind) =>
  "oneOfPayloadKinds" in input && input.oneOfPayloadKinds.includes(kind);

/* Not an input of any kind, such as Find's items. */
const takesOnly = (input: InputDefinition, kind: PayloadKind) =>
  "oneOfPayloadKinds" in input &&
  input.oneOfPayloadKinds.length === 1 &&
  input.oneOfPayloadKinds[0] === kind;

/**
 * The field for an input: a builder for a query, a condition, a sort, an aggregation, an entity's properties or
 * changes to them, a person filter, person attributes or a text transform, a list of categories or other names,
 * a picker for entity types or for one entity property, otherwise a menu of values.
 */
const getFieldFor = (input: InputDefinition) =>
  takesKind(input, "EntityQuery")
    ? QueryField
    : takesKind(input, "FilterCondition")
      ? ConditionField
      : takesKind(input, "SortKey")
        ? SortKeyField
        : takesKind(input, "Aggregation")
          ? AggregationField
          : takesOnly(input, "PropertyObjectWithMetadata") ||
              takesOnly(input, "PropertyPatch")
            ? PropertyRowsField
            : takesOnly(input, "VersionedUrl") && input.array
              ? EntityTypeField
              : takesOnly(input, "EntityProperty")
                ? EntityPropertyField
                : takesOnly(input, "Category") && input.array
                  ? CategoriesField
                  : takesKind(input, "TextTransform")
                    ? TextTransformField
                    : takesKind(input, "PersonFilter")
                      ? PersonFilterField
                      : takesKind(input, "PersonAttributes")
                        ? PersonAttributesField
                        : takesOnly(input, "Text") &&
                            input.array &&
                            input.constantOnly
                          ? NamesField
                          : InputField;

/** What the panel shows: the flow's triggers, the start step, or one step at any depth. */
export type StepPanelSubject =
  | { triggers: true }
  | { start: true }
  | { stepId: string };

const header = css({ display: "flex", alignItems: "center", gap: "3" });
const headerText = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "0",
});
const headerSubtitle = css({
  display: "flex",
  alignItems: "center",
  textStyle: "sm",
  color: "fg.muted",
});
const headerGroup = css({ flexShrink: "0", whiteSpace: "pre" });
const headerDescription = css({ flex: "1", minWidth: "0" });
/* A for-each's derived name is what the step is called, so it reads as a description would, not as a hint. */
const derivedDescription = css({
  "& input::placeholder": { color: "[inherit]" },
});
const empty = css({ textStyle: "sm", color: "fg.subtle" });
const inputList = css({ display: "flex", flexDirection: "column", gap: "2" });
/* Pulled out by the button's padding and the space around its icon, so the plus starts at the panel's edge, as its headings do. */
const edgeButton = css({ marginLeft: "-2.5" });
const addInputButton = css({ marginTop: "1" });
const triggerLinks = css({ display: "flex", gap: "2" });

/** The step's tile in its hue, then its type, then "Group · description" with the description given as `children`. */
const PanelHeader = ({
  icon,
  tone,
  title,
  group,
  children,
}: {
  icon: IconName;
  tone: StepTone;
  title: string;
  /** Left out for what belongs to no group, such as Start. */
  group?: string;
  children: ReactNode;
}) => (
  <div className={header}>
    <StepIconTile icon={icon} tone={tone} size="header" />
    <div className={headerText}>
      <PanelTitle>{title}</PanelTitle>
      <div className={headerSubtitle}>
        {group !== undefined && (
          <span className={headerGroup}>{`${group} · `}</span>
        )}
        <div className={headerDescription}>{children}</div>
      </div>
    </div>
  </div>
);

/** What "Add input" adds: a required text input, which any step input that takes text can use. */
const newInputTarget: ConnectionTarget = {
  oneOfPayloadKinds: ["Text"],
  array: false,
  required: true,
};

const TriggersPanel = ({
  editorState,
  flowDefinitionEntityId,
  schedules,
}: {
  editorState: FlowEditorState;
  flowDefinitionEntityId: EntityId;
  schedules: FlowSchedules;
}) => {
  /* A trigger can't be added to a flow that can't run, as it can't be scheduled. */
  const addBlocker = useRunBlocker(editorState);
  /* The panel is inert under the sheet "Show all" opens, so Tab and Esc stay in the sheet. */
  const [sheetOpen, setSheetOpen] = useState(false);

  return (
    <SidePanel label="Triggers" inert={sheetOpen}>
      <PanelHeader icon="lightning" tone="neutral" title="Triggers">
        What can start this flow
      </PanelHeader>
      <TriggersPanelBody
        schedules={schedules}
        sheetOpen={sheetOpen}
        onSheetOpenChange={setSheetOpen}
      />
      <div className={triggerLinks}>
        <Button
          variant="ghost"
          tone="neutral"
          size="sm"
          href={generateFlowTriggersPath({ flowDefinitionEntityId, add: true })}
          iconName="plus"
          className={cx(addButton, edgeButton)}
          disabled={addBlocker !== null}
          tooltip={addBlocker ?? undefined}
        >
          Add trigger
        </Button>
        <Button
          variant="subtle"
          tone="neutral"
          size="sm"
          href={generateFlowTriggersPath({ flowDefinitionEntityId })}
          iconName="arrowRight"
          iconPosition="right"
        >
          Edit flow triggers
        </Button>
      </div>
    </SidePanel>
  );
};

const StartPanel = ({
  editor,
  flowDefinition,
  usesOf,
  onSelectStep,
}: {
  editor: FlowEditor;
  flowDefinition: FlowDefinition<string>;
  usesOf: UsesOf;
  onSelectStep: (stepId: string) => void;
}) => {
  /* The input "Add input" added last, whose label is ready to type in. */
  const [addedName, setAddedName] = useState<string | null>(null);

  /* Names should be unique, but a loaded flow may repeat one (reported as `duplicateInputName`), so a repeat is
   * keyed by how many times its name came before. */
  const timesSeen = new Map<string, number>();
  const inputs = flowDefinition.inputs.map((input) => {
    const repeat = timesSeen.get(input.name) ?? 0;
    timesSeen.set(input.name, repeat + 1);

    return {
      input,
      key: repeat === 0 ? input.name : `${input.name}-${repeat}`,
    };
  });

  const addInput = () => {
    const input = getNewFlowInput({
      flowDefinition,
      inputName: "newInput",
      target: newInputTarget,
    });

    if (input) {
      editor.addFlowInput(input);
      setAddedName(input.name);
    }
  };

  return (
    <SidePanel label="Flow inputs">
      <PanelHeader
        icon={startDisplay.icon}
        tone={startDisplay.tone}
        title={startDisplay.description}
      >
        {startDisplay.title}
      </PanelHeader>
      <PanelSection title="Inputs">
        <div className={inputList}>
          {inputs.length === 0 && <span className={empty}>No inputs yet</span>}
          {inputs.map(({ input, key }) => (
            <FlowInputCard
              key={key}
              editor={editor}
              input={input}
              valueUses={usesOf({ kind: "flow-input", inputName: input.name })}
              autoFocus={input.name === addedName}
              onSelectStep={onSelectStep}
            />
          ))}
          <Button
            variant="ghost"
            tone="neutral"
            size="sm"
            iconName="plus"
            className={cx(addButton, edgeButton, addInputButton)}
            onClick={addInput}
          >
            Add input
          </Button>
        </div>
      </PanelSection>
    </SidePanel>
  );
};

const SelectedStepPanel = ({
  editor,
  flowDefinition,
  problemsByStepId,
  usesOf,
  step,
  isNew,
  onSelectStart,
  onSelectStep,
}: {
  editor: FlowEditor;
  flowDefinition: FlowDefinition<string>;
  problemsByStepId: FlowEditorState["problemsByStepId"];
  usesOf: UsesOf;
  step: StepDefinition<string>;
  isNew: boolean;
  onSelectStart: () => void;
  onSelectStep: (stepId: string) => void;
}) => {
  const { title, icon, tone, group } = getStepDisplay(step);
  const getItemName = useItemNames(flowDefinition);
  const paths = getStepPaths(step);
  const actionDefinition =
    step.kind === "action"
      ? getActionDefinition(step.actionDefinitionId)
      : undefined;
  const shapes = createStepShapeResolver(flowDefinition);

  const isFlowOutput = (outputName: string) =>
    flowDefinition.outputs.some(
      (output) =>
        output.stepId === step.stepId && output.outputName === outputName,
    );

  /* Which outputs can be flow outputs is checked once per edit, as the editor checks the definition, not per render. */
  const { outputNames, availableToFlow } = useMemo(() => {
    const names = getStepOutputNames(step);

    return {
      outputNames: names,
      availableToFlow: getOutputsAvailableToFlow(
        flowDefinition,
        step.stepId,
        names,
      ),
    };
  }, [flowDefinition, step]);

  /* A path's own output, such as If's Yes, shows under Paths instead, unless it's a flow output, so that it can be
     unmarked. */
  const listedOutputNames = outputNames.filter(
    (outputName) =>
      isFlowOutput(outputName) ||
      !paths.some((path) => path.outputName === outputName),
  );

  /* Picking a property sets the step's type arguments, as Read entity's does, and names its output. */
  const propertyInput = actionDefinition?.inputs.find((input) =>
    takesOnly(input, "EntityProperty"),
  );
  const pickedProperty =
    step.kind === "action" && propertyInput
      ? getPickedProperty(step.inputs[propertyInput.name])
      : null;
  const propertyTitle = usePropertyTitle(pickedProperty);
  const propertyTitles = useMemo(
    () =>
      pickedProperty && propertyTitle
        ? new Map([[pickedProperty, propertyTitle]])
        : undefined,
    [pickedProperty, propertyTitle],
  );

  const problems = problemsByStepId.get(step.stepId) ?? [];
  const { byInputName, stepProblems: otherProblems } = getFieldProblems(
    problems,
    actionDefinition?.inputs.map(({ name }) => name) ?? [],
    propertyInput?.name,
  );
  const { listProblems, collectProblems, stepProblems } =
    getForEachFieldProblems(otherProblems);

  /* A new step's fields all start empty, so a field's problems show once it's left, and the rest once the step is. */
  const { hasLeft, onFieldFocus, onPanelFocus, onPanelClick } = useLeftFields();
  const showsProblems = (name: string) => !isNew || hasLeft(name);
  const getShownProblems = (name: string) =>
    showsProblems(name) ? (byInputName.get(name) ?? []) : [];

  /* A step that branches on its condition, as If does, sets it on the path it's for, not with its inputs. */
  const pathConditionInput = paths.some(({ showsCondition }) => showsCondition)
    ? actionDefinition?.inputs.find((input) =>
        takesKind(input, "FilterCondition"),
      )
    : undefined;

  const peopleInput =
    actionDefinition?.actionDefinitionId === "askAPerson"
      ? actionDefinition.inputs.find(({ name }) => name === "assignees")
      : undefined;

  const renderField = (input: InputDefinition) => {
    if (!actionDefinition) {
      return null;
    }

    /* Classify's subject field owns its mode-specific inputs. */
    const classify = actionDefinition.actionDefinitionId === "classify";

    if (
      classify &&
      (input.name === "entities" || input.name === "entityProperties")
    ) {
      return null;
    }

    const source = step.kind === "action" ? step.inputs[input.name] : undefined;
    if (input === peopleInput && (!source || source.kind === "constant")) {
      return (
        <PanelField key={input.name} onFocus={() => onFieldFocus(input.name)}>
          <PeopleField
            editor={editor}
            stepId={step.stepId}
            source={source}
            problems={getShownProblems(input.name)}
          />
        </PanelField>
      );
    }

    const Field =
      classify && input.name === "text"
        ? ClassifySubjectField
        : getFieldFor(input);

    return (
      <PanelField key={input.name} onFocus={() => onFieldFocus(input.name)}>
        <Field
          editor={editor}
          flowDefinition={flowDefinition}
          stepId={step.stepId}
          input={input}
          actionDefinition={actionDefinition}
          source={source}
          description={
            /* An input the step gives a value of its own, such as Find people's limit, says what it is. */
            input.default?.kind === "Number"
              ? `${input.default.value} if left empty`
              : /* A name alone doesn't say what Update person sets the field to. */
                actionDefinition.actionDefinitionId === "updatePerson" &&
                  input.name === "stamp"
                ? "Set to the time of the update, e.g. enriched_at or processed_at"
                : undefined
          }
          problems={
            /* The subject field separates these by the active input. */
            classify && input.name === "text" && showsProblems("text")
              ? [
                  ...(byInputName.get("text") ?? []),
                  ...(byInputName.get("entities") ?? []),
                  ...(byInputName.get("entityProperties") ?? []),
                ]
              : getShownProblems(input.name)
          }
          onSelectStart={onSelectStart}
        />
      </PanelField>
    );
  };

  return (
    <SidePanel label={title} onFocus={onPanelFocus} onClick={onPanelClick}>
      <PanelHeader icon={icon} tone={tone} title={title} group={group}>
        <TextInput
          variant="subtle"
          size="sm"
          value={step.description}
          placeholder={
            /* With no description, a for-each is named after its list, as on the canvas. */
            step.kind === "for-each"
              ? `For each ${getItemName(step.stepId)}`
              : "Add a description…"
          }
          className={step.kind === "for-each" ? derivedDescription : undefined}
          aria-label="Description"
          onChange={(description) =>
            editor.setStepDescription(step.stepId, description)
          }
        />
      </PanelHeader>
      {/* Problems with the step as a whole, shown even when it has no inputs, e.g. an action that doesn't exist. */}
      {stepProblems.length > 0 && (
        <Form.Field.Errors
          errors={stepProblems.map(({ message }) => message)}
        />
      )}
      {step.kind === "action" && actionDefinition && (
        <PanelSection title="Inputs">
          <Form.Section className={panelFields}>
            {peopleInput && renderField(peopleInput)}
            {actionDefinition.inputs
              .filter(
                (input) =>
                  input !== pathConditionInput && input !== peopleInput,
              )
              .map(renderField)}
            {actionDefinition.actionDefinitionId === "classify" && (
              <VendorField />
            )}
          </Form.Section>
        </PanelSection>
      )}
      {step.kind === "for-each" && (
        <PanelSection title="Inputs">
          <Form.Section className={panelFields}>
            <PanelField onFocus={() => onFieldFocus("over")}>
              <ListField
                editor={editor}
                flowDefinition={flowDefinition}
                step={step}
                problems={showsProblems("over") ? listProblems : []}
              />
            </PanelField>
          </Form.Section>
        </PanelSection>
      )}
      {(listedOutputNames.length > 0 || step.kind === "for-each") && (
        <PanelSection title="Outputs">
          {step.kind === "for-each" && (
            <Form.Section className={panelFields}>
              <PanelField onFocus={() => onFieldFocus("collect")}>
                <CollectField
                  editor={editor}
                  step={step}
                  problems={showsProblems("collect") ? collectProblems : []}
                />
              </PanelField>
            </Form.Section>
          )}
          <Form.Section>
            {listedOutputNames.map((outputName) => {
              const marked = isFlowOutput(outputName);

              /* An output whose kind the step gives, such as Read entity's, is named after the property it reads,
                 which doesn't say its kind, so that's shown too. */
              const output = actionDefinition?.outputs.find(
                ({ name }) => name === outputName,
              );
              const kindGiven =
                output !== undefined && "typeParameter" in output;

              return (
                <OutputField
                  key={outputName}
                  name={getStepOutputLabel(step, outputName, propertyTitles)}
                  showsKind={kindGiven}
                  shape={shapes.getStepOutputShape(step.stepId, outputName)}
                  valueUses={usesOf({
                    kind: "step-output",
                    stepId: step.stepId,
                    outputName,
                  })}
                  /* One that's marked but isn't available, e.g. inside a for-each step, can still be unmarked. */
                  flowOutput={
                    marked || availableToFlow.includes(outputName)
                      ? {
                          marked,
                          onToggle: () =>
                            marked
                              ? editor.unmarkFlowOutput(step.stepId, outputName)
                              : editor.markFlowOutput(step.stepId, outputName),
                        }
                      : undefined
                  }
                  onSelectStep={onSelectStep}
                />
              );
            })}
          </Form.Section>
        </PanelSection>
      )}
      {paths.length > 0 && (
        <PanelSection title="Paths" divided>
          <PathsField
            editor={editor}
            flowDefinition={flowDefinition}
            step={step}
            paths={paths}
            condition={pathConditionInput && renderField(pathConditionInput)}
          />
        </PanelSection>
      )}
    </SidePanel>
  );
};

/** The panel beside the canvas for the selected step: its description, the values it takes and those it gives. */
export const StepPanel = ({
  editor,
  flowDefinitionEntityId,
  subject,
  isNewStep,
  schedules,
  onSelectStart,
  onSelectStep,
}: {
  editor: FlowEditor;
  flowDefinitionEntityId: EntityId;
  subject: StepPanelSubject;
  /** Whether the subject is a step just added, whose empty fields aren't mistakes yet (see `useIsNewStep`). */
  isNewStep: boolean;
  schedules: FlowSchedules;
  onSelectStart: () => void;
  /** Selects a step that uses a value, picked from "Used in". */
  onSelectStep: (stepId: string) => void;
}) => {
  const editorState = useSyncExternalStore(editor.subscribe, editor.getState);
  const { flowDefinition, problemsByStepId } = editorState;
  const usesOf = useMemo(
    () => indexValueUses(flowDefinition.steps),
    [flowDefinition.steps],
  );

  if ("triggers" in subject) {
    return (
      <TriggersPanel
        editorState={editorState}
        flowDefinitionEntityId={flowDefinitionEntityId}
        schedules={schedules}
      />
    );
  }

  if ("start" in subject) {
    return (
      <StartPanel
        editor={editor}
        flowDefinition={flowDefinition}
        usesOf={usesOf}
        onSelectStep={onSelectStep}
      />
    );
  }

  const found = findStep(flowDefinition.steps, subject.stepId);

  return found ? (
    <SelectedStepPanel
      /* Each step's fields start afresh, e.g. not mid-way through typing a value. */
      key={subject.stepId}
      editor={editor}
      flowDefinition={flowDefinition}
      problemsByStepId={problemsByStepId}
      usesOf={usesOf}
      step={found.step}
      isNew={isNewStep}
      onSelectStart={onSelectStart}
      onSelectStep={onSelectStep}
    />
  ) : null;
};
