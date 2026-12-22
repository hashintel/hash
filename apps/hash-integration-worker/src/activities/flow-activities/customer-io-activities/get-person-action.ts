import { isCustomerIoId } from "@local/hash-backend-utils/integrations/customer-io/client";
import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { StatusCode } from "@local/status";

import { runWithCustomerIo } from "./shared/run-with-customer-io.js";

import type { CustomerIoServices } from "./shared/run-with-customer-io.js";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";

type Output = FlowActionStepOutput<"getPerson">;

/**
 * An attribute's value on its line: text as it is, unless it would break onto another line, and anything else as JSON.
 */
const formatValue = (value: unknown) =>
  typeof value === "string" && !/[\r\n]/.test(value)
    ? value
    : JSON.stringify(value);

/**
 * Reads a person from the Customer.io workspace of the user the flow runs as, by their Customer.io ID. A person who
 * doesn't exist succeeds with `found` false and no other output, so that a flow can branch on it.
 */
export const createGetPersonAction =
  (services: CustomerIoServices): FlowActionActivity<"getPerson"> =>
  async ({ inputs }) => {
    const { person, attributes = [] } = getSimplifiedFlowActionInputs({
      inputs,
      actionType: "getPerson",
    });

    const cioId = person.trim();

    if (!isCustomerIoId(cioId)) {
      return {
        code: StatusCode.InvalidArgument,
        message:
          cioId === ""
            ? "The person's Customer.io ID is empty."
            : `"${cioId}" isn't a Customer.io ID: a cio_id is letters and digits.`,
        contents: [],
      };
    }

    const names = [
      ...new Set(attributes.map((name) => name.trim()).filter(Boolean)),
    ];

    return runWithCustomerIo(services, async (client): Promise<Output[]> => {
      const found = await client.getPerson(cioId);

      if (!found) {
        return [
          { outputName: "found", payload: { kind: "Boolean", value: false } },
        ];
      }

      const lines = names.flatMap((name) =>
        Object.hasOwn(found.attributes, name)
          ? [`${name}: ${formatValue(found.attributes[name])}`]
          : [],
      );

      return [
        { outputName: "found", payload: { kind: "Boolean", value: true } },
        ...(found.email === undefined
          ? []
          : [
              {
                outputName: "email" as const,
                payload: { kind: "Text" as const, value: found.email },
              },
            ]),
        ...(found.unsubscribed === undefined
          ? []
          : [
              {
                outputName: "unsubscribed" as const,
                payload: {
                  kind: "Boolean" as const,
                  value: found.unsubscribed,
                },
              },
            ]),
        {
          outputName: "attributes",
          payload: { kind: "Text", value: lines.join("\n") },
        },
      ];
    });
  };
