import { z } from "zod";

import { entityNameSchema } from "../validation/entity-name";
import { titleSchema } from "../validation/title";
import { idSchema } from "./entity-schemas";

import type { ModelConstraint } from "../types/sdcpn";

export const modelConstraintSchema = z
  .strictObject({
    id: idSchema,
    name: entityNameSchema("constraint").meta({
      description:
        "PascalCase name of the constraint (e.g. `QueueStaysShort`), unique in the document and at most 32 characters. Put free text for readers in `title`.",
    }),
    title: titleSchema,
    description: z.string().optional().meta({
      description: "Optional constraint summary shown to users.",
    }),
    expression: z.string().meta({
      description: [
        "A condition in the expression language, over the places, parameters and metrics of the root net by name.",
        "It compares numbers (`<`, `<=`, `>`, `>=`, `=`, `<>`) and joins conditions with `and`, `or` and `not`.",
        "`ALWAYS[from, to](condition)` and `EVENTUALLY[from, to](condition)` read a whole run; the window in square brackets is optional.",
        "Examples: `Queue <= 10`, `ALWAYS[0, 50](Infected < 500)`.",
      ].join(" "),
    }),
  })
  .meta({
    description: "A condition the model is meant to keep.",
  }) satisfies z.ZodType<ModelConstraint>;

export type ModelConstraintSchema = typeof modelConstraintSchema;
