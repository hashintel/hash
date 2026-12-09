/**
 * The contract of Clay's managed Enrich person routine, a function whose ID in HASH's workspace is
 * `function:t_0tl34l5XaWeQCkjMTvN`. It looks a person up by their email, their LinkedIn URL, or both: the routine
 * requires neither, but a lookup needs at least one.
 *
 * Read from the routine's advertised output schema and from runs that matched a profile with no current job, or
 * found nobody. No run has yet matched a profile with a current job, so how Clay fills in a current role is assumed
 * from the schema (see `selectCurrentRole`).
 */
import { z } from "zod";

/** What Clay knows about a person. Each field is absent if Clay didn't return it, or returned it as another type. */
export type ClayPerson = {
  name?: string;
  /** The title of the person's current role. */
  title?: string;
  /** The tagline the person gives themselves, which may describe an earlier or a hoped-for role. */
  headline?: string;
  linkedInUrl?: string;
  /** The name of the company of the person's current role. */
  companyName?: string;
  /** The domain of the company of the person's current role, such as `hash.ai`. */
  companyDomain?: string;
};

const outputKey = "Enrich person";

const text = z.string().trim().min(1).optional().catch(undefined);

/** A job in the profile's `experience`, `current_experience` or `latest_experience`. */
const roleSchema = z.object({
  title: text,
  company: text,
  company_domain: text,
  start_date: text,
  is_current: z.boolean().optional().catch(undefined),
});

type Role = z.infer<typeof roleSchema>;

const rolesSchema = z
  .array(z.unknown())
  .optional()
  .catch(undefined)
  .transform((entries) =>
    (entries ?? []).flatMap((entry) => {
      const parsed = roleSchema.safeParse(entry);
      return parsed.success ? [parsed.data] : [];
    }),
  );

const enrichPersonOutputSchema = z.object({
  name: text,
  headline: text,
  url: text,
  experience: rolesSchema,
  current_experience: rolesSchema,
  latest_experience: roleSchema.optional().catch(undefined),
});

/** The inputs of one item of an Enrich person run, leaving out an identifier that isn't given. */
export const buildEnrichPersonInputs = ({
  email,
  linkedInUrl,
}: {
  email?: string;
  linkedInUrl?: string;
}) => ({
  ...(email ? { Email: email } : {}),
  ...(linkedInUrl ? { "Professional Profile URL": linkedInUrl } : {}),
});

/**
 * The fields read from a role, for telling apart listings that differ in any of them. Listings are never matched by
 * name alone, as two stints at one company can share a title.
 */
const roleFieldsKey = ({ title, company, company_domain, start_date }: Role) =>
  JSON.stringify([title, company, company_domain, start_date]);

/**
 * The person's current role, whose title, company and domain are then all read from it, or `undefined` if there is no
 * evidence of one, or no way to tell which of several it is.
 *
 * A role counts as current only on evidence that it is:
 * - it is in `current_experience` and isn't marked `is_current: false`;
 * - or it is in `experience` or is the `latest_experience`, and is marked `is_current: true`.
 *
 * So a profile's latest or first job isn't taken to be current, nor is its headline taken as a title. The profile's
 * top-level `title` and `org` aren't read: nothing shows they describe a current role, and they have no domain.
 *
 * Listings that agree on every field read from them are one role. Any other listings are different roles, even when
 * they share a company and title, so that no output mixes fields of two listings. Several roles are told apart by the
 * latest `start_date`, since Clay doesn't promise an order. If any lacks a date, or two share the latest, none is
 * chosen. Roles with no usable employment fields still participate, so an older populated role isn't substituted.
 */
const selectCurrentRole = (
  profile: z.infer<typeof enrichPersonOutputSchema>,
): Role | undefined => {
  const candidates = [
    ...profile.current_experience.filter(
      ({ is_current }) => is_current !== false,
    ),
    ...[...profile.experience, profile.latest_experience].filter(
      (role) => role?.is_current === true,
    ),
  ].filter((role): role is Role => role !== undefined);

  const distinctRoles = [
    ...new Map(candidates.map((role) => [roleFieldsKey(role), role])).values(),
  ];

  if (distinctRoles.length <= 1) {
    return distinctRoles[0];
  }

  const dated = distinctRoles.map((role) => ({
    role,
    startedAt:
      role.start_date === undefined ? NaN : Date.parse(role.start_date),
  }));

  if (dated.some(({ startedAt }) => Number.isNaN(startedAt))) {
    return undefined;
  }

  dated.sort((left, right) => right.startedAt - left.startedAt);

  const [latest, next] = dated;

  return latest && next && latest.startedAt > next.startedAt
    ? latest.role
    : undefined;
};

/**
 * Reads the result of a complete Enrich person item.
 *
 * @returns `null` if Clay found nobody, which it reports as an empty result
 * @throws if the result has any other shape, including a `null` or empty person, which Clay hasn't been seen to
 *   return, so that a changed output isn't mistaken for finding nobody
 */
export const parseEnrichPersonResult = (
  result: Record<string, unknown>,
): ClayPerson | null => {
  if (!(outputKey in result)) {
    if (Object.keys(result).length === 0) {
      return null;
    }

    throw new Error(
      `Clay's Enrich person result has no "${outputKey}" output, only ${Object.keys(
        result,
      )
        .map((key) => `"${key}"`)
        .join(", ")}.`,
    );
  }

  const output = result[outputKey];

  if (typeof output !== "object" || output === null || Array.isArray(output)) {
    throw new Error(
      `Clay's "${outputKey}" output is ${output === null ? "null" : Array.isArray(output) ? "an array" : `a ${typeof output}`}, not an object.`,
    );
  }

  if (Object.keys(output).length === 0) {
    throw new Error(
      `Clay's "${outputKey}" output is empty, which doesn't say whether anyone was found.`,
    );
  }

  // Never throws: every field falls back to `undefined`, or to no roles.
  const profile = enrichPersonOutputSchema.parse(output);

  const role = selectCurrentRole(profile);

  return {
    ...(profile.name !== undefined ? { name: profile.name } : {}),
    ...(role?.title !== undefined ? { title: role.title } : {}),
    ...(profile.headline !== undefined ? { headline: profile.headline } : {}),
    ...(profile.url !== undefined ? { linkedInUrl: profile.url } : {}),
    ...(role?.company !== undefined ? { companyName: role.company } : {}),
    ...(role?.company_domain !== undefined
      ? { companyDomain: role.company_domain }
      : {}),
  };
};
