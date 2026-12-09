/**
 * @layerRoot ui.views.editor.simulate.metrics
 * @role The drawer a metric is created and edited in, with the checks of its code
 *
 * Other blocks import this file for the drawer. The form that creates an
 * experiment also takes `metric-lsp.ts`, `metric-picker-options.ts` and
 * `use-metric-lsp-session.ts`, so a metric row there is checked the way the
 * drawer checks it.
 */
import { useStore } from "@tanstack/react-form";
import { use } from "react";

import { Button, Drawer } from "@hashintel/ds-components";
import {
  analyzeExpression,
  entityLabel,
  expressionModelOfNet,
  generatePetrinautId,
  isTypeScriptMetric,
  metricCodesAfterEdit,
  metricSchema,
  readMetricExpression,
  staleMetricCodes,
  validateEntityNameAt,
  type ExpressionTarget,
  type Metric,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautInstance } from "../../../../../../react/document/use-petrinaut-instance";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { useExpressionAssistant } from "../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../expression-editor/use-net-expression-model";
import { DrawerErrorDisplay } from "../shared/drawer-error-display";
import { MetricFormBody } from "./metric-form";
import { summarizeMetricLspErrors, validateMetricCompiles } from "./metric-lsp";
import {
  buildMetricFromFormState,
  emptyMetricFormState,
  type MetricFormInstance,
  useMetricForm,
} from "./use-metric-form";
import { useMetricLspSession } from "./use-metric-lsp-session";

const MetricDrawerFooter = ({
  form,
  metricSessionId,
  submitLabel,
  closeLabel,
  unchangedTooltip,
  expressionError,
  isFrozen,
  onDelete,
  onClose,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
  /** What does not check in the metric's expression, if anything. */
  expressionError: string | undefined;
  /** Whether the metric is one the form shows and does not edit. */
  isFrozen: boolean;
  submitLabel: string;
  closeLabel: string;
  /** What the submit button says while the form holds its default values. */
  unchangedTooltip: string;
  onDelete?: () => void;
  onClose: () => void;
}) => {
  const canSubmit = useStore(form.store, (state) => state.canSubmit);
  const isSubmitting = useStore(form.store, (state) => state.isSubmitting);
  const isDefaultValue = useStore(form.store, (state) => state.isDefaultValue);
  const formErrors = useStore(form.store, (state) => state.errors);

  const { diagnosticsByUri } = use(LanguageClientContext);
  const { count: lspErrorCount, firstMessage: firstLspMessage } =
    summarizeMetricLspErrors(diagnosticsByUri, metricSessionId);
  const hasLspErrors = lspErrorCount > 0;

  const formError = formErrors.find((error) => typeof error === "string") as
    | string
    | undefined;
  const hasErrors = !!formError || !!expressionError || hasLspErrors;
  const totalErrorCount =
    (formError ? 1 : 0) + (expressionError ? 1 : 0) + lspErrorCount;
  const firstError =
    formError ?? expressionError ?? firstLspMessage ?? undefined;
  const canSave = canSubmit && !hasErrors && !isSubmitting && !isDefaultValue;

  return (
    <Drawer.Footer
      secondaryActions={
        <DrawerErrorDisplay count={totalErrorCount} firstMessage={firstError} />
      }
      actions={
        <>
          {onDelete && (
            <Button variant="subtle" tone="error" size="sm" onClick={onDelete}>
              Delete
            </Button>
          )}
          <Button variant="subtle" tone="neutral" size="sm" onClick={onClose}>
            {closeLabel}
          </Button>
          {isFrozen ? null : (
            <Button
              variant="solid"
              tone="neutral"
              size="sm"
              disabled={!canSave}
              tooltip={
                formError ??
                (expressionError || hasLspErrors
                  ? "Fix the errors in the metric's expression before saving."
                  : isDefaultValue
                    ? unchangedTooltip
                    : undefined)
              }
              onClick={() => {
                void form.handleSubmit();
              }}
            >
              {submitLabel}
            </Button>
          )}
        </>
      }
    />
  );
};

/**
 * What a metric stands as in the model of the form while it has no name
 * typed, and the id of one not created yet: no name is written so.
 */
const draftMetric = "metric-draft";

/**
 * The drawer a metric is authored in. With a `metric` it edits that metric
 * and can delete it; without one it creates a metric. A metric is written
 * as an expression; one written in TypeScript, from a model saved before,
 * is shown and can only be deleted. A caller that swaps the metric in place
 * keys the drawer on the metric's id.
 */
export const MetricDrawer = ({
  metric,
  onClose,
}: {
  metric?: Metric;
  onClose: () => void;
}) => {
  const instance = usePetrinautInstance();
  const { extensions, petriNetDefinition } = use(SDCPNContext);
  const { requestHirArtifacts } = use(LanguageClientContext);
  const { addMetric, updateMetric, removeMetric } = usePetrinautMutations();
  const assistant = useExpressionAssistant();
  const isFrozen = metric ? isTypeScriptMetric(metric.code) : false;

  // The metric being edited may keep its own name.
  const nameError = (name: string): string | undefined => {
    const result = validateEntityNameAt(
      petriNetDefinition,
      { kind: "metric" },
      name,
      metric?.id,
    );
    return result.valid ? undefined : result.error;
  };

  const form = useMetricForm(
    metric
      ? {
          name: metric.name,
          title: metric.title ?? "",
          description: metric.description ?? "",
          code: metric.code,
        }
      : emptyMetricFormState,
    (value, reset) => {
      const result = metricSchema.safeParse(
        buildMetricFromFormState(value, metric?.id ?? generatePetrinautId()),
      );
      if (!result.success) {
        return;
      }
      if (metric) {
        const { name, title, description, code } = result.data;
        // A new name goes with the rest: what reads the metric follows it in
        // the same change.
        updateMetric({
          metricId: metric.id,
          update: { name, title, description, code },
        });
        // A metric that reads this one carries its expression in its body.
        // The document is read again: a rename has rewritten what read the
        // metric.
        const saved = instance.definition.get();
        for (const stale of staleMetricCodes(
          saved.metrics ?? [],
          expressionModelOfNet(saved),
        )) {
          if (stale.id !== metric.id) {
            updateMetric({ metricId: stale.id, update: { code: stale.code } });
          }
        }
        onClose();
      } else {
        addMetric(result.data);
        onClose();
        reset();
      }
    },
    {
      nameError,
      validateOnSubmit: async (value) =>
        await validateMetricCompiles({
          requestHirArtifacts,
          sdcpn: petriNetDefinition,
          extensions,
          metric: buildMetricFromFormState(
            value,
            metric?.id ?? "metric-submit-validation",
          ),
        }),
    },
  );

  // The session lives here, not in the form body, so the footer counts the
  // diagnostics of the same session the editor shows.
  const code = useStore(form.store, (state) => state.values.code);
  const draftName = useStore(form.store, (state) => state.values.name).trim();
  const metricSessionId = useMetricLspSession(code);

  // The metric as it is being written stands among the others under the
  // name typed, so its expression is checked against the names it will have
  // beside it. A name not typed yet is one no metric can have.
  const writtenId = metric?.id ?? draftMetric;
  const writtenName = draftName === "" ? draftMetric : draftName;
  const otherMetrics = (petriNetDefinition.metrics ?? []).filter(
    (other) => other.id !== metric?.id && other.name !== writtenName,
  );
  const writtenMetrics = [
    ...otherMetrics,
    { id: writtenId, name: writtenName, code },
  ];
  const model = useNetExpressionModel(writtenMetrics);
  const target: ExpressionTarget = { kind: "metric", self: writtenName };
  const text = readMetricExpression(code) ?? "";
  const expressionError = isFrozen
    ? undefined
    : analyzeExpression(text, model, target).diagnostics[0]?.message;

  return (
    <Drawer showBackdrop={false} onClose={onClose} swapKey="metric">
      {metric ? (
        <Drawer.Header title={entityLabel(metric)} />
      ) : (
        <Drawer.Header
          title="Create a metric"
          description="A number computed from the simulation state, plotted on the timeline."
        />
      )}
      <Drawer.Body>
        <MetricFormBody
          form={form}
          metricSessionId={metricSessionId}
          nameError={nameError}
          expression={
            isFrozen
              ? null
              : {
                  text,
                  model,
                  target,
                  assistant,
                  onTextChange: (next) => {
                    const written = metricCodesAfterEdit(
                      writtenMetrics,
                      writtenId,
                      next,
                      model,
                    ).find((update) => update.id === writtenId);
                    if (written) {
                      form.setFieldValue("code", written.code);
                    }
                  },
                }
          }
        />
      </Drawer.Body>
      <MetricDrawerFooter
        form={form}
        metricSessionId={metricSessionId}
        expressionError={expressionError}
        isFrozen={isFrozen}
        submitLabel={metric ? "Save" : "Create"}
        closeLabel={metric ? "Close" : "Cancel"}
        unchangedTooltip={
          metric ? "No changes to save." : "Make changes to enable creation."
        }
        onDelete={
          metric
            ? () => {
                removeMetric({ metricId: metric.id });
                onClose();
              }
            : undefined
        }
        onClose={onClose}
      />
    </Drawer>
  );
};
