import { Context } from "@temporalio/activity";

import { isCustomerIoId } from "@local/hash-backend-utils/integrations/customer-io/client";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  getOversizedPersonAttributes,
  maxPersonAttributeValueBytes,
  validatePersonAttributeName,
} from "@local/hash-isomorphic-utils/flows/person-attributes";
import { StatusCode } from "@local/status";

import { runWithCustomerIo } from "./shared/run-with-customer-io.js";

import type { CustomerIoServices } from "./shared/run-with-customer-io.js";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";
import type { PersonAttributes } from "@local/hash-isomorphic-utils/flows/person-attributes";
import type { Status } from "@local/status";

const invalid = (message: string): Status<never> => ({
  code: StatusCode.InvalidArgument,
  message,
  contents: [],
});

/**
 * Saves attributes to a person in the Customer.io workspace of the user the flow runs as, by their Customer.io ID, and
 * stamps a field with the time if the step names one. Empty text is left out, as Customer.io would delete the attribute,
 * and so is anything missing, which the step left out when it built its attributes. If nothing is left to save, nothing
 * is sent.
 *
 * The time is when the activity was first scheduled, so a retry sends the same stamp and `_timestamp`, and Customer.io
 * keeps what the first attempt saved.
 */
export const createUpdatePersonAction =
  (services: CustomerIoServices): FlowActionActivity<"updatePerson"> =>
  async ({ inputs }) => {
    const {
      person,
      attributes = {},
      stamp,
    } = getSimplifiedFlowActionInputs({
      inputs,
      actionType: "updatePerson",
    });

    const cioId = person.trim();

    if (!isCustomerIoId(cioId)) {
      return invalid(
        cioId === ""
          ? "The person's Customer.io ID is empty."
          : `"${cioId}" isn't a Customer.io ID: a cio_id is letters and digits.`,
      );
    }

    /* Checked again here, as the definition's checks can be bypassed. */
    for (const name of [
      ...Object.keys(attributes),
      ...(stamp ? [stamp] : []),
    ]) {
      const problem = validatePersonAttributeName(name);

      if (problem) {
        return invalid(problem);
      }
    }

    if (stamp && Object.hasOwn(attributes, stamp)) {
      return invalid(
        `"${stamp}" is also saved as an attribute: stamp another field, or remove the attribute.`,
      );
    }

    const saved: PersonAttributes = Object.fromEntries(
      Object.entries(attributes).filter(
        (entry): entry is [string, PersonAttributes[string]] =>
          entry[1] != null && entry[1] !== "",
      ),
    );

    const oversized = getOversizedPersonAttributes(saved);

    if (oversized.length > 0) {
      return invalid(
        `Nothing was saved, as ${oversized.map((name) => `"${name}"`).join(", ")} ${oversized.length === 1 ? "is" : "are"} longer than Customer.io's ${maxPersonAttributeValueBytes.toLocaleString("en")} bytes.`,
      );
    }

    const outputs: FlowActionStepOutput<"updatePerson">[] = [
      { outputName: "person", payload: { kind: "Text", value: cioId } },
    ];
    if (!stamp && Object.keys(saved).length === 0) {
      return { code: StatusCode.Ok, contents: [{ outputs }] };
    }

    const context = Context.current();
    const timestamp = Math.floor(context.info.scheduledTimestampMs / 1_000);

    if (stamp) {
      saved[stamp] = timestamp;
    }

    context.heartbeat();
    const heartbeat = setInterval(() => context.heartbeat(), 2_000);
    try {
      const result = await runWithCustomerIo(
        services,
        async (client) => {
          await client.updatePerson({ cioId, attributes: saved, timestamp });
          return outputs;
        },
        context.cancellationSignal,
      );
      context.cancellationSignal.throwIfAborted();
      if (result.code === StatusCode.Unavailable) {
        throw new Error(result.message);
      }
      return result;
    } finally {
      clearInterval(heartbeat);
    }
  };
