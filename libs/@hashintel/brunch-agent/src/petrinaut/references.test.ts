import { expect, test } from "vitest";

import { parseReferences } from "./references";

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const entityId =
  "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";

test("reads references from untrusted context, and an invalid list as none", () => {
  const references = [
    { type: "place", id: queueId, label: "Queue" },
    { type: "entity", id: entityId, label: "Acme Ltd" },
  ];
  expect(parseReferences(references)).toEqual(references);
  expect(parseReferences(undefined)).toEqual([]);
  expect(
    parseReferences([...references, { type: "user", id: "lu", label: "Lu" }]),
  ).toEqual([]);
  expect(parseReferences([{ type: "place", id: "", label: "Queue" }])).toEqual(
    [],
  );
  expect(
    parseReferences([{ type: "place", id: queueId, label: "Queue", url: "x" }]),
  ).toEqual([{ type: "place", id: queueId, label: "Queue" }]);
});
