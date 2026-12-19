import { z } from "zod";

import { entityNameSchema } from "../validation/entity-name";
import { titleSchema } from "../validation/title";
import { idSchema } from "./entity-schemas";

import type { Metric } from "../types/sdcpn";

const metricFields = {
  id: idSchema,
  name: entityNameSchema("metric").meta({
    description:
      "PascalCase name of the metric (e.g. InfectedShare), unique in the document and at most 32 characters. Put free text for readers in `title`.",
  }),
  title: titleSchema,
  description: z.string().optional().meta({
    description: "Optional metric summary shown to users.",
  }),
};

/** What every metric has, whatever it is written in. */
export const metricFieldsSchema = z.strictObject(metricFields);

/** The formula of a metric, as text of the expression language. */
export const metricExpressionSchema = z.string().meta({
  description:
    "What the metric computes: one formula of the expression language over the places, parameters and other metrics of the net, giving one number at an instant of a run. Empty until one is written.",
});

export const metricSchema = z
  .union([
    z.strictObject({ ...metricFields, expression: metricExpressionSchema }),
    z.strictObject({
      ...metricFields,
      code: z.string().meta({
        description:
          "A TypeScript function body with `state` and `parameters` in scope that returns a finite number: the metric of a net written before metrics were expressions. It runs, and the editor shows it without letting it be edited.",
      }),
    }),
  ])
  .meta({
    description:
      "A simulation metric plotted over time, written as `expression`.",
  }) satisfies z.ZodType<Metric>;

export type MetricSchema = typeof metricSchema;
