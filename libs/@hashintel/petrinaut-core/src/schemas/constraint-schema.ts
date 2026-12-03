import { z } from "zod";

import { entityIdSchema } from "../validation/entity-id";

import type { ModelConstraint } from "../types/sdcpn";

export const modelConstraintSchema = z
  .strictObject({
    id: entityIdSchema("constraint").meta({
      description:
        "The constraint's ID, which is also how it is shown. snake_case, 32 characters at most (e.g. `queue_stays_short`). Unique among the entities of the root net.",
    }),
    description: z.string().optional().meta({
      description: "Optional constraint summary shown to users.",
    }),
    expression: z.string().meta({
      description: [
        "A condition in the expression language, over the places, parameters and metrics of the root net by ID.",
        "It compares numbers (`<`, `<=`, `>`, `>=`, `=`, `<>`) and joins conditions with `and`, `or`, `not` and `=>`.",
        "`ALWAYS(condition, from, to)`, `EVENTUALLY(condition, from, to)` and `UNTIL(condition, release, from, to)` read a whole run; the window is optional.",
        "Examples: `Queue.count <= 10`, `ALWAYS(Infected.count < 500, 0, 50)`.",
      ].join(" "),
    }),
    dialect: z.enum(["formula", "fluent"]).optional().meta({
      description:
        "How the expression is written: `formula` (the default) or `fluent`.",
    }),
  })
  .meta({
    description: "A condition the model is meant to keep.",
  }) satisfies z.ZodType<ModelConstraint>;

export type ModelConstraintSchema = typeof modelConstraintSchema;
