import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { validatePeopleLimit } from "@local/hash-isomorphic-utils/flows/person-filter";
import { StatusCode } from "@local/status";

import { runWithCustomerIo } from "./shared/run-with-customer-io.js";

import type { CustomerIoServices } from "./shared/run-with-customer-io.js";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";

/**
 * Searches the Customer.io workspace of the user the flow runs as, and returns the Customer.io IDs of the first people
 * who match, up to the limit.
 */
export const createFindPeopleAction =
  (services: CustomerIoServices): FlowActionActivity<"findPeople"> =>
  async ({ inputs }) => {
    const { filter, limit } = getSimplifiedFlowActionInputs({
      inputs,
      actionType: "findPeople",
    });

    /* A limit from an earlier step isn't checked when the flow is defined. */
    const limitError = validatePeopleLimit(limit);

    if (limitError) {
      return {
        code: StatusCode.InvalidArgument,
        message: limitError,
        contents: [],
      };
    }

    return runWithCustomerIo(
      services,
      async (client): Promise<FlowActionStepOutput<"findPeople">[]> => {
        const { cioIds, hasMore } = await client.searchPeople({
          filter,
          limit,
        });

        return [
          { outputName: "people", payload: { kind: "Text", value: cioIds } },
          {
            outputName: "hasMore",
            payload: { kind: "Boolean", value: hasMore },
          },
        ];
      },
    );
  };
