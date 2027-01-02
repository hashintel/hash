/** Petrinaut AI's `showTour` tool, which offers the user a tour of the net. */
import { z } from "zod";

export const showTourToolName = "showTour";

export const showTourInputSchema = z
  .object({
    title: z
      .string()
      .min(1)
      .describe("What the tour explains, in a few words."),
    steps: z
      .array(
        z.object({
          text: z
            .string()
            .min(1)
            .describe("One or two short sentences, without Markdown."),
          items: z
            .array(
              z.object({
                type: z.enum([
                  "place",
                  "transition",
                  "arc",
                  "componentInstance",
                  "parameter",
                  "type",
                  "differentialEquation",
                  "metric",
                  "constraint",
                ]),
                id: z.string(),
              }),
            )
            .describe(
              "The objects the text is about, by the ids of the main net. Leave empty for a step about the whole net. The net lists arcs without ids: write `$A_<from>___<to>`, where a transition is its id, a place is `place:<id>`, and a port is `componentPort:<instance id>:<port place id>`.",
            ),
          gesture: z
            .enum(["point", "surround", "trace"])
            .optional()
            .describe(
              "How to point at the items: `point` at the first one, `surround` them with one line, or `trace` through them in order, as tokens flow. Defaults to `point`.",
            ),
        }),
      )
      .min(1)
      .max(12),
  })
  .describe(
    "Offer the user a tour of the net: steps that each show a short text beside the objects it is about, on the canvas. The user starts it from a card in the chat.",
  );

export type ShowTourInput = z.infer<typeof showTourInputSchema>;

export const showTourTool = {
  description: showTourInputSchema.description,
  inputSchema: showTourInputSchema,
};
