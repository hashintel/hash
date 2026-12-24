import { useRef, useState } from "react";

import {
  Button,
  Chip,
  Form,
  Icon,
  Menu,
  NumberInput,
  RadioGroup,
  SelectableListSearch,
  TextArea,
  TextInput,
  Tooltip,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getInputSize } from "@local/hash-isomorphic-utils/flows/input-size";
import { createStepShapeResolver } from "@local/hash-isomorphic-utils/flows/step-shapes";

import { getForEachScope, useItemNames } from "../shared/item-name";
import { getNameLabel } from "../shared/name-label";
import { useFlowPropertyTitles } from "../shared/picked-property";
import {
  getKindIcon,
  getKindLabel,
  withArticle,
} from "../shared/value-display";
import {
  brokenSourceCodes,
  getInputTarget,
  getFallbackOptions,
  getMissableValue,
  getNewFlowInput,
  getSkipNote,
  getSourceKey,
  getSourceLabel,
  getSourceOptions,
  getTypedConstant,
  getTypedKind,
  goneSourceCodes,
  setFallback,
} from "./input-sources";

import type { SourceOption } from "./input-sources";
import type { IconName, MenuItem, ItemOrGroup } from "@hashintel/ds-components";
import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type {
  ActionDefinition,
  FlowActionDefinitionId,
  FlowDefinition,
  InputDefinition,
  PayloadKind,
  StepInputSource,
} from "@local/hash-isomorphic-utils/flows/types";
import type { FlowDefinitionDiagnosticWithStepId } from "@local/hash-isomorphic-utils/flows/validate-flow-definition";
import type { FocusEvent, ReactElement } from "react";

/** Values shown before Show more. */
const shownOptionCount = 4;

/** Rows of a medium text beside its label, and of a long or expanded one. */
const besideLabelRows = 2;
const ownLineRows = 6;

/* The Button only fills the row; what's inside it is laid out by these. */
const trigger = css({ width: "full" });
const triggerContent = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "full",
});
const triggerValue = css({
  flex: "1",
  minWidth: "0",
  truncate: true,
  textAlign: "left",
});
const placeholder = css({ color: "fg.muted" });
/* A value's step and name share its row's line: the Menu's `description` would put the name on a second one. */
const optionText = css({ display: "flex", minWidth: "0" });
const optionStep = css({ minWidth: "0", truncate: true });
const optionValue = css({
  flexShrink: "0",
  color: "fg.subtle",
  whiteSpace: "nowrap",
});
const optionSeparator = css({ px: "1.5" });
/* The @ menu opens under a text's first line, where its caret is while it's empty. */
const typedText = css({ position: "relative", width: "full" });
const typedTextMenuTrigger = css({
  position: "absolute",
  top: "0",
  left: "0",
  width: "[1px]",
  height: "8",
  opacity: "[0]",
  pointerEvents: "none",
});
const missingChoice = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

const matchesQuery = ({ label, from }: SourceOption, query: string) => {
  const text = `${label} ${from}`.toLowerCase();

  return query
    .toLowerCase()
    .split(/\s+/)
    .every((term) => text.includes(term));
};

/**
 * Picks where an input's value comes from: a flow input, an earlier step's output, or a value typed in. Shows the
 * picked value, or a red chip saying why it's broken.
 */
export const SourceMenu = ({
  label,
  placeholder: placeholderText = "Choose a value",
  options,
  pickedKey,
  pickedLabel,
  brokenReason,
  invalid,
  required = false,
  autoFocus = false,
  newFlowInputLabel,
  typeLabel,
  typeChoices,
  onPick,
  onAddFlowInput,
  onType,
  onClear,
  onOpenChange,
  trigger: ownTrigger,
}: {
  label: string;
  /** Shown while nothing is picked. */
  placeholder?: string;
  /** The current item inside a for-each step, flow inputs, then the outputs of earlier steps, nearest first. */
  options: SourceOption[];
  pickedKey: string | undefined;
  pickedLabel: string | undefined;
  brokenReason: string | undefined;
  invalid: boolean;
  required?: boolean;
  /** Of the button showing the picked value. */
  autoFocus?: boolean;
  /** Offered only when no value fits. */
  newFlowInputLabel: string | null;
  typeLabel: string | null;
  /** Several kinds of value that can be typed, each offered on its own, in place of `typeLabel` and `onType`. */
  typeChoices?: {
    id: string;
    label: string;
    icon: IconName;
    onType: () => void;
  }[];
  onPick: (option: SourceOption) => void;
  onAddFlowInput: () => void;
  onType: () => void;
  onClear: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Opens the menu in place of the button showing the picked value. */
  trigger?: ReactElement;
}) => {
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);

  const matching = options.filter((option) => matchesQuery(option, query));
  const shown =
    showAll || query !== "" ? matching : matching.slice(0, shownOptionCount);

  const earlierStepItems: MenuItem[] = [
    /* Step first, as a large flow can have many values of one name, such as "email". */
    ...shown.map((option): MenuItem => ({
      id: getSourceKey(option.source),
      text: (
        <span className={optionText}>
          <span className={optionStep}>{option.from}</span>
          <span className={optionValue}>
            <span className={optionSeparator}>›</span>
            {option.label}
          </span>
        </span>
      ),
      icon: getKindIcon(option.shape),
      selected: getSourceKey(option.source) === pickedKey,
      onClick: () => onPick(option),
    })),
    ...(shown.length < matching.length
      ? [
          {
            id: "show-more",
            text: "Show more",
            icon: "chevronDown",
            keepOpenOnSelect: true,
            onClick: () => setShowAll(true),
          } satisfies MenuItem,
        ]
      : []),
    ...(matching.length === 0 &&
    (options.length > 0 ||
      (newFlowInputLabel === null && typeLabel === null && !typeChoices))
      ? [
          {
            id: "no-matches",
            text:
              options.length > 0 ? "No matching values" : "No values to pick",
            disabled: true,
            onClick: () => {},
          } satisfies MenuItem,
        ]
      : []),
    ...(options.length === 0 && newFlowInputLabel !== null
      ? [
          {
            id: "add-flow-input",
            text: newFlowInputLabel,
            icon: "plus",
            onClick: onAddFlowInput,
          } satisfies MenuItem,
        ]
      : []),
  ];

  const items: ItemOrGroup<MenuItem>[] = [
    ...(earlierStepItems.length > 0
      ? [
          {
            id: "earlier-steps",
            label: "Earlier steps",
            items: earlierStepItems,
          },
        ]
      : []),
    ...(
      typeChoices ??
      (typeLabel !== null
        ? [{ id: "type-a-value", label: typeLabel, icon: "text", onType }]
        : [])
    ).map((choice): MenuItem => ({
      id: choice.id,
      text: choice.label,
      icon: choice.icon,
      onClick: choice.onType,
    })),
    ...(pickedKey !== undefined
      ? [
          {
            id: "clear-value",
            text: "Clear value",
            icon: "close",
            onClick: onClear,
          } satisfies MenuItem,
        ]
      : []),
  ];

  const value =
    brokenReason !== undefined && pickedLabel !== undefined ? (
      <Tooltip position="top" content={brokenReason}>
        <Chip size="sm" color="red">
          {pickedLabel}
        </Chip>
      </Tooltip>
    ) : (
      <span className={pickedLabel === undefined ? placeholder : undefined}>
        {pickedLabel ?? placeholderText}
      </span>
    );

  return (
    <Menu
      items={items}
      header={
        <SelectableListSearch
          value={query}
          onChange={setQuery}
          placeholder="Search values"
          aria-label="Search values"
        />
      }
      onOpen={(open) => {
        onOpenChange?.(open);
        if (!open) {
          setQuery("");
          setShowAll(false);
        }
      }}
      trigger={
        ownTrigger ?? (
          <Button
            size="sm"
            variant="subtle"
            tone={invalid ? "error" : "neutral"}
            aria-label={`${label}: ${pickedLabel ?? (required ? "no value, required" : "no value")}`}
            autoFocus={autoFocus}
            className={trigger}
          >
            <span className={triggerContent}>
              <span className={triggerValue}>{value}</span>
              <Icon name="chevronDown" size="sm" />
            </span>
          </Button>
        )
      }
    />
  );
};

/**
 * A step input's field: a menu to pick its value, or a text field once a value is typed, sized by the input (see
 * `getInputSize`). An input that's `typedFirst` starts as the text field, where typing @ opens the menu. Its problems
 * show beneath it; a value whose source is gone shows as a red chip.
 */
export const InputField = ({
  editor,
  flowDefinition,
  stepId,
  input,
  actionDefinition,
  source,
  problems,
  description,
  onSelectStart,
}: {
  editor: FlowEditor;
  flowDefinition: FlowDefinition<string>;
  stepId: string;
  input: InputDefinition;
  actionDefinition: ActionDefinition<FlowActionDefinitionId>;
  source: StepInputSource | undefined;
  problems: FlowDefinitionDiagnosticWithStepId[];
  description?: string;
  onSelectStart: () => void;
}) => {
  /* Set from picking Type a value until the field is left with nothing typed. */
  const [typing, setTyping] = useState(false);
  /* Whether a medium text has been given a line of its own. */
  const [expanded, setExpanded] = useState(false);
  /* Set from picking Use another value until a fallback is picked, or Skip this step is. */
  const [choosingFallback, setChoosingFallback] = useState(false);
  /* Whether the picked value was picked from the text field, whose focus its button then takes over. */
  const [pickedFromText, setPickedFromText] = useState(false);
  /* Focus is in the menu while it's open, which doesn't leave the text field. */
  const textMenuOpen = useRef(false);
  const textInput = useRef<HTMLInputElement>(null);
  const textArea = useRef<HTMLTextAreaElement>(null);
  const valueMenuTrigger = useRef<HTMLButtonElement>(null);
  const expandButton = useRef<HTMLButtonElement>(null);
  const getItemName = useItemNames(flowDefinition);
  const propertyTitles = useFlowPropertyTitles(flowDefinition);

  const label = getNameLabel(input.name);
  /* One with a default can be left empty. */
  const required = input.required && !input.default;
  const target = getInputTarget({
    flowDefinition,
    stepId,
    input,
    actionDefinition,
  });
  const typedKind = getTypedKind(target);
  const typedConstant = getTypedConstant(source);

  /* A fallback that's broken shows in its own menu (see below). */
  const brokenProblem = problems.find(
    ({ code, path }) =>
      brokenSourceCodes.has(code) && path.at(-1) !== "fallback",
  );
  const errors = problems
    .filter((problem) => problem !== brokenProblem)
    .map(({ code, message }) =>
      code === "missingInput" ? "Required" : message,
    );

  const setSource = (next: StepInputSource | null) => {
    setChoosingFallback(false);
    editor.setInputSource(stepId, input.name, next);
  };

  const context = { flowDefinition, stepId, getItemName, propertyTitles };
  /* What the input can take its value from, and what picking one does. */
  const getValueMenu = () => {
    const sources = getSourceOptions({ ...context, target });
    const { item, flowInputs, earlierSteps } = sources;
    const newFlowInput = getNewFlowInput({
      flowDefinition,
      inputName: input.name,
      target,
    });

    return {
      sources,
      menu: {
        label,
        options: [...(item ? [item] : []), ...flowInputs, ...earlierSteps],
        newFlowInputLabel:
          newFlowInput &&
          `Add ${withArticle(getKindLabel(newFlowInput))} input on Start`,
        onPick: (option: SourceOption) => setSource(option.source),
        onAddFlowInput: () => {
          if (!newFlowInput) {
            return;
          }

          editor.addFlowInput(newFlowInput);
          setSource({ kind: "flow-input", inputName: newFlowInput.name });
          onSelectStart();
        },
      },
    };
  };

  const typedFirst = !!input.typedFirst && typedKind === "Text";
  const typedInKind: PayloadKind | null =
    typedConstant?.kind ??
    (input.constantOnly || typing || (typedFirst && !source)
      ? typedKind
      : null);

  if (typedInKind !== null) {
    /* Typing keeps the field until it's left, even while what's typed isn't a value yet, such as "-". */
    const setTypedValue = (value: string | number | null) => {
      setTyping(true);
      setSource(
        value === null || value === ""
          ? null
          : { kind: "constant", payload: { kind: typedInKind, value } },
      );
    };
    const fieldProps = {
      invalid: errors.length > 0,
      autoFocus: typing,
      /* Moving between a text and its Expand button doesn't leave the field. */
      onBlur: ({ relatedTarget }: FocusEvent) => {
        const staysInField =
          relatedTarget !== null &&
          (relatedTarget === textArea.current ||
            relatedTarget === expandButton.current);

        if (!staysInField && !textMenuOpen.current) {
          setTyping(false);
        }
      },
    };
    /* The DS `Menu` only opens from its own trigger, so an @ typed first clicks one that's out of sight. */
    const setText = (value: string) => {
      if (typedFirst && !typedConstant && value === "@") {
        valueMenuTrigger.current?.click();
      } else {
        setTypedValue(value);
      }
    };
    const focusText = () => (textInput.current ?? textArea.current)?.focus();
    const textMenu =
      typedFirst && !typedConstant ? getValueMenu().menu : undefined;
    const textPlaceholder = typedFirst
      ? "Type, or @ to use a value"
      : undefined;
    const clearable = {
      onClear: () => {
        setTyping(false);
        setSource(null);
      },
    };

    /* Text of a few lines or more is typed in a text area, on a line of its own when it's long or expanded. */
    const size = getInputSize(input);
    const ownLine = size === "long" || (size === "medium" && expanded);

    return (
      <Form.Field
        size="sm"
        layout={ownLine ? "block" : "inline"}
        label={label}
        required={required}
        descriptionBottom={description}
        errors={errors.length > 0 ? errors : undefined}
        labelActions={
          size === "medium" && (
            <Button
              ref={expandButton}
              variant="ghost"
              size="xs"
              iconName={expanded ? "collapse" : "expand"}
              aria-label={`${expanded ? "Collapse" : "Expand"} ${label}`}
              tooltip={expanded ? "Collapse" : "Expand"}
              /* A click leaves focus in the text, as Safari doesn't move it to a clicked button. */
              onMouseDown={(event) => event.preventDefault()}
              onBlur={fieldProps.onBlur}
              /* The text is laid out anew, so it takes focus back once it is. */
              onClick={() => {
                setExpanded(!expanded);
                setTyping(true);
              }}
            />
          )
        }
      >
        {/*
         * Widths are Salt's presets. A number takes the narrowest, as steps take counts of a few digits. Text keeps the
         * full width, as the menu it replaces had: the panel's column is narrower than Salt's other presets anyway.
         */}
        <div className={typedText}>
          {typedInKind === "Number" ? (
            <NumberInput
              size="sm"
              {...fieldProps}
              width="xs"
              clearable={clearable}
              value={typedConstant ? Number(typedConstant.text) : null}
              min={-Number.MAX_VALUE}
              max={Number.MAX_VALUE}
              step="any"
              onChange={setTypedValue}
            />
          ) : size === "short" ? (
            <TextInput
              size="sm"
              {...fieldProps}
              inputRef={textInput}
              placeholder={textPlaceholder}
              clearable={clearable}
              type={typedInKind === "Date" ? "date" : "text"}
              value={typedConstant?.text ?? ""}
              onChange={setText}
            />
          ) : (
            <TextArea
              size="sm"
              {...fieldProps}
              inputRef={textArea}
              placeholder={textPlaceholder}
              rows={ownLine ? ownLineRows : besideLabelRows}
              value={typedConstant?.text ?? ""}
              onChange={setText}
            />
          )}
          {textMenu && (
            <SourceMenu
              {...textMenu}
              pickedKey={undefined}
              pickedLabel={undefined}
              brokenReason={undefined}
              invalid={false}
              typeLabel={null}
              onPick={(option) => {
                textMenuOpen.current = false;
                setTyping(false);
                setPickedFromText(true);
                textMenu.onPick(option);
              }}
              onAddFlowInput={() => {
                textMenuOpen.current = false;
                setTyping(false);
                textMenu.onAddFlowInput();
              }}
              onType={() => {}}
              onClear={() => {}}
              onOpenChange={(open) => {
                textMenuOpen.current = open;
                /* Closed with nothing picked, which keeps a value picked earlier. */
                if (!open && source) {
                  setTyping(false);
                }
              }}
              trigger={
                <button
                  ref={valueMenuTrigger}
                  type="button"
                  tabIndex={-1}
                  /* The menu gives focus back as Escape closes it, so the @ was meant as text. A press elsewhere takes focus there. */
                  onFocus={() => {
                    if (!textMenuOpen.current) {
                      setTypedValue("@");
                      focusText();
                    }
                  }}
                  /* Typing @ is how it's reached, which the text's placeholder says. */
                  aria-hidden
                  className={typedTextMenuTrigger}
                />
              }
            />
          )}
        </div>
      </Form.Field>
    );
  }

  const { sources, menu } = getValueMenu();
  const scope = getForEachScope(flowDefinition.steps, stepId) ?? [];
  const forEachStepId = scope.at(-1);
  const pickedLabel =
    source &&
    getSourceLabel(
      flowDefinition,
      source,
      forEachStepId
        ? { stepId: forEachStepId, itemName: getItemName(forEachStepId) }
        : undefined,
      propertyTitles,
    );
  const missable = target.required ? getMissableValue(source) : undefined;
  const shapes = missable && createStepShapeResolver(flowDefinition);
  const missableShape = missable && shapes?.getSourceShape(missable, scope);
  const fallback = source?.kind === "fallback" ? source.fallback : undefined;
  /* A run can get to this step without the value: its step didn't give it, or was skipped where this one wasn't. */
  const mayBeMissing =
    !!missable &&
    !!missableShape &&
    shapes?.mayBeMissing(missable, stepId, input.name);
  /*
   * A required input chooses what happens without a value that may be missing. A fallback already picked always
   * shows, so that one a later change left unusable can be seen and removed.
   */
  const choosesWhenMissing = !!fallback || mayBeMissing;

  /* Problems with the fallback show under its menu, the rest under the value's. */
  const isAboutFallback = ({ path }: FlowDefinitionDiagnosticWithStepId) =>
    path.at(-1) === "fallback";
  const toMessages = (shown: FlowDefinitionDiagnosticWithStepId[]) =>
    shown.map(({ code, message }) =>
      code === "missingInput" ? "Required" : message,
    );
  const brokenFallbackProblem = problems.find(
    (problem) =>
      isAboutFallback(problem) && brokenSourceCodes.has(problem.code),
  );
  const fallbackErrors = toMessages(
    problems.filter(
      (problem) =>
        isAboutFallback(problem) && problem !== brokenFallbackProblem,
    ),
  );
  const valueErrors = toMessages(
    problems.filter(
      (problem) => problem !== brokenProblem && !isAboutFallback(problem),
    ),
  );

  const valueField = (
    <Form.Field
      size="sm"
      layout="inline"
      label={label}
      required={required}
      descriptionBottom={
        choosesWhenMissing ? description : (getSkipNote(source) ?? description)
      }
      errors={valueErrors.length > 0 ? valueErrors : undefined}
    >
      <SourceMenu
        {...menu}
        pickedKey={source && getSourceKey(source)}
        pickedLabel={pickedLabel}
        brokenReason={
          brokenProblem &&
          (goneSourceCodes.has(brokenProblem.code)
            ? `${pickedLabel} no longer exists`
            : brokenProblem.message)
        }
        invalid={valueErrors.length > 0}
        required={required}
        autoFocus={pickedFromText}
        typeLabel={
          typedKind &&
          (typedKind === "Text"
            ? "Type a value"
            : `Type ${withArticle(getKindLabel({ payloadKind: typedKind, array: false }))}`)
        }
        onType={() => {
          setPickedFromText(false);
          setTyping(true);
        }}
        onClear={() => {
          setTyping(typedFirst);
          setSource(null);
        }}
      />
    </Form.Field>
  );

  if (!missable || !choosesWhenMissing) {
    return valueField;
  }

  /* Without a fallback, a value that may be missing skips the step, and one that's always there needs no choice. */
  const withoutFallback = mayBeMissing ? setFallback(missable, null) : missable;

  const fallbackLabel =
    fallback &&
    getSourceLabel(
      flowDefinition,
      fallback,
      forEachStepId
        ? { stepId: forEachStepId, itemName: getItemName(forEachStepId) }
        : undefined,
      propertyTitles,
    );
  /* A wrapped value and its fallback are both picked as scalars, then wrapped for the list input. */
  const candidates = missable.wrap
    ? getSourceOptions({ ...context, target: { ...target, array: false } })
    : sources;
  const fallbackOptions = missableShape
    ? getFallbackOptions({
        sources: candidates,
        value: missable,
        valueShape: missableShape,
      })
    : [];

  return (
    <>
      {valueField}
      <Form.Field
        size="sm"
        as="legend"
        label={`If ${label} is missing`}
        descriptionBottom={
          fallback ? "If both values are missing, skip this step." : undefined
        }
        errors={fallbackErrors.length > 0 ? fallbackErrors : undefined}
      >
        <div className={missingChoice}>
          {/*
           * A run skips this step when the value's step is skipped, so an output that's always given when its step runs
           * shows Skip this step. Neither is picked for a value that became optional without saying what to do.
           */}
          <RadioGroup<"skip" | "fallback" | "">
            size="sm"
            items={[
              { value: "skip", label: "Skip this step" },
              {
                value: "fallback",
                label: "Use another value",
                disabled: fallbackOptions.length === 0,
              },
            ]}
            value={
              fallback || choosingFallback
                ? "fallback"
                : missableShape?.required ||
                    (source &&
                      "whenMissing" in source &&
                      source.whenMissing === "skip")
                  ? "skip"
                  : ""
            }
            onChange={(choice) => {
              if (choice === "skip") {
                setSource(withoutFallback);
              } else {
                setChoosingFallback(true);
              }
            }}
          />
          {(fallback || choosingFallback) && (
            <SourceMenu
              label={`Fallback for ${label}`}
              options={fallbackOptions}
              pickedKey={fallback && getSourceKey(fallback)}
              pickedLabel={fallbackLabel}
              brokenReason={
                brokenFallbackProblem &&
                (goneSourceCodes.has(brokenFallbackProblem.code)
                  ? `${fallbackLabel} no longer exists`
                  : brokenFallbackProblem.message)
              }
              invalid={fallbackErrors.length > 0}
              newFlowInputLabel={null}
              typeLabel={null}
              onPick={(option) =>
                setSource(setFallback(missable, option.source))
              }
              onAddFlowInput={() => {}}
              onType={() => {}}
              onClear={() => setSource(withoutFallback)}
            />
          )}
        </div>
      </Form.Field>
    </>
  );
};
