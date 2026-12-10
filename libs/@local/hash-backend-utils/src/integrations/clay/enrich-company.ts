/**
 * The contract of Clay's managed Enrich Company routine, a function whose ID in HASH's workspace is
 * `function:t_0tl34l4vNGV6s6b3bUB`. It looks a company up by its domain or LinkedIn URL.
 */
import { z } from "zod";

import { readRoutineOutput } from "./shared/read-routine-output.js";

/** What Clay knows about a company. Each field is absent if Clay didn't return it, or returned it as another type. */
export type ClayCompany = {
  name?: string;
  description?: string;
  industry?: string;
  website?: string;
  domain?: string;
  employeeCount?: number;
  /** A range such as `11-50 employees`. */
  size?: string;
  /** An ISO 3166-1 alpha-2 code such as `GB`. */
  country?: string;
  /** The year the company was founded. */
  founded?: number;
};

const outputKey = "Enrich Company";

const text = z.string().trim().min(1).optional().catch(undefined);

const enrichCompanyOutputSchema = z.object({
  name: text,
  description: text,
  industry: text,
  website: text,
  domain: text,
  employee_count: z.number().int().nonnegative().optional().catch(undefined),
  size: text,
  country: text,
  // Returned as a number, though the routine's schema advertises a string.
  founded: z
    .union([
      z.number().int().positive(),
      z
        .string()
        .trim()
        .regex(/^[1-9]\d{3}$/)
        .transform(Number),
    ])
    .optional()
    .catch(undefined),
});

/** The inputs of one item of an Enrich Company run. */
export const buildEnrichCompanyInputs = (
  /** A company's domain, such as `hash.ai`, or its LinkedIn URL, which Clay matches more accurately. */
  companyIdentifier: string,
) => ({ "Company Identifier": companyIdentifier });

/**
 * Reads the result of a complete Enrich Company item.
 *
 * @returns `null` if Clay found no company, which it reports as an empty result
 * @throws if the result has any other shape, including a `null` or empty company, which Clay hasn't been seen to
 *   return, so that a changed output isn't mistaken for finding no company
 */
export const parseEnrichCompanyResult = (
  result: Record<string, unknown>,
): ClayCompany | null => {
  const output = readRoutineOutput(result, outputKey);

  if (output === null) {
    return null;
  }

  // Never throws: every field falls back to `undefined`.
  const parsed = enrichCompanyOutputSchema.parse(output);

  return {
    ...(parsed.name !== undefined ? { name: parsed.name } : {}),
    ...(parsed.description !== undefined
      ? { description: parsed.description }
      : {}),
    ...(parsed.industry !== undefined ? { industry: parsed.industry } : {}),
    ...(parsed.website !== undefined ? { website: parsed.website } : {}),
    ...(parsed.domain !== undefined ? { domain: parsed.domain } : {}),
    ...(parsed.employee_count !== undefined
      ? { employeeCount: parsed.employee_count }
      : {}),
    ...(parsed.size !== undefined ? { size: parsed.size } : {}),
    ...(parsed.country !== undefined ? { country: parsed.country } : {}),
    ...(parsed.founded !== undefined ? { founded: parsed.founded } : {}),
  };
};
