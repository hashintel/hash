import { defaultDirectiveFormatter } from "@assistant-ui/core";
import { expect, test } from "vitest";

import { messageReferences } from "./message-references";

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const otherQueueId = "4f0c7c9e-0000-4000-8000-00000000a002";
const entityId =
  "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";

test("reads net element and entity references the composer's formatter writes", () => {
  const place = defaultDirectiveFormatter.serialize({
    type: "place",
    id: queueId,
    label: "Queue",
  });
  const entity = defaultDirectiveFormatter.serialize({
    type: "entity",
    id: entityId,
    label: "Acme Ltd",
  });
  expect(place).toBe(`:place[Queue]{name=${queueId}}`);
  expect(
    messageReferences(`How long do tokens wait in ${place} for ${entity}?`),
  ).toEqual([
    { type: "place", id: queueId, label: "Queue" },
    { type: "entity", id: entityId, label: "Acme Ltd" },
  ]);
});

test("reads a label the formatter had to quote", () => {
  const item = { type: "transition", id: queueId, label: 'Serve [fast] "now"' };
  const written = defaultDirectiveFormatter.serialize(item);
  expect(written).toBe(
    `:transition{label=${JSON.stringify(item.label)} name=${JSON.stringify(queueId)}}`,
  );
  expect(messageReferences(`Speed up ${written}.`)).toEqual([item]);
});

test("keeps references that share only a label apart, and lists a repeat once", () => {
  const first = `:place[Queue]{name=${queueId}}`;
  const second = `:place[Queue]{name=${otherQueueId}}`;
  expect(messageReferences(`${first} or ${second}? I mean ${first}.`)).toEqual([
    { type: "place", id: queueId, label: "Queue" },
    { type: "place", id: otherQueueId, label: "Queue" },
  ]);
});

test("names nothing for plain text, unknown directive types or ordinary punctuation", () => {
  expect(messageReferences("Plain words: $Queue, #Acme, [Queue]{x}")).toEqual(
    [],
  );
  expect(messageReferences(":user[Lu]{name=lu} and :command[run]")).toEqual([]);
});

test("reads typed directive syntax without an id as a reference whose id is its label", () => {
  // The installed formatter omits `{name=…}` when id equals label, so it
  // cannot tell typed syntax from such a reference the composer wrote.
  expect(messageReferences("What is :place[Queue] for?")).toEqual([
    { type: "place", id: "Queue", label: "Queue" },
  ]);
});
