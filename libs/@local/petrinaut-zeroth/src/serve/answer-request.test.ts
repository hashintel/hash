import { expect, test } from "vitest";

import { sirModel } from "@hashintel/petrinaut-core/examples";

import { answerZerothRequest, describeZerothAnswer } from "./answer-request";

test("a net is answered with its Zeroth file", () => {
  const response = answerZerothRequest({
    kind: "compile",
    net: sirModel.petriNetDefinition,
  });

  expect(response).toMatchObject({
    ok: true,
    kind: "compile",
    file: { name: "net.py", issues: [] },
  });
});

test.each([
  ["no object", "net"],
  ["no transitions", { places: [] }],
  [
    "a place without a name",
    {
      places: [{ id: "a" }],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
  ],
])("a net with %s is refused with a message", (_name, net) => {
  expect(answerZerothRequest({ kind: "compile", net })).toEqual({
    ok: false,
    message: "The Zeroth CLI was not sent a net.",
  });
});

test("a net the compiler cannot read is refused with the reason, not thrown", () => {
  const response = answerZerothRequest({
    kind: "compile",
    net: {
      places: [{ id: "a", name: "A", colorId: null }],
      transitions: [
        {
          id: "t",
          name: "T",
          lambdaType: "stochastic",
          lambdaCode: "return 1;",
          inputArcs: [null],
          outputArcs: [],
        },
      ],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
  });

  expect(response.ok).toBe(false);
  expect(response).toMatchObject({
    message: expect.stringContaining("The Zeroth CLI could not read the net."),
  });
});

test("an answer is described in one line for the terminal", () => {
  const file = { name: "net.py", text: "a = 1\nb = 2\n", issues: [] };
  const issue = { subject: "Place A", message: "It is not in the file." };

  expect(describeZerothAnswer({ ok: true, kind: "compile", file })).toBe(
    "wrote net.py: 2 lines, the whole net",
  );
  expect(
    describeZerothAnswer({
      ok: true,
      kind: "compile",
      file: { ...file, issues: [issue] },
    }),
  ).toBe("wrote net.py: 2 lines, 1 part of the net left out");
  expect(describeZerothAnswer({ ok: false, message: "No net." })).toBe(
    "refused a request: No net.",
  );
});
