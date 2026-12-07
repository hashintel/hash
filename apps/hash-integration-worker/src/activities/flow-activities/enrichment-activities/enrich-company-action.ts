import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import { StatusCode } from "@local/status";

import { getFlowContext } from "../shared/get-integration-flow-context.js";
import { createCompanyEnrichment } from "./shared/enrichment-provider.js";
import { runEnrichment } from "./shared/run-enrichment.js";

import type { EnrichmentProviderServices } from "./shared/enrichment-provider.js";
import type { FlowActionActivity } from "@local/hash-backend-utils/flows";
import type { FlowActionStepOutput } from "@local/hash-isomorphic-utils/flows/action-definitions";

type Output = FlowActionStepOutput<"enrichCompany">;

type TextOutput = Extract<Output, { payload: { kind: "Text" } }>;

type NumberOutput = Extract<Output, { payload: { kind: "Number" } }>;

const text = (
  outputName: TextOutput["outputName"],
  value: string | undefined,
): TextOutput[] =>
  value === undefined ? [] : [{ outputName, payload: { kind: "Text", value } }];

const number = (
  outputName: NumberOutput["outputName"],
  value: number | undefined,
): NumberOutput[] =>
  value === undefined
    ? []
    : [{ outputName, payload: { kind: "Number", value } }];

/**
 * Looks a company up by its domain or LinkedIn URL and returns each field found as an output. A company that isn't
 * found succeeds with `found` false and no other output, so that a flow can branch on it.
 *
 * The lookup is paid for by the user the flow runs as, through their connection to the enrichment provider.
 */
export const createEnrichCompanyAction =
  (services: EnrichmentProviderServices): FlowActionActivity<"enrichCompany"> =>
  async ({ inputs }) => {
    const { company } = getSimplifiedFlowActionInputs({
      inputs,
      actionType: "enrichCompany",
    });

    const companyIdentifier = company.trim();

    if (!companyIdentifier) {
      return {
        code: StatusCode.InvalidArgument,
        message: "The company is empty: give its domain or LinkedIn URL.",
        contents: [],
      };
    }

    const { userAuthentication } = await getFlowContext();

    return runEnrichment({
      lookup: createCompanyEnrichment({
        ...services,
        userAccountId: userAuthentication.actorId,
      }),
      input: companyIdentifier,
      toOutputs: (found): Output[] => [
        { outputName: "found", payload: { kind: "Boolean", value: !!found } },
        ...text("name", found?.name),
        ...text("description", found?.description),
        ...text("industry", found?.industry),
        ...text("website", found?.website),
        ...text("domain", found?.domain),
        ...number("employeeCount", found?.employeeCount),
        ...text("size", found?.size),
        ...text("country", found?.country),
        ...number("founded", found?.founded),
      ],
    });
  };
