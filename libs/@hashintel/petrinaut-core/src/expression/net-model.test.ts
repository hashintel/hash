import { describe, expect, it } from "vitest";

import { expressionModelOfNet, type ExpressionNet } from "./net-model";

const net: ExpressionNet = {
  places: [
    { id: "place-queue", name: "Queue", colorId: "type-customer" },
    { id: "place-served", name: "Served", colorId: null },
  ],
  types: [
    {
      id: "type-customer",
      elements: [
        { name: "wait", type: "real" },
        { name: "visits", type: "integer" },
        { name: "urgent", type: "boolean" },
        { name: "label", type: "string" },
      ],
    },
  ],
  parameters: [
    { name: "rate", type: "real", defaultValue: "1.5" },
    { name: "open", type: "boolean", defaultValue: "true" },
  ],
  metrics: [{ name: "Load", expression: "Queue / rate" }],
};

describe("expressionModelOfNet", () => {
  it("gives the names of a net, with the attributes an expression can read", () => {
    expect(expressionModelOfNet(net)).toEqual({
      places: [
        {
          name: "Queue",
          attributes: [
            { name: "wait", type: "number" },
            { name: "visits", type: "number" },
            { name: "urgent", type: "boolean" },
            { name: "label", type: "text" },
          ],
        },
        { name: "Served" },
      ],
      parameters: [
        { name: "rate", type: "number" },
        { name: "open", type: "boolean" },
      ],
      metrics: [{ name: "Load", expression: "Queue / rate" }],
    });
  });

  it("lists the attributes of a token type once, for every place of the type", () => {
    const { places } = expressionModelOfNet({
      ...net,
      places: [
        { id: "place-queue", name: "Queue", colorId: "type-customer" },
        { id: "place-desk", name: "Desk", colorId: "type-customer" },
      ],
    });
    expect(places[0]?.attributes).toHaveLength(4);
    expect(places[1]?.attributes).toBe(places[0]?.attributes);
  });

  it("gives each place the tokens of a marking and each parameter its default", () => {
    expect(
      expressionModelOfNet(net, {
        "place-queue": [{ wait: 3, visits: 1, urgent: true }],
        "place-served": 4,
      }),
    ).toMatchObject({
      places: [
        {
          name: "Queue",
          count: 1,
          tokens: [{ wait: 3, visits: 1, urgent: true }],
        },
        { name: "Served", count: 4 },
      ],
      parameters: [
        { name: "rate", type: "number", value: 1.5 },
        { name: "open", type: "boolean", value: true },
      ],
    });
  });

  it("leaves unknown a default that is no value of the type of its parameter", () => {
    expect(
      expressionModelOfNet(
        {
          places: [],
          parameters: [
            { name: "rate", type: "real", defaultValue: "fast" },
            { name: "open", type: "boolean", defaultValue: "1" },
          ],
        },
        {},
      ).parameters,
    ).toEqual([
      { name: "rate", type: "number", value: null },
      { name: "open", type: "boolean", value: null },
    ]);
  });

  it("gives a parameter the default a simulation starts from, and none where no simulation starts", () => {
    expect(
      expressionModelOfNet(
        {
          places: [],
          parameters: [
            { name: "seats", type: "integer", defaultValue: "12" },
            { name: "blank", type: "real", defaultValue: "" },
            { name: "spaces", type: "integer", defaultValue: "  " },
            { name: "half", type: "integer", defaultValue: "1.5" },
            { name: "unset", type: "real" },
          ],
        },
        {},
      ).parameters,
    ).toEqual([
      { name: "seats", type: "number", value: 12 },
      { name: "blank", type: "number", value: null },
      { name: "spaces", type: "number", value: null },
      { name: "half", type: "number", value: null },
      { name: "unset", type: "number", value: null },
    ]);
  });

  it("gives each token the values a simulation starts from", () => {
    const { places } = expressionModelOfNet(net, {
      "place-queue": [
        { wait: 1.6, visits: 1.6, urgent: true, label: "walk-in" },
        { wait: 2 },
        { wait: "3", visits: "2", urgent: 1, label: 7 },
        { wait: "soon", visits: 4, urgent: "yes" },
      ],
    });
    expect(places[0]?.tokens).toEqual([
      { wait: 1.6, visits: 2, urgent: true, label: "walk-in" },
      { wait: 2, visits: 0, urgent: false, label: "" },
      { wait: 3, visits: 2, urgent: true, label: "7" },
      { visits: 4, label: "" },
    ]);
  });

  it("reads an attribute by the own keys of a token only", () => {
    const { places } = expressionModelOfNet(
      {
        places: [
          { id: "place-queue", name: "Queue", colorId: "type-customer" },
        ],
        types: [
          {
            id: "type-customer",
            elements: [{ name: "constructor", type: "real" }],
          },
        ],
      },
      { "place-queue": [{}] },
    );
    expect(Object.entries(places[0]?.tokens?.[0] ?? {})).toEqual([
      ["constructor", 0],
    ]);
  });

  it("reads the type of an element and the marking of a place by their own keys only", () => {
    const model = expressionModelOfNet(
      {
        places: [
          { id: "valueOf", name: "Queue", colorId: "type-customer" },
          { id: "constructor", name: "Served" },
        ],
        types: [
          {
            id: "type-customer",
            elements: [
              { name: "wait", type: "constructor" },
              { name: "delay", type: "real" },
            ],
          },
        ],
      },
      {},
    );
    expect(model.places).toEqual([
      {
        name: "Queue",
        attributes: [{ name: "delay", type: "number" }],
        count: 0,
        tokens: null,
      },
      { name: "Served", count: 0 },
    ]);
  });
});
