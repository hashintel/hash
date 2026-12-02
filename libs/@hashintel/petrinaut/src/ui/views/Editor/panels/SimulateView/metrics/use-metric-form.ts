import { useForm } from "@tanstack/react-form";

import type { Metric } from "@hashintel/petrinaut-core";

interface MetricFormState {
  id: string;
  description: string;
  code: string;
}

export const emptyMetricFormState: MetricFormState = {
  id: "",
  description: "",
  code: "",
};

/** The metric the form describes. */
export const buildMetricFromFormState = (state: MetricFormState): Metric => ({
  id: state.id.trim(),
  description: state.description.trim() || undefined,
  code: state.code,
});

/** A metric with nothing written computes nothing. */
const validateMetricCode = (code: string): string | undefined =>
  code.trim() === "" ? "The metric needs an expression." : undefined;

export const useMetricForm = (
  defaultValues: MetricFormState,
  onSubmit: (
    values: MetricFormState,
    /** Puts the form back to its default values. */
    reset: () => void,
  ) => void,
  options: {
    /** Why the draft cannot be the metric's id, or undefined when it can. */
    validateId: (draft: string) => string | undefined;
    /** Compiles the submitted metric; editor diagnostics may lag a keystroke. */
    validateOnSubmit: (value: MetricFormState) => Promise<string | undefined>;
  },
) => {
  const validate = ({ value }: { value: MetricFormState }) =>
    options.validateId(value.id) ?? validateMetricCode(value.code);

  return useForm({
    defaultValues,
    onSubmit: ({ value, formApi }) => onSubmit(value, () => formApi.reset()),
    validators: {
      onChange: validate,
      onSubmit: validate,
      onSubmitAsync: async ({ value }) => await options.validateOnSubmit(value),
    },
  });
};

export type MetricFormInstance = ReturnType<typeof useMetricForm>;
