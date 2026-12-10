import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { noPersonIdentifierMessage } from "@local/hash-isomorphic-utils/flows/enrich-person";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-integration-flow-context.js";
import { createPersonEnrichment } from "./shared/enrichment-provider.js";
import { runEnrichment } from "./shared/run-enrichment.js";

import type {
  EnrichmentProviderServices,
  PersonIdentifiers,
} from "./shared/enrichment-provider.js";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";

type Output = FlowActionStepOutput<"enrichPerson">;

type TextOutput = Extract<Output, { payload: { kind: "Text" } }>;

const text = (
  outputName: TextOutput["outputName"],
  value: string | undefined,
): TextOutput[] =>
  value === undefined ? [] : [{ outputName, payload: { kind: "Text", value } }];

/** A value the flow gave, without surrounding space, or `undefined` if it gave none or only space. */
const given = (value: string | undefined) => {
  const trimmed = value?.trim();
  return trimmed === "" ? undefined : trimmed;
};

/**
 * Looks a person up by their email, their LinkedIn URL, or both, and returns each field found as an output. A person
 * who isn't found succeeds with `found` false and no other output, so that a flow can branch on it.
 *
 * The lookup is paid for by the user the flow runs as, through their connection to the enrichment provider.
 */
export const createEnrichPersonAction =
  (services: EnrichmentProviderServices): FlowActionActivity<"enrichPerson"> =>
  async ({ inputs }) => {
    const { email, linkedInUrl } = getSimplifiedFlowActionInputs({
      inputs,
      actionType: "enrichPerson",
    });

    const identifiers: PersonIdentifiers = {
      email: given(email),
      linkedInUrl: given(linkedInUrl),
    };

    /* A flow's definition can connect an identifier that is missing or empty once it runs. */
    if (!identifiers.email && !identifiers.linkedInUrl) {
      return {
        code: StatusCode.InvalidArgument,
        message: `The email and LinkedIn URL are both empty. ${noPersonIdentifierMessage}`,
        contents: [],
      };
    }

    return runEnrichment({
      lookup: createPersonEnrichment({
        ...services,
        getUserAccountId: async () =>
          (await getFlowContext()).userAuthentication.actorId,
      }),
      input: identifiers,
      toOutputs: (found): Output[] => [
        { outputName: "found", payload: { kind: "Boolean", value: !!found } },
        ...text("name", found?.name),
        ...text("title", found?.title),
        ...text("headline", found?.headline),
        ...text("linkedInUrl", found?.linkedInUrl),
        ...text("companyName", found?.companyName),
        ...text("companyDomain", found?.companyDomain),
      ],
    });
  };
