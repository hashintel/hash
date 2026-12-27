import { getSimplifiedFlowActionInputs } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  transformText,
  validateTextTransform,
} from "@local/hash-isomorphic-utils/flows/text-transform";
import { StatusCode } from "@local/status";

import type { FlowActionActivity } from "@local/hash-backend-utils/flows";

export const transformTextAction: FlowActionActivity<"transformText"> = ({
  inputs,
}) => {
  const { text, transform } = getSimplifiedFlowActionInputs({
    inputs,
    actionType: "transformText",
  });

  const transformError = validateTextTransform(transform);

  if (transformError) {
    return Promise.resolve({
      code: StatusCode.InvalidArgument,
      message: transformError,
      contents: [],
    });
  }

  const result = transformText(text, transform);

  /* Without a result, `result` is missing: steps that read it with `whenMissing: "skip"` are skipped. */
  if (result === undefined) {
    return Promise.resolve({
      code: StatusCode.Ok,
      message:
        transform.operation === "extractEmailDomain"
          ? "The text isn't one email address, so it has no domain"
          : "The result is empty",
      contents: [{ outputs: [] }],
    });
  }

  return Promise.resolve({
    code: StatusCode.Ok,
    /* Without the result, which can be as long as the text. */
    message: "Transformed the text",
    contents: [
      {
        outputs: [
          { outputName: "result", payload: { kind: "Text", value: result } },
        ],
      },
    ],
  });
};
