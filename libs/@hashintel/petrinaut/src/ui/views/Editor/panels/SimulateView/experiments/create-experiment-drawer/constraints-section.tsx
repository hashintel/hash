import {
  type Dispatch,
  type SetStateAction,
  use,
  useRef,
  useState,
} from "react";

import {
  Button,
  HelpTooltip,
  Icon,
  NumberInput,
  Select,
  type SelectItem,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { LanguageClientContext } from "../../../../../../../react/lsp/context";
import { FormSectionHeader } from "../../../../../../components/ad-hoc-scenario-form/form-section-header";
import { Section } from "../../../../../../components/section";
import { PROTOTYPE_CONSTRAINTS } from "../../../../../../constants/prototype-constraints";
import { CodeEditor } from "../../../../../../monaco/code-editor";
import { getConstraintDocumentUri } from "../../../../../../monaco/editor-paths";
import {
  addConstraintDraft,
  type ConstraintDraftsState,
  DEFAULT_PASS_THRESHOLD_PERCENT,
  removeConstraintDraft,
  updateConstraintDraftCode,
  updateConstraintDraftSource,
  updateConstraintDraftThreshold,
} from "./constraint-drafts";
import {
  type ConstraintDraft,
  describeConstraint,
  getConstraintErrorMessage,
} from "./constraint-lsp";
import { useConstraintLspSession } from "./constraints-section/use-constraint-lsp-session";

import type {
  ConstraintSpace,
  ScenarioParameter,
} from "@hashintel/petrinaut-core";
import type { editor } from "monaco-editor";

const listStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
});

// One metric constraint per card: its source, its code, its pass threshold.
const cardStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(0, 1fr) auto]",
  alignItems: "start",
  gap: "[8px 8px]",
  padding: "3",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  borderRadius: "lg",
  backgroundColor: "neutral.s05",
  minWidth: "[0]",
  _focusVisible: {
    outline: "[2px solid {colors.neutral.a25}]",
    outlineOffset: "[2px]",
  },
});

// The Input rules sit under the Variables table and take its look: a
// plain heading with a hover tooltip, no frame.
const rulesGroupStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  minWidth: "[0]",
});

const rowStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(0, 1fr) auto]",
  alignItems: "start",
  gap: "[4px 8px]",
  minWidth: "[0]",
  borderRadius: "lg",
  _focusVisible: {
    outline: "[2px solid {colors.neutral.a25}]",
    outlineOffset: "[4px]",
  },
});

const removeButtonStyle = css({
  marginTop: "[3px]",
});

const editorSpanStyle = css({
  gridColumn: "[1 / -1]",
  minWidth: "[0]",
});

const sourceTriggerLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "[6px]",
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const diagnosticStyle = css({
  fontSize: "xs",
  lineHeight: "[16px]",
  color: "red.s100",
  whiteSpace: "pre-wrap",
  gridColumn: "[1 / -1]",
});

const emptyStyle = css({
  fontSize: "sm",
  color: "neutral.s80",
});

const thresholdStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  gridColumn: "[1 / -1]",
});

const thresholdFieldStyle = css({
  width: "[80px]",
});

const thresholdLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  fontSize: "xs",
  color: "neutral.s100",
});

const constraintGroups: Record<
  ConstraintSpace,
  { title: string; label: string; description: string; addLabel: string }
> = {
  parameters: {
    title: "Input rules",
    label: "Input rules",
    description:
      "Rules over the inputs above, checked before a point is simulated.",
    addLabel: "Add input rule",
  },
  state: {
    title: "Constraints",
    label: "Metric constraints",
    description: "Checked at every time step of every run.",
    addLabel: "Add constraint",
  },
};

const SECTION_TOOLTIP =
  "What the optimizer must respect when it drives this sweep. Each metric constraint is checked on every frame of every run, runs on the CPU, and has its own pass threshold. Input rules sit under the Variables table.";

const THRESHOLD_TOOLTIP =
  "Minimum share of runs that must satisfy this constraint at every time step. The experiment is created with the strictest threshold among its constraints.";

/** The value the metric picker shows for a row written by hand. */
const CUSTOM_CONSTRAINT_VALUE = "custom";

const constraintSourceGroups: {
  id: string;
  label: string;
  items: SelectItem<string>[];
}[] = [
  {
    id: "specification",
    label: "Specification",
    items: PROTOTYPE_CONSTRAINTS.map((constraint) => ({
      value: constraint.id,
      text: constraint.name,
    })),
  },
  {
    id: "custom",
    label: "Custom",
    items: [{ value: CUSTOM_CONSTRAINT_VALUE, text: "Custom code" }],
  },
];

const ConstraintRow = ({
  row,
  label,
  scenarioParameters,
  focusOnMount,
  placeholder,
  onEditorMount,
  disabled,
  onCodeChange,
  onSourceChange,
  onThresholdChange,
  onRemove,
}: {
  row: ConstraintDraft;
  label: string;
  scenarioParameters: readonly ScenarioParameter[];
  /** Whether the editor takes focus as it mounts: the row the user just added. */
  focusOnMount: boolean;
  placeholder: string;
  onEditorMount: (instance: editor.IStandaloneCodeEditor) => void;
  disabled: boolean;
  onCodeChange: (code: string) => void;
  /** Metric rows only: pick a saved constraint or custom code. */
  onSourceChange?: (sourceId: string | null, code: string) => void;
  /** Metric rows only: the row's own pass threshold. */
  onThresholdChange?: (passThresholdPercent: number | null) => void;
  onRemove: () => void;
}) => {
  useConstraintLspSession({
    sessionId: row.id,
    space: row.space,
    code: row.code,
    scenarioParameters,
  });
  const { diagnosticsByUri } = use(LanguageClientContext);
  const errorMessage = getConstraintErrorMessage(diagnosticsByUri, row.id);
  const multiline = row.space === "state";
  const rowRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={rowRef}
      role="group"
      aria-label={label}
      tabIndex={-1}
      className={onSourceChange ? cardStyle : rowStyle}
    >
      {onSourceChange ? (
        <Select
          required
          size="sm"
          aria-label={`${label} source`}
          disabled={disabled}
          items={constraintSourceGroups}
          value={row.sourceId ?? CUSTOM_CONSTRAINT_VALUE}
          onChange={(value) => {
            if (value === CUSTOM_CONSTRAINT_VALUE) {
              onSourceChange(null, row.code);
              return;
            }
            const source = PROTOTYPE_CONSTRAINTS.find(
              (constraint) => constraint.id === value,
            );
            if (source) {
              onSourceChange(source.id, source.code);
            }
          }}
          renderItem={(value) => {
            const text =
              constraintSourceGroups
                .flatMap((group) => group.items)
                .find((item) => item.value === value)?.text ?? value;
            return (
              <span className={sourceTriggerLabelStyle}>
                <Icon
                  name={value === CUSTOM_CONSTRAINT_VALUE ? "code" : "bullseye"}
                  size="xs"
                />
                {text}
              </span>
            );
          }}
        />
      ) : null}
      {onSourceChange ? (
        <Button
          size="xs"
          variant="ghost"
          tone="neutral"
          iconName="trash"
          className={removeButtonStyle}
          aria-label={`Remove ${label.toLowerCase()}`}
          disabled={disabled}
          onClick={onRemove}
        />
      ) : null}
      <div className={onSourceChange ? editorSpanStyle : undefined}>
        <CodeEditor
          language="typescript"
          path={getConstraintDocumentUri(row.id)}
          singleLine={!multiline}
          hasError={errorMessage !== undefined}
          value={row.code}
          height={multiline ? "30px" : undefined}
          autoHeight={multiline}
          placeholder={placeholder}
          expandable={multiline}
          expandTitle={label}
          options={{
            ariaLabel: label,
            readOnly: disabled,
            tabFocusMode: true,
            lineHeight: 16,
            padding: { top: 6, bottom: 6 },
            lineDecorationsWidth: 8,
            lineNumbersMinChars: 0,
            folding: false,
            renderLineHighlight: "none",
            overviewRulerLanes: 0,
            overviewRulerBorder: false,
            wordWrap: multiline ? "on" : "off",
            ...(multiline
              ? {
                  scrollbar: {
                    vertical: "auto",
                    horizontal: "hidden",
                    alwaysConsumeMouseWheel: false,
                  },
                }
              : {}),
          }}
          onEscape={() => rowRef.current?.focus()}
          onChange={(code) => onCodeChange(code ?? "")}
          onMount={(instance) => {
            onEditorMount(instance);
            if (focusOnMount) {
              instance.focus();
            }
          }}
        />
      </div>
      {onSourceChange ? null : (
        <Button
          size="xs"
          variant="ghost"
          tone="neutral"
          iconName="trash"
          className={removeButtonStyle}
          aria-label={`Remove ${label.toLowerCase()}`}
          disabled={disabled}
          onClick={onRemove}
        />
      )}
      {errorMessage ? (
        <span className={diagnosticStyle} role="alert">
          {errorMessage}
        </span>
      ) : null}
      {onThresholdChange ? (
        <div className={thresholdStyle}>
          <span className={thresholdLabelStyle}>
            Pass threshold
            <HelpTooltip content={THRESHOLD_TOOLTIP} />
          </span>
          <div className={thresholdFieldStyle}>
            <NumberInput
              size="xs"
              min={1}
              max={99.9}
              step={0.5}
              hideStepper
              suffix={{ text: "%", variant: "subtle" }}
              aria-label={`Pass threshold of ${label.toLowerCase()} (percent)`}
              value={row.passThresholdPercent ?? null}
              disabled={disabled}
              onChange={onThresholdChange}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
};

type ConstraintGroupProps = {
  drafts: ConstraintDraftsState;
  /**
   * A state setter: every edit is applied as a functional update so a late
   * editor change (Monaco reports a programmatic sync asynchronously) cannot
   * resurrect the drafts of an earlier render.
   */
  onChange: Dispatch<SetStateAction<ConstraintDraftsState>>;
  /** Ambient as `scenario.*` in every row's language session. */
  scenarioParameters: readonly ScenarioParameter[];
  placeNames: readonly string[];
  disabled?: boolean;
};

/**
 * The rows of one constraint space with their Add button. Each space keeps
 * its own focus bookkeeping (the row added last takes focus; removing a row
 * moves focus to a neighbour, else back to Add), so the two can sit in
 * different sections.
 */
const useConstraintRows = ({
  space,
  drafts,
  onChange,
  scenarioParameters,
  placeNames,
  disabled = false,
}: ConstraintGroupProps & { space: ConstraintSpace }) => {
  const group = constraintGroups[space];
  // The row added last takes focus as its editor mounts; a UI detail the
  // drafts themselves do not carry.
  const [focusRowId, setFocusRowId] = useState<string | null>(null);
  const editorRefs = useRef(new Map<string, editor.IStandaloneCodeEditor>());
  const addButtonRef = useRef<HTMLButtonElement | null>(null);
  const parameterName = scenarioParameters[0]?.identifier;
  const placeName = placeNames.find((name) => /^[A-Za-z_$][\w$]*$/.test(name));
  const placeholder =
    space === "parameters"
      ? parameterName
        ? `scenario.${parameterName} > 0`
        : "parameters.rate > 0"
      : `state.places.${placeName ?? "PlaceName"}.count <= 10`;
  const rows = drafts.rows.filter((row) => row.space === space);

  const removeRow = (row: ConstraintDraft) => {
    const index = rows.findIndex((candidate) => candidate.id === row.id);
    const nextRow = rows[index + 1] ?? rows[index - 1];
    onChange((current) => removeConstraintDraft(current, row.id));
    if (nextRow) {
      editorRefs.current.get(nextRow.id)?.focus();
    } else {
      addButtonRef.current?.focus();
    }
  };

  const addRow = () => {
    const id = crypto.randomUUID();
    setFocusRowId(id);
    onChange((current) =>
      addConstraintDraft(current, {
        id,
        space,
        code: "",
        ...(space === "state"
          ? {
              sourceId: null,
              passThresholdPercent: DEFAULT_PASS_THRESHOLD_PERCENT,
            }
          : {}),
      }),
    );
  };

  const addButton = (
    <Button
      variant="ghost"
      tone="neutral"
      size="xs"
      prefix={<Icon name="plus" size="xs" />}
      ref={addButtonRef}
      aria-label={group.addLabel}
      disabled={disabled}
      onClick={addRow}
    >
      Add
    </Button>
  );

  const rowElements = rows.map((row) => (
    <ConstraintRow
      key={row.id}
      row={row}
      label={describeConstraint(row, drafts.rows)}
      scenarioParameters={scenarioParameters}
      focusOnMount={row.id === focusRowId}
      placeholder={placeholder}
      onEditorMount={(instance) => {
        editorRefs.current.set(row.id, instance);
        instance.onDidDispose(() => editorRefs.current.delete(row.id));
      }}
      disabled={disabled}
      onCodeChange={(code) =>
        onChange((current) => updateConstraintDraftCode(current, row.id, code))
      }
      onSourceChange={
        space === "state"
          ? (sourceId, code) =>
              onChange((current) =>
                updateConstraintDraftSource(current, row.id, sourceId, code),
              )
          : undefined
      }
      onThresholdChange={
        space === "state"
          ? (passThresholdPercent) =>
              onChange((current) =>
                updateConstraintDraftThreshold(
                  current,
                  row.id,
                  passThresholdPercent,
                ),
              )
          : undefined
      }
      onRemove={() => removeRow(row)}
    />
  ));

  return { group, rows, addButton, rowElements };
};

/** Rules over the scenario's Variables; sits under the Variables table. */
export const VariableRulesGroup = (props: ConstraintGroupProps) => {
  const { group, rows, addButton, rowElements } = useConstraintRows({
    space: "parameters",
    ...props,
  });
  return (
    <div role="group" aria-label={group.label} className={rulesGroupStyle}>
      <FormSectionHeader title={group.title} tooltip={group.description}>
        {addButton}
      </FormSectionHeader>
      {rows.length === 0 ? (
        <span className={emptyStyle}>No input rules</span>
      ) : (
        rowElements
      )}
    </div>
  );
};

/**
 * The Constraints section: one card per metric constraint, each with its
 * own pass threshold, and the Add button in the section header.
 */
export const ConstraintsSection = (props: ConstraintGroupProps) => {
  const { group, rows, addButton, rowElements } = useConstraintRows({
    space: "state",
    ...props,
  });
  return (
    <Section
      title={group.title}
      tooltip={SECTION_TOOLTIP}
      collapsible
      defaultOpen
      renderHeaderAction={() => addButton}
    >
      <div role="group" aria-label={group.label} className={listStyle}>
        {rows.length === 0 ? (
          <span className={emptyStyle}>
            No constraints — the optimizer may try any point of the sweep.
          </span>
        ) : (
          rowElements
        )}
      </div>
    </Section>
  );
};
