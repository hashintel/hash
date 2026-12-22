import { describe, expect, it } from "vitest";

import {
  getListedActionGroups,
  getStepOutputNames,
  isUpcomingAction,
  recommendedActions,
  searchListedActions,
} from "./step-display";
import { actionStep } from "./step-fixtures";

const labelsOf = (actions: { label: string }[]) =>
  actions.map(({ label }) => label);

describe("getListedActionGroups", () => {
  it("lists every group with its actions, in order", () => {
    expect(
      getListedActionGroups().map(({ label, actions }) => [
        label,
        labelsOf(actions),
      ]),
    ).toEqual([
      ["People", ["Ask a person"]],
      ["Messages", ["Send email", "Draft email"]],
      ["Documents", ["Fetch file"]],
      ["Research", ["Enrich company", "Enrich person"]],
      ["Contacts", ["Find people", "Get person", "Update person"]],
      [
        "Entities",
        ["Find entities", "Read entity", "Create entity", "Update entity"],
      ],
      ["Text", ["Transform text"]],
      ["Lists", ["Filter list", "Find", "Order by", "Take first", "Aggregate"]],
      ["Flow control", ["If", "Classify", "For each"]],
    ]);
  });

  it("lists only the actions without a definition yet as upcoming", () => {
    expect(
      labelsOf(
        getListedActionGroups()
          .flatMap(({ actions }) => actions)
          .filter(isUpcomingAction),
      ),
    ).toEqual([]);
  });

  it("offers only the review data as values, but keeps If's values on both paths", () => {
    expect(
      getStepOutputNames(
        actionStep("review", { actionDefinitionId: "askAPerson" }),
      ),
    ).toEqual(["comment", "reviewer"]);
    expect(
      getStepOutputNames(actionStep("check", { actionDefinitionId: "if" })),
    ).toEqual(["true", "false"]);
  });

  it("leaves For each out inside a for-each step, also from a search", () => {
    expect(
      getListedActionGroups({ insideForEach: true }).at(-1)?.actions,
    ).toMatchObject([{ label: "If" }, { label: "Classify" }]);
    expect(searchListedActions("each", { insideForEach: true })).toEqual([]);
  });
});

describe("searchListedActions", () => {
  it("matches the names people see, ignoring case and surrounding spaces", () => {
    expect(labelsOf(searchListedActions("  FETCH "))).toEqual(["Fetch file"]);
    /* The engine calls these Query Entities and Get File From URL. */
    expect(searchListedActions("query")).toEqual([]);
    expect(searchListedActions("get file")).toEqual([]);
  });

  it("matches the service an action uses, as well as its name", () => {
    expect(labelsOf(searchListedActions("customer.IO"))).toEqual([
      "Find people",
      "Get person",
      "Update person",
    ]);
    expect(labelsOf(searchListedActions("clay"))).toEqual([
      "Enrich company",
      "Enrich person",
    ]);
  });

  it("matches anywhere in a name", () => {
    expect(labelsOf(searchListedActions("entity"))).toEqual([
      "Read entity",
      "Create entity",
      "Update entity",
    ]);
  });

  it("also matches what a step can do, which its name doesn't say", () => {
    for (const query of ["domain", "SPLIT", "format"]) {
      expect(labelsOf(searchListedActions(query))).toEqual(["Transform text"]);
    }
    /* Among the steps named for emails, where its group puts it. */
    expect(labelsOf(searchListedActions("email"))).toEqual([
      "Send email",
      "Draft email",
      "Transform text",
    ]);
    /* A word from a description alone finds nothing: Fetch file's says "Download". */
    expect(searchListedActions("download")).toEqual([]);
  });

  it("lists matches in the order of their groups, not by name", () => {
    expect(labelsOf(searchListedActions("f"))).toEqual([
      "Draft email",
      "Fetch file",
      "Find people",
      "Find entities",
      "Transform text",
      "Filter list",
      "Find",
      "Take first",
      "If",
      "Classify",
      "For each",
    ]);
  });
});

describe("recommendedActions", () => {
  it("lists the actions that can start a flow, in the order chosen", () => {
    expect(labelsOf(recommendedActions)).toEqual([
      "Find entities",
      "Fetch file",
      "Create entity",
    ]);
  });
});
