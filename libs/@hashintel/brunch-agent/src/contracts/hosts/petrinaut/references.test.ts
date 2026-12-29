import { describe, expect, test } from "vitest";

import {
  boundDirectiveLabel,
  decodeTypeElementDirectiveId,
  directiveLabelMaxLength,
  messageReferences,
  parseReferences,
  readableReferenceText,
  referenceDirectiveFormatter,
  typeElementDirectiveId,
} from "./references";

import type { TriggerItem } from "@assistant-ui/core";

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const otherQueueId = "4f0c7c9e-0000-4000-8000-00000000a002";
const entityId =
  "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";

describe("parseReferences", () => {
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
    expect(
      parseReferences([{ type: "place", id: "", label: "Queue" }]),
    ).toEqual([]);
    expect(
      parseReferences([
        { type: "place", id: queueId, label: "Queue", url: "x" },
      ]),
    ).toEqual([{ type: "place", id: queueId, label: "Queue" }]);
  });

  test("keeps a type element's owning type, and refuses one anywhere else or empty", () => {
    const qualified = {
      type: "typeElement",
      id: "active",
      label: "Active",
      typeId: "type-customer",
    };
    const unqualified = { type: "typeElement", id: "active", label: "Active" };
    expect(parseReferences([qualified, unqualified])).toEqual([
      qualified,
      unqualified,
    ]);
    expect(
      parseReferences([
        { type: "place", id: queueId, label: "Queue", typeId: "type-customer" },
      ]),
    ).toEqual([]);
    expect(parseReferences([{ ...qualified, typeId: "" }])).toEqual([]);
    expect(parseReferences([{ ...qualified, typeId: 7 }])).toEqual([]);
  });
});

describe("boundDirectiveLabel", () => {
  test("keeps a label up to the directive's limit and cuts a longer one with an ellipsis", () => {
    const atLimit = "a".repeat(directiveLabelMaxLength);
    expect(boundDirectiveLabel(atLimit)).toBe(atLimit);
    const bounded = boundDirectiveLabel(`${atLimit}b`);
    expect(bounded).toHaveLength(directiveLabelMaxLength);
    expect(bounded).toBe(`${"a".repeat(directiveLabelMaxLength - 1)}…`);
  });

  test("never cuts inside a surrogate pair", () => {
    const astral = "😀";
    const pairAtCut = `${"a".repeat(directiveLabelMaxLength - 2)}${astral}tail`;
    expect(boundDirectiveLabel(pairAtCut)).toBe(
      `${"a".repeat(directiveLabelMaxLength - 2)}…`,
    );
    const pairBeforeCut = `${"a".repeat(directiveLabelMaxLength - 3)}${astral}tail`;
    const bounded = boundDirectiveLabel(pairBeforeCut);
    expect(bounded).toBe(
      `${"a".repeat(directiveLabelMaxLength - 3)}${astral}…`,
    );
    expect(bounded).toHaveLength(directiveLabelMaxLength);
    expect(bounded.isWellFormed()).toBe(true);
  });

  test("turns runs of control characters and line breaks into single spaces", () => {
    expect(boundDirectiveLabel("Queue\r\nlength\tnow")).toBe(
      "Queue length now",
    );
  });
});

describe("type element directive ids", () => {
  test("encode a type's id and an element's id and decode them back", () => {
    expect(typeElementDirectiveId("type-customer", "active")).toBe(
      "q:type-customer:active",
    );
    expect(
      decodeTypeElementDirectiveId(typeElementDirectiveId("a:b", "c d:e")),
    ).toEqual({ typeId: "a:b", id: "c d:e" });
    expect(decodeTypeElementDirectiveId("active")).toEqual({ id: "active" });
    expect(decodeTypeElementDirectiveId("u:q:x:y")).toEqual({ id: "q:x:y" });
  });
});

describe("referenceDirectiveFormatter", () => {
  const roundTrip = (item: TriggerItem) =>
    referenceDirectiveFormatter.parse(
      referenceDirectiveFormatter.serialize(item),
    );

  test("writes a type element with its owning type and reads the same id back", () => {
    const item = {
      type: "typeElement",
      id: typeElementDirectiveId("type-order", "active"),
      label: "Active",
    };
    expect(referenceDirectiveFormatter.serialize(item)).toBe(
      ":typeElement[Active]{name=active type=type-order}",
    );
    expect(roundTrip(item)).toEqual([{ kind: "mention", ...item }]);
  });

  test("quotes a type element whose ids are not plain, and reads it back", () => {
    const item = {
      type: "typeElement",
      id: typeElementDirectiveId("type order", "is}active"),
      label: "Active [now]",
    };
    expect(referenceDirectiveFormatter.serialize(item)).toBe(
      String.raw`:typeElement{label="Active [now\u005d" name="is}active" type="type order"}`,
    );
    expect(roundTrip(item)).toEqual([{ kind: "mention", ...item }]);
  });

  test("quotes a label holding only an opening bracket, and reads it back", () => {
    const item = { type: "place", id: queueId, label: "Step [1" };
    expect(referenceDirectiveFormatter.serialize(item)).toBe(
      `:place{label="Step [1" name="${queueId}"}`,
    );
    expect(roundTrip(item)).toEqual([{ kind: "mention", ...item }]);
  });

  test("leaves an unclosed bracket as text and reads the directive after it", () => {
    const text = `:place[see :entity[Acme]{name=${entityId}}`;
    expect(referenceDirectiveFormatter.parse(text)).toEqual([
      { kind: "text", text: ":place[see " },
      { kind: "mention", type: "entity", label: "Acme", id: entityId },
    ]);
    expect(messageReferences(text)).toEqual([
      { type: "entity", id: entityId, label: "Acme" },
    ]);
  });

  test("reads a type element written without its type as unqualified", () => {
    expect(
      referenceDirectiveFormatter.parse(
        "See :typeElement[Active]{name=active}",
      ),
    ).toEqual([
      { kind: "text", text: "See " },
      { kind: "mention", type: "typeElement", label: "Active", id: "active" },
    ]);
  });

  test("never reads a hand-typed qualified-looking id as qualified without a type", () => {
    const [segment] = referenceDirectiveFormatter.parse(
      ":typeElement[Active]{name=q:x:y}",
    );
    expect(segment).toEqual({
      kind: "mention",
      type: "typeElement",
      label: "Active",
      id: "u:q:x:y",
    });
    expect(
      decodeTypeElementDirectiveId(
        segment?.kind === "mention" ? segment.id : "",
      ),
    ).toEqual({ id: "q:x:y" });
    expect(
      roundTrip({ type: "typeElement", id: "u:q:x:y", label: "Active" }),
    ).toEqual([segment]);
  });

  test("leaves a type attribute on any other kind as text", () => {
    expect(
      referenceDirectiveFormatter.parse(
        "a :place[Queue]{name=queue type=x} b :place[Queue]",
      ),
    ).toEqual([
      { kind: "text", text: "a :place[Queue]{name=queue type=x} b " },
      { kind: "mention", type: "place", label: "Queue", id: "Queue" },
    ]);
  });

  test("keeps the default syntax for other kinds", () => {
    expect(
      referenceDirectiveFormatter.serialize({
        type: "place",
        id: "Queue",
        label: "Queue",
      }),
    ).toBe(":place[Queue]");
    expect(
      referenceDirectiveFormatter.serialize({
        type: "entity",
        id: entityId,
        label: "Acme Ltd",
      }),
    ).toBe(`:entity[Acme Ltd]{name=${entityId}}`);
    expect(roundTrip({ type: "place", id: "a b", label: "Queue" })).toEqual([
      { kind: "mention", type: "place", id: "a b", label: "Queue" },
    ]);
  });

  test("reads back an id and a type id longer than a label's bound, whole", () => {
    const longId = "i".repeat(directiveLabelMaxLength + 1);
    const longTypeId = "t".repeat(directiveLabelMaxLength + 1);
    for (const item of [
      { type: "entity", id: longId, label: "Acme Ltd" },
      {
        type: "typeElement",
        id: typeElementDirectiveId(longTypeId, "active"),
        label: "Active",
      },
      {
        type: "typeElement",
        id: typeElementDirectiveId("type-order", longId),
        label: "Active",
      },
    ]) {
      expect(referenceDirectiveFormatter.serialize(item)).toMatch(
        /^:\w+\{label=/u,
      );
      expect(roundTrip(item)).toEqual([{ kind: "mention", ...item }]);
    }
  });

  test("bounds a long or multi-line label so the directive still reads, keeping its full ids", () => {
    const longLabel = `${"Long ".repeat(205)}title`;
    expect(longLabel.length).toBeGreaterThan(directiveLabelMaxLength);
    const qualified = typeElementDirectiveId("type-order", "active");
    for (const [type, id] of [
      ["typeElement", qualified],
      ["place", queueId],
    ] as const) {
      for (const label of [longLabel, `${longLabel}]`, "Line\nbreak"]) {
        const segments = roundTrip({ type, id, label });
        expect(segments).toEqual([
          { kind: "mention", type, id, label: boundDirectiveLabel(label) },
        ]);
      }
    }
  });
});

describe("readableReferenceText", () => {
  test("reads each reference as its label and leaves everything else as written", () => {
    expect(
      readableReferenceText(
        `Is :place[Queue]{name=${queueId}} full?\nAsk :user[Lu]{name=lu} [now]`,
      ),
    ).toBe("Is Queue full?\nAsk :user[Lu]{name=lu} [now]");
  });

  test("keeps the exact spelling of text whose directives are all of unrecognised kinds", () => {
    for (const text of [
      ':other{label="abc" name="id"}',
      ":other[abc]{name=abc}",
      'Ask :other{label="abc" name="id"} or :other[abc]{name=abc}.',
    ]) {
      expect(readableReferenceText(text)).toBe(text);
    }
    expect(readableReferenceText(`:entity[Acme Ltd]{name=${entityId}}`)).toBe(
      "Acme Ltd",
    );
  });
});

describe("messageReferences", () => {
  test("reads net element and entity references the composer's formatter writes", () => {
    const place = referenceDirectiveFormatter.serialize({
      type: "place",
      id: queueId,
      label: "Queue",
    });
    const entity = referenceDirectiveFormatter.serialize({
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
    const item = {
      type: "transition",
      id: queueId,
      label: 'Serve [fast] "now"',
    };
    const written = referenceDirectiveFormatter.serialize(item);
    expect(written).toBe(
      String.raw`:transition{label="Serve [fast\u005d \"now\"" name="${queueId}"}`,
    );
    expect(messageReferences(`Speed up ${written}.`)).toEqual([item]);
  });

  test("an unclosed bracket stays text and never consumes the quoted reference after it", () => {
    const entity = { type: "entity", id: entityId, label: "Acme ] West" };
    const text = `:place[see ${referenceDirectiveFormatter.serialize(entity)}`;
    expect(referenceDirectiveFormatter.parse(text)).toEqual([
      { kind: "text", text: ":place[see " },
      { kind: "mention", ...entity },
    ]);
    expect(messageReferences(text)).toEqual([entity]);
    expect(readableReferenceText(text)).toBe(":place[see Acme ] West");

    const element = {
      type: "typeElement",
      id: typeElementDirectiveId("type ] order", "is ] active"),
      label: "Active",
    };
    expect(
      messageReferences(
        `:place[see ${referenceDirectiveFormatter.serialize(element)}`,
      ),
    ).toEqual([
      {
        type: "typeElement",
        id: "is ] active",
        label: "Active",
        typeId: "type ] order",
      },
    ]);
  });

  test("reads an id and a type id longer than a label's bound, whole", () => {
    const longId = "i".repeat(1025);
    const longTypeId = "t".repeat(1025);
    const entity = referenceDirectiveFormatter.serialize({
      type: "entity",
      id: longId,
      label: "Acme Ltd",
    });
    const element = referenceDirectiveFormatter.serialize({
      type: "typeElement",
      id: typeElementDirectiveId(longTypeId, "active"),
      label: "Active",
    });
    expect(messageReferences(`Is ${entity} ${element}?`)).toEqual([
      { type: "entity", id: longId, label: "Acme Ltd" },
      {
        type: "typeElement",
        id: "active",
        label: "Active",
        typeId: longTypeId,
      },
    ]);
  });

  test("keeps references that share only a label apart, and lists a repeat once", () => {
    const first = `:place[Queue]{name=${queueId}}`;
    const second = `:place[Queue]{name=${otherQueueId}}`;
    expect(
      messageReferences(`${first} or ${second}? I mean ${first}.`),
    ).toEqual([
      { type: "place", id: queueId, label: "Queue" },
      { type: "place", id: otherQueueId, label: "Queue" },
    ]);
  });

  test("keeps same-named type elements of different types apart, and an unqualified one without a type", () => {
    const written = (typeId: string) =>
      referenceDirectiveFormatter.serialize({
        type: "typeElement",
        id: typeElementDirectiveId(typeId, "active"),
        label: "Active",
      });
    const customer = written("type-customer");
    const order = written("type-order");
    expect(customer).toBe(
      ":typeElement[Active]{name=active type=type-customer}",
    );
    expect(
      messageReferences(
        `${customer}, ${order}, ${customer} and :typeElement[Active]{name=active}`,
      ),
    ).toEqual([
      {
        type: "typeElement",
        id: "active",
        label: "Active",
        typeId: "type-customer",
      },
      {
        type: "typeElement",
        id: "active",
        label: "Active",
        typeId: "type-order",
      },
      { type: "typeElement", id: "active", label: "Active" },
    ]);
  });

  test("names nothing for plain text, unknown directive types or ordinary punctuation", () => {
    expect(messageReferences("Plain words: $Queue, #Acme, [Queue]{x}")).toEqual(
      [],
    );
    expect(messageReferences(":user[Lu]{name=lu} and :command[run]")).toEqual(
      [],
    );
  });

  test("reads typed directive syntax without an id as a reference whose id is its label", () => {
    // The formatter omits `{name=…}` when id equals label, so it cannot tell
    // typed syntax from such a reference the composer wrote.
    expect(messageReferences("What is :place[Queue] for?")).toEqual([
      { type: "place", id: "Queue", label: "Queue" },
    ]);
  });

  test("deduplicates 10,000 distinct and repeated directives in first-occurrence order in linear time", () => {
    const count = 10_000;
    const parts: string[] = [];
    for (let index = 0; index < count; index++) {
      parts.push(`:place[Queue ${index}]{name=place-${index}}`);
      if (index % 10 === 0) {
        parts.push(`:place[Queue ${index}]{name=place-${index}}`);
      }
    }
    parts.push(":place[Queue 0]{name=place-0}");
    const text = parts.join(" ");

    const startedAt = performance.now();
    const references = messageReferences(text);
    const elapsedMs = performance.now() - startedAt;

    expect(references).toHaveLength(count);
    expect(
      references.every(
        (reference, index) =>
          reference.type === "place" &&
          reference.id === `place-${index}` &&
          reference.label === `Queue ${index}`,
      ),
    ).toBe(true);
    expect(elapsedMs).toBeLessThan(200);
  });
});
