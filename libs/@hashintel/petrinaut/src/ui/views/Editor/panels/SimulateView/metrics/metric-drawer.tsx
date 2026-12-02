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
import { use, useState } from "react";

import { Button, Drawer } from "@hashintel/ds-components";
import {
  analyzeExpression,
  expressionModelOfNet,
  isTypeScriptMetric,
  metricCodesAfterEdit,
  metricSchema,
  readMetricExpression,
  staleMetricCodes,
  type ExpressionDialect,
  type ExpressionTarget,
  type Metric,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautInstance } from "../../../../../../react/document/use-petrinaut-instance";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { useRenameEntity } from "../../../../../../react/editing/use-rename-entity";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { metricExpressionTextIn } from "../../../../../expression-editor/metric-expression-text";
import { useExpressionAssistant } from "../../../../../expression-editor/use-expression-assistant";
import { useNetExpressionModel } from "../../../../../expression-editor/use-net-expression-model";
import { DrawerErrorDisplay } from "../shared/drawer-error-display";
import { validateNewEntityId } from "../shared/validate-new-entity-id";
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

/** What a metric stands as in the model of the form while its id is not typed: no id is written so. */
const draftMetricId = "metric-draft";

/**
 * The drawer a metric is authored in. With a `metric` it edits that metric
 * and can delete it; without one it creates a metric. A metric is written
 * as an expression; one written in TypeScript, from a model saved before,
 * is shown and can only be deleted. The ID field is the metric's id: a
 * change to it renames the metric on save, and what reads the metric
 * follows. A caller that swaps the metric in place keys the drawer on the
 * metric's id.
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
  const { rename, validate } = useRenameEntity();
  const assistant = useExpressionAssistant();
  const [dialect, setDialect] = useState<ExpressionDialect>(
    () => readMetricExpression(metric?.code ?? "")?.dialect ?? "formula",
  );
  const isFrozen = metric ? isTypeScriptMetric(metric.code) : false;

  // A metric that exists may keep its id; a new one takes an id nothing has.
  const validateId = (draft: string): string | undefined => {
    const result = metric
      ? validate({ kind: "metric", id: metric.id }, draft)
      : validateNewEntityId(petriNetDefinition, "metric", draft);
    return result.valid ? undefined : result.error;
  };

  const form = useMetricForm(
    metric
      ? {
          id: metric.id,
          description: metric.description ?? "",
          code: metric.code,
        }
      : emptyMetricFormState,
    (value, reset) => {
      const result = metricSchema.safeParse(buildMetricFromFormState(value));
      if (!result.success) {
        return;
      }
      if (!metric) {
        addMetric(result.data);
        onClose();
        reset();
        return;
      }
      const { id, description, code } = result.data;
      // The id changes first, so what reads the metric follows it; the rest
      // is then saved under the new id. A rename that is refused saves
      // nothing: the metric the update would name does not exist.
      if (
        id !== metric.id &&
        !rename({ kind: "metric", id: metric.id, to: id })
      ) {
        return;
      }
      updateMetric({ metricId: id, update: { description, code } });
      // A metric that reads this one carries its expression in its body. The
      // document is read again: a rename has rewritten what read the metric.
      const saved = instance.definition.get();
      for (const stale of staleMetricCodes(
        saved.metrics ?? [],
        expressionModelOfNet(saved),
      )) {
        if (stale.id !== id) {
          updateMetric({ metricId: stale.id, update: { code: stale.code } });
        }
      }
      onClose();
    },
    {
      validateId,
      validateOnSubmit: async (value) =>
        await validateMetricCompiles({
          requestHirArtifacts,
          sdcpn: petriNetDefinition,
          extensions,
          metric: buildMetricFromFormState(value),
        }),
    },
  );

  // The session lives here, not in the form body, so the footer counts the
  // diagnostics of the same session the editor shows.
  const code = useStore(form.store, (state) => state.values.code);
  const draftId = useStore(form.store, (state) => state.values.id).trim();
  const metricSessionId = useMetricLspSession(code);

  // The metric as it is being written stands among the others under the id
  // typed, so its expression is checked against the ids it will have beside
  // it. An id not typed yet is one no metric can have.
  const writtenId = draftId === "" ? draftMetricId : draftId;
  const otherMetrics = (petriNetDefinition.metrics ?? []).filter(
    (other) => other.id !== metric?.id && other.id !== writtenId,
  );
  const writtenMetrics = [...otherMetrics, { id: writtenId, code }];
  const model = useNetExpressionModel(writtenMetrics);
  const target: ExpressionTarget = { kind: "metric", self: writtenId };
  const text = metricExpressionTextIn(code, dialect, model, target);
  const expressionError = isFrozen
    ? undefined
    : analyzeExpression(text, model, target, dialect).diagnostics[0]?.message;

  return (
    <Drawer showBackdrop={false} onClose={onClose} swapKey="metric">
      {metric ? (
        <Drawer.Header title={metric.id} />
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
          validateId={validateId}
          expression={
            isFrozen
              ? null
              : {
                  text,
                  dialect,
                  model,
                  target,
                  assistant,
                  onDialectChange: setDialect,
                  onTextChange: (next) => {
                    const written = metricCodesAfterEdit(
                      writtenMetrics,
                      writtenId,
                      next,
                      dialect,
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
