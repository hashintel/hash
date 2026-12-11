import type { ActionStepCheck } from "./types.js";

/** The characters of a name before the `@` that need no quoting, and dot-separated labels with a top-level domain. */
const localAtom = "[a-z0-9!#$%&'*+/=?^_`{|}~-]+";
const domainLabel = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";
const emailAddressPattern = new RegExp(
  `^${localAtom}(?:\\.${localAtom})*@${domainLabel}(?:\\.${domainLabel})+$`,
  "i",
);

/** The longest address a mail server accepts. */
const maxEmailAddressLength = 254;

/**
 * Checks that a value is one bare email address, such as `ada@example.com`: not a list of them, and without a
 * display name, angle brackets or spaces, so that a value can't add a recipient or a header to an email.
 */
export const validateEmailAddress = (address: string): string | undefined =>
  address.length <= maxEmailAddressLength && emailAddressPattern.test(address)
    ? undefined
    : `"${address}" isn't a single email address, such as ada@example.com.`;

/** Checks the typed addresses of a Send email step when the flow is defined. A blank Reply-to counts as not given. */
export const checkSendEmailStep: ActionStepCheck = ({ step, report }) => {
  for (const inputName of ["to", "replyTo"] as const) {
    const source = step.inputs[inputName];

    /* An address of another shape is reported as an incompatible connection. */
    if (
      source?.kind !== "constant" ||
      source.payload.kind !== "Text" ||
      typeof source.payload.value !== "string"
    ) {
      continue;
    }

    const address = source.payload.value.trim();

    if (inputName === "replyTo" && !address) {
      continue;
    }

    const error = validateEmailAddress(address);

    if (error) {
      report(inputName, error);
    }
  }
};
