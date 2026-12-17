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
import { css } from "@hashintel/ds-helpers/css";
import {
  entityLabel,
  generatePetrinautId,
  metricSchema,
  validateEntityNameAt,
  type Metric,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { Section, SectionList } from "../../../../../shared/section";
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
  onDelete,
  onClose,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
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
  const hasErrors = !!formError || hasLspErrors;
  const totalErrorCount = (formError ? 1 : 0) + lspErrorCount;
  const firstError = formError ?? firstLspMessage ?? undefined;
  const canSave = canSubmit && !hasErrors && !isSubmitting && !isDefaultValue;

  return (
    <Drawer.Footer
      secondaryActions={
        <DrawerErrorDisplay count={totalErrorCount} firstMessage={firstError} />
      }
      actions={
        <>
          {onDelete && (
            <Button variant="subtle" tone="error" size="md" onClick={onDelete}>
              Delete
            </Button>
          )}
          <Button variant="subtle" tone="neutral" size="md" onClick={onClose}>
            {closeLabel}
          </Button>
          <Button
            variant="solid"
            tone="neutral"
            size="md"
            disabled={!canSave}
            tooltip={
              formError ??
              (hasLspErrors
                ? "Fix the errors in the metric code before saving."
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
        </>
      }
    />
  );
};

const expressionStyle = css({
  display: "block",
  fontFamily: "mono",
  textStyle: "sm",
  whiteSpace: "pre-wrap",
  overflowWrap: "anywhere",
});

/**
 * A metric that holds an expression, shown as written. The form writes
 * TypeScript, so it opens on no such metric: saving it would put code where
 * the expression is.
 */
const ExpressionMetricDrawer = ({
  metric,
  expression,
  onClose,
}: {
  metric: Metric;
  expression: string;
  onClose: () => void;
}) => {
  const { removeMetric } = usePetrinautMutations();

  return (
    <Drawer showBackdrop={false} onClose={onClose} swapKey="metric">
      <Drawer.Header title={entityLabel(metric)} />
      <Drawer.Body>
        <SectionList>
          <Section title="Expression" collapsible defaultOpen>
            <code className={expressionStyle}>{expression}</code>
          </Section>
        </SectionList>
      </Drawer.Body>
      <Drawer.Footer
        actions={
          <>
            <Button
              variant="subtle"
              tone="error"
              size="md"
              onClick={() => {
                removeMetric({ metricId: metric.id });
                onClose();
              }}
            >
              Delete
            </Button>
            <Button variant="subtle" tone="neutral" size="md" onClick={onClose}>
              Close
            </Button>
          </>
        }
      />
    </Drawer>
  );
};

const TypeScriptMetricDrawer = ({
  metric,
  onClose,
}: {
  metric?: Metric;
  onClose: () => void;
}) => {
  const { extensions, petriNetDefinition } = use(SDCPNContext);
  const { requestHirArtifacts } = use(LanguageClientContext);
  const { addMetric, updateMetric, removeMetric } = usePetrinautMutations();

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
          code: metric.code ?? "",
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
        const { name, title, description } = result.data;
        updateMetric({
          metricId: metric.id,
          update: { name, title, description, code: value.code },
        });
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
  const metricSessionId = useMetricLspSession(code);

  return (
    <Drawer showBackdrop={false} onClose={onClose} swapKey="metric">
      {metric ? (
        <Drawer.Header title={entityLabel(metric)} />
      ) : (
        <Drawer.Header
          title="Create a metric"
          description="A function over the simulation state that returns a number to plot on the timeline."
        />
      )}
      <Drawer.Body>
        <MetricFormBody
          form={form}
          metricSessionId={metricSessionId}
          nameError={nameError}
        />
      </Drawer.Body>
      <MetricDrawerFooter
        form={form}
        metricSessionId={metricSessionId}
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

/**
 * The drawer a metric is authored in. With a `metric` it edits that metric
 * and can delete it; without one it creates a metric. A metric that holds an
 * expression is shown as written. A caller that swaps the metric in place
 * keys the drawer on the metric's id.
 */
export const MetricDrawer = ({
  metric,
  onClose,
}: {
  metric?: Metric;
  onClose: () => void;
}) =>
  metric?.expression === undefined ? (
    <TypeScriptMetricDrawer metric={metric} onClose={onClose} />
  ) : (
    <ExpressionMetricDrawer
      metric={metric}
      expression={metric.expression}
      onClose={onClose}
    />
  );
