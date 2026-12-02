import { z } from "zod";

import { displayNameSchema } from "../validation/display-name";
import { idSchema } from "./entity-schemas";

import type { ModelConstraint } from "../types/sdcpn";

export const modelConstraintSchema = z
  .strictObject({
    id: idSchema,
    name: displayNameSchema.meta({
      description: "Human-readable constraint name.",
    }),
    description: z.string().optional().meta({
      description: "Optional constraint summary shown to users.",
    }),
    expression: z.string().meta({
      description: [
        "A condition in the expression language, over the places, parameters and metrics of the root net by name.",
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
