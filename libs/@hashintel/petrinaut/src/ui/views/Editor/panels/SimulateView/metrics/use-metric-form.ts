import { useForm } from "@tanstack/react-form";

import { readMetricExpression, type Metric } from "@hashintel/petrinaut-core";

interface MetricFormState {
  name: string;
  /** Empty for a metric without a title. */
  title: string;
  description: string;
  code: string;
}

export const emptyMetricFormState: MetricFormState = {
  name: "",
  title: "",
  description: "",
  code: "",
};

/** The metric the form describes, under the given id. */
export const buildMetricFromFormState = (
  state: MetricFormState,
  id: string,
): Metric => ({
  id,
  name: state.name.trim(),
  title: state.title.trim() || undefined,
  description: state.description.trim() || undefined,
  code: state.code,
});

/**
 * A metric with nothing written computes nothing. Code that holds an
 * expression is judged by its text: the lines around it are never empty.
 */
const validateMetricCode = (code: string): string | undefined =>
  (readMetricExpression(code) ?? code).trim() === ""
    ? "The metric needs an expression."
    : undefined;

export const useMetricForm = (
  defaultValues: MetricFormState,
  onSubmit: (
    values: MetricFormState,
    /** Puts the form back to its default values. */
    reset: () => void,
  ) => void,
  options: {
    /** Why a text cannot be the metric's name, or `undefined` when it can. */
    nameError: (name: string) => string | undefined;
    /** Compiles the submitted metric; editor diagnostics may lag a keystroke. */
    validateOnSubmit: (value: MetricFormState) => Promise<string | undefined>;
  },
) => {
  const validate = ({ value }: { value: MetricFormState }) =>
    options.nameError(value.name) ?? validateMetricCode(value.code);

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
