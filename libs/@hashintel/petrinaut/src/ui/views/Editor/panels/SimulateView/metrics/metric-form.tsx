import { useForm, useStore } from "@tanstack/react-form";
import { use, useEffect, useRef, useState } from "react";

import {
  Form,
  Icon,
  Select,
  type SelectItem,
  TextArea,
  TextInput,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import { Section, SectionList } from "../../../../../components/section";
import { CodeEditor } from "../../../../../monaco/code-editor";
import { getMetricDocumentUri } from "../../../../../monaco/editor-paths";
import { generateMetricCode, type MetricSourceKind } from "./metric-mapping";
import { getMetricKindIcon } from "./metric-picker-options";

import type { ExperimentComputeBackend } from "../../../../../../react/experiments/context";
import type { MetricSource, SDCPN } from "@hashintel/petrinaut-core";

// -- Form state ---------------------------------------------------------------

export type MetricTransitionMode = Extract<
  MetricSource,
  { kind: "transitionFiringCount" }
>["mode"];

export interface MetricFormState {
  name: string;
  description: string;
  /** What produces `code`: a built-in selection or hand-written code. */
  sourceKind: MetricSourceKind;
  placeId: string;
  transitionId: string;
  transitionMode: MetricTransitionMode;
  code: string;
}

/** The selection fields a built-in source is generated from. */
export type MetricSourceSelection = Partial<
  Pick<
    MetricFormState,
    "sourceKind" | "placeId" | "transitionId" | "transitionMode"
  >
>;

export interface MetricFormCallbacks {
  onNameChange: (value: string) => void;
  onDescriptionChange: (value: string) => void;
  onSourceChange: (patch: MetricSourceSelection) => void;
  onCodeChange: (value: string) => void;
}

// -- Validation ---------------------------------------------------------------

function validateMetricName(
  name: string,
  existingNames: ReadonlySet<string>,
): string | undefined {
  const trimmed = name.trim();
  if (trimmed === "") {
    return "Metric name is required.";
  }
  if (existingNames.has(trimmed)) {
    return `A metric named "${trimmed}" already exists. Choose a unique name.`;
  }
  return undefined;
}

/**
 * Reject empty/whitespace-only metric code so the form can't save a metric
 * that could never compile to a runnable program.
 */
function validateMetricCode(code: string): string | undefined {
  if (code.trim() === "") {
    return "Metric code is required.";
  }
  return undefined;
}

/** A built-in source must point at an element of the net. */
function validateMetricSource(state: MetricFormState): string | undefined {
  if (state.sourceKind === "placeTokenCount" && state.placeId === "") {
    return "Choose a place.";
  }
  if (
    state.sourceKind === "transitionFiringCount" &&
    state.transitionId === ""
  ) {
    return "Choose a transition.";
  }
  return undefined;
}

// -- TanStack Form integration -----------------------------------------------

export interface UseMetricFormOptions {
  /**
   * Names of other existing metrics. The form's `name` field must not match
   * any of these. When editing, the current metric's own name should be
   * excluded by the caller.
   */
  existingMetricNames?: ReadonlySet<string>;
  /** Exact submit-time HIR validation, independent of async editor diagnostics. */
  validateOnSubmit?: (value: MetricFormState) => Promise<string | undefined>;
}

/**
 * What the submitting control hands to `handleSubmit(meta)`, for values the
 * submit callback cannot close over. The metric drawers pass none.
 */
export interface MetricFormSubmitMeta {
  /** Backend an optimization's Run control chose for the objective. */
  computeBackend?: ExperimentComputeBackend;
}

const emptySubmitMeta: MetricFormSubmitMeta = {};

export interface MetricFormSubmitContext {
  /** Reset the form to its default values. */
  reset: () => void;
  /** The meta `handleSubmit` was called with; empty when it was called bare. */
  meta: MetricFormSubmitMeta;
}

export function useMetricForm(
  defaultValues: MetricFormState,
  onSubmit: (
    values: MetricFormState,
    ctx: MetricFormSubmitContext,
  ) => void | Promise<void>,
  options: UseMetricFormOptions = {},
) {
  const existingNames = options.existingMetricNames ?? new Set<string>();
  return useForm({
    defaultValues,
    onSubmitMeta: emptySubmitMeta,
    onSubmit: async ({ value, formApi, meta }) =>
      await onSubmit(value, {
        reset: () => formApi.reset(),
        meta,
      }),
    validators: {
      onChange: ({ value }) =>
        validateMetricName(value.name, existingNames) ??
        validateMetricSource(value) ??
        validateMetricCode(value.code),
      onSubmit: ({ value }) =>
        validateMetricName(value.name, existingNames) ??
        validateMetricSource(value) ??
        validateMetricCode(value.code),
      onSubmitAsync: options.validateOnSubmit
        ? async ({ value }) => await options.validateOnSubmit!(value)
        : undefined,
    },
  });
}

export type MetricFormInstance = ReturnType<typeof useMetricForm>;

// -- LSP session hook ---------------------------------------------------------

/**
 * Manages a temporary LSP session for metric body type-checking.
 * Uses the caller-provided session ID, or generates one when omitted.
 * Initializes on mount, updates on code changes, and kills on unmount.
 */
export function useMetricLspSession(
  code: string,
  providedSessionId?: string,
): string {
  const { initializeMetricSession, updateMetricSession, killMetricSession } =
    use(LanguageClientContext);
  // useState (not useRef/useMemo) — needed for a stable per-mount value.
  // React Compiler doesn't replace useState; it only memoizes derived values.
  const [sessionId] = useState(() => providedSessionId ?? crypto.randomUUID());
  const initializedRef = useRef(false);

  useEffect(() => {
    const sessionData = { sessionId, code };

    if (!initializedRef.current) {
      initializeMetricSession(sessionData);
      initializedRef.current = true;
    } else {
      updateMetricSession(sessionData);
    }
  }, [code, initializeMetricSession, sessionId, updateMetricSession]);

  useEffect(() => {
    return () => {
      killMetricSession(sessionId);
    };
  }, [sessionId, killMetricSession]);

  return sessionId;
}

// -- Form sections ------------------------------------------------------------

// the compact pre-migration hint treatment for the code description
const codeFieldDescriptionStyle = css({
  '& [data-part="description"]': {
    fontSize: "xs",
    color: "neutral.s80",
    lineHeight: "[1.4]",
    marginBottom: "3",
  },
});

const sourceKindItemStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
});

const sourceFieldsStyle = css({
  display: "grid",
  gridTemplateColumns: "[minmax(0, 1fr) minmax(0, 1fr)]",
  gap: "3",
});

const generatedCodeNoteStyle = css({
  fontSize: "xs",
  color: "neutral.s80",
  lineHeight: "[1.4]",
  marginBottom: "2",
});

const sourceKindItems: SelectItem<MetricSourceKind>[] = [
  { value: "placeTokenCount", text: "Place tokens" },
  { value: "transitionFiringCount", text: "Transition firing" },
  { value: "expression", text: "Custom code" },
];

const transitionModeItems: SelectItem<MetricTransitionMode>[] = [
  { value: "firedInThisFrame", text: "Per frame" },
  { value: "cumulative", text: "Cumulative" },
];

const sourceKindIconName = (kind: MetricSourceKind) =>
  getMetricKindIcon(kind === "placeTokenCount" ? "placeTokenCountMean" : kind);

const SourceKindItem = ({ kind }: { kind: MetricSourceKind }) => {
  const icon = sourceKindIconName(kind);
  return (
    <span className={sourceKindItemStyle}>
      {icon ? <Icon name={icon} size="xs" /> : null}
      {sourceKindItems.find((item) => item.value === kind)?.text ?? kind}
    </span>
  );
};

interface MetricFormSectionsProps {
  state: MetricFormState;
  callbacks: MetricFormCallbacks;
  sdcpn: Pick<SDCPN, "places" | "transitions">;
  /** LSP session ID for metric body type-checking */
  metricSessionId?: string;
}

const MetricFormSections = ({
  state,
  callbacks,
  sdcpn,
  metricSessionId,
}: MetricFormSectionsProps) => {
  const nameHasError = state.name.trim() === "";
  const isCustomCode = state.sourceKind === "expression";

  const codeUri = metricSessionId
    ? getMetricDocumentUri(metricSessionId)
    : undefined;

  const placeItems: SelectItem<string>[] = sdcpn.places.map((place) => ({
    value: place.id,
    text: place.name,
  }));
  const transitionItems: SelectItem<string>[] = sdcpn.transitions.map(
    (transition) => ({ value: transition.id, text: transition.name }),
  );

  return (
    <SectionList>
      {/* -- General -------------------------------------------------- */}
      <Section title="General" collapsible defaultOpen>
        <Form.Field
          label="Metric name"
          size="sm"
          errors={
            nameHasError && state.name !== ""
              ? ["Metric name is required."]
              : undefined
          }
        >
          <TextInput
            size="sm"
            value={state.name}
            onChange={callbacks.onNameChange}
            invalid={nameHasError && state.name !== ""}
          />
        </Form.Field>

        <Form.Field label="Description" size="sm">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="sm"
            value={state.description}
            onChange={callbacks.onDescriptionChange}
          />
        </Form.Field>
      </Section>

      {/* -- Source --------------------------------------------------- */}
      <Section title="Source" collapsible defaultOpen>
        <Form.Field label="Metric type" size="sm">
          <Select
            required
            aria-label="Metric type"
            size="sm"
            value={state.sourceKind}
            items={sourceKindItems}
            onChange={(sourceKind) => callbacks.onSourceChange({ sourceKind })}
            renderSelectedItem={(kind) => <SourceKindItem kind={kind} />}
            renderItem={(kind) => <SourceKindItem kind={kind} />}
          />
        </Form.Field>

        {state.sourceKind === "placeTokenCount" ? (
          <Form.Field label="Place" size="sm">
            <Select
              required
              aria-label="Place"
              size="sm"
              value={state.placeId}
              items={placeItems}
              placeholder="Choose a place"
              onChange={(placeId) => callbacks.onSourceChange({ placeId })}
            />
          </Form.Field>
        ) : null}

        {state.sourceKind === "transitionFiringCount" ? (
          <div className={sourceFieldsStyle}>
            <Form.Field label="Transition" size="sm">
              <Select
                required
                aria-label="Transition"
                size="sm"
                value={state.transitionId}
                items={transitionItems}
                placeholder="Choose a transition"
                onChange={(transitionId) =>
                  callbacks.onSourceChange({ transitionId })
                }
              />
            </Form.Field>
            <Form.Field label="Count" size="sm">
              <Select
                required
                aria-label="Count mode"
                size="sm"
                value={state.transitionMode}
                items={transitionModeItems}
                onChange={(transitionMode) =>
                  callbacks.onSourceChange({ transitionMode })
                }
              />
            </Form.Field>
          </div>
        ) : null}
      </Section>

      {/* -- Code ----------------------------------------------------- */}
      <Section title="Code" collapsible defaultOpen>
        {isCustomCode ? (
          <Form.Field
            label="Code"
            hideLabel
            size="sm"
            className={codeFieldDescriptionStyle}
            description={
              <>
                Function body invoked with{" "}
                <code>state.places.&lt;Place&nbsp;Name&gt;</code> providing{" "}
                <code>count</code> and (for colored places) <code>tokens</code>.
                Must <code>return</code> a finite number.
              </>
            }
          >
            <CodeEditor
              language="typescript"
              path={codeUri}
              value={state.code}
              onChange={(v) => callbacks.onCodeChange(v ?? "")}
              height="300px"
              expandable
              expandTitle="Metric code"
            />
          </Form.Field>
        ) : (
          <>
            <p className={generatedCodeNoteStyle}>
              Generated from the source above. Switch the metric type to Custom
              code to edit it.
            </p>
            <CodeEditor
              language="typescript"
              path={codeUri}
              value={state.code}
              options={{ readOnly: true }}
              height="120px"
              expandable
              expandTitle="Generated metric code"
            />
          </>
        )}
      </Section>
    </SectionList>
  );
};

// -- Form body wired to a TanStack form instance ------------------------------

export interface MetricFormBodyProps {
  form: MetricFormInstance;
  /**
   * LSP session ID for the metric body. Owned by the drawer parent so the
   * footer can scope its diagnostics summary to the same session.
   */
  metricSessionId: string;
}

export const MetricFormBody = ({
  form,
  metricSessionId,
}: MetricFormBodyProps) => {
  const values = useStore(form.store, (state) => state.values);
  const { petriNetDefinition } = use(SDCPNContext);

  // A built-in source owns the code: every change to the selection rewrites
  // it. Switching to custom code keeps the generated body as a starting point.
  const handleSourceChange = (patch: MetricSourceSelection) => {
    const current = form.state.values;
    const next: MetricFormState = { ...current, ...patch };
    if (
      next.sourceKind === "placeTokenCount" &&
      !petriNetDefinition.places.some((place) => place.id === next.placeId)
    ) {
      next.placeId = petriNetDefinition.places[0]?.id ?? "";
    }
    if (
      next.sourceKind === "transitionFiringCount" &&
      !petriNetDefinition.transitions.some(
        (transition) => transition.id === next.transitionId,
      )
    ) {
      next.transitionId = petriNetDefinition.transitions[0]?.id ?? "";
    }
    for (const key of [
      "sourceKind",
      "placeId",
      "transitionId",
      "transitionMode",
    ] as const) {
      if (next[key] !== current[key]) {
        form.setFieldValue(key, next[key]);
      }
    }
    if (next.sourceKind !== "expression") {
      form.setFieldValue("code", generateMetricCode(next, petriNetDefinition));
    }
  };

  return (
    <MetricFormSections
      state={values}
      callbacks={{
        onNameChange: (value) => form.setFieldValue("name", value),
        onDescriptionChange: (value) =>
          form.setFieldValue("description", value),
        onSourceChange: handleSourceChange,
        onCodeChange: (value) => form.setFieldValue("code", value),
      }}
      sdcpn={petriNetDefinition}
      metricSessionId={metricSessionId}
    />
  );
};
