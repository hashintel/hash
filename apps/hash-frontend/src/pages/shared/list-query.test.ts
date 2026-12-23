import { describe, expect, it } from "vitest";

import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { buildEntitiesFilter } from "./entities-visualizer/shared/build-filter";
import {
  createDefaultFilterState,
  updateEntityFilters,
} from "./entities-visualizer/shared/filter-state";
import {
  encodeEntityFilters,
  encodeTypeFilters,
  encodeWebFilter,
  listHref,
  readEntityFilters,
  readListQuery,
  readTypeFilters,
  readWebFilter,
} from "./list-query";

import type { BaseUrl, VersionedUrl, WebId } from "@blockprotocol/type-system";

const personal = "50deb3bf-17bc-4c27-a693-aa045c7c8d27" as WebId;
const org = "91a44262-760c-4030-bc22-a428c184f9bd" as WebId;
const webs = [personal, org];
const airport =
  `${frontendUrl}/@alice/types/entity-type/airport/v/1` as VersionedUrl;
const baseUrl = `${frontendUrl}/@alice/types/property-type/gates/` as BaseUrl;

describe("list links", () => {
  it("keeps the default URL clean and differentiates an empty web or type selection", () => {
    const state = createDefaultFilterState(webs);
    expect(
      listHref("/entities?web=&type=", encodeEntityFilters(state, webs)),
    ).toBe("/entities");
    state.web.selectedInternalWebIds.clear();
    state.type.selectedTypeIds = new Set();
    const href = listHref("/entities", encodeEntityFilters(state, webs));
    expect(readEntityFilters(readListQuery(href), webs)).toMatchObject(state);
  });
  it("round trips repeated types, ranges, enums, archived and web scope without display metadata", () => {
    const state = createDefaultFilterState(webs);
    state.web.selectedInternalWebIds.delete(personal);
    state.web.includeOtherWebs = true;
    state.type.selectedTypeIds = new Set([
      airport,
      "https://example.com/types/entity-type/terminal/v/1",
    ]);
    state.includeArchived = true;
    state.propertyFilters = [
      {
        id: "local",
        title: "Gates",
        kind: "number",
        baseUrl,
        operator: "between",
        value: "3",
        secondValue: "9",
      },
      {
        id: "other",
        title: "Status",
        kind: "enum",
        baseUrl,
        operator: "isNoneOf",
        values: ["a+b & c", "✓"],
        enumOptions: ["not shared"],
      },
    ];
    const query = encodeEntityFilters(state, webs);
    const href = listHref(
      "/entities?slide=/@alice/ent&slideTab=definition#list",
      query,
    );
    expect(href).toContain("type=/@alice/types/entity-type/airport/v/1");
    expect(href).toContain("slide=/@alice/ent&slideTab=definition");
    expect(href.endsWith("#list")).toBe(true);
    expect(href).not.toMatch(/enumOptions|local%22|Gates/);
    const restored = readEntityFilters(readListQuery(href), webs);
    expect(restored.type).toEqual(state.type);
    expect(restored.web).toMatchObject(state.web);
    expect(restored.propertyFilters[2]?.operator).toBe("included");
    expect(encodeEntityFilters(restored, webs).toString()).toEqual(
      query.toString(),
    );
  });
  it("round trips type filters, dropping malformed clauses and incompatible operators", () => {
    const query = encodeTypeFilters(createDefaultFilterState(webs).web, webs, [
      {
        id: "one",
        field: "lastEdited",
        operator: "after",
        value: "2026-12-01",
      },
      {
        id: "two",
        field: "inheritsFrom",
        operator: "allOf",
        values: [airport],
      },
      { id: "three", field: "archived", operator: "included" },
    ]);
    const valid = query.toString();
    query.append("filter", "{");
    query.append(
      "filter",
      JSON.stringify({ field: "kind", operator: "after" }),
    );
    const incoming = readListQuery(listHref("/types/entity-type", query));
    expect(
      encodeTypeFilters(
        readWebFilter(incoming, webs),
        webs,
        readTypeFilters(incoming),
      ).toString(),
    ).toBe(valid);
  });
  it.each([org, personal])(
    "keeps explicit webs when shared with %s",
    (recipient) => {
      const query = new URLSearchParams({ web: personal });
      const selection = readWebFilter(query, [recipient]);
      expect(selection.selectedInternalWebIds).toEqual(new Set([personal]));
      expect(encodeWebFilter(selection, [recipient]).toString()).toBe(
        query.toString(),
      );
    },
  );

  it("keeps foreign webs alongside the recipient's own webs", () => {
    const query = new URLSearchParams([
      ["web", personal],
      ["web", org],
    ]);
    const state = readEntityFilters(query, [org]);
    expect(encodeEntityFilters(state, [org]).getAll("web")).toEqual([
      personal,
      org,
    ]);
  });

  it("keeps restored constraints until the user changes scope", () => {
    const state = createDefaultFilterState(webs);
    state.type.selectedTypeIds = new Set([airport]);
    state.propertyFilters = [
      {
        id: "field",
        title: "Gates",
        baseUrl,
        kind: "number",
        operator: "between",
        value: "2",
        secondValue: "4",
      },
    ];
    const incoming = readEntityFilters(encodeEntityFilters(state, webs), webs);
    const restored = updateEntityFilters(
      { filterState: state, pruneAfterScopeChange: true },
      incoming,
    );
    expect(restored.pruneAfterScopeChange).toBe(false);
    expect(restored.filterState.type.selectedTypeIds).toEqual(
      new Set([airport]),
    );
    expect(restored.filterState.propertyFilters).toHaveLength(1);
    expect(
      updateEntityFilters(restored, (prev) => ({
        ...prev,
        propertyFilters: [],
      })).pruneAfterScopeChange,
    ).toBe(false);
    expect(
      updateEntityFilters(restored, (prev) => ({
        ...prev,
        web: { ...prev.web, includeOtherWebs: true },
      })).pruneAfterScopeChange,
    ).toBe(true);
    expect(
      updateEntityFilters(restored, (prev) => ({
        ...prev,
        includeArchived: true,
      })).pruneAfterScopeChange,
    ).toBe(true);
  });

  it("queries an explicitly selected nonmember web without broadening the scope", () => {
    const filterState = readEntityFilters(
      new URLSearchParams({ web: personal }),
      [org],
    );
    const filter = buildEntitiesFilter({ filterState, internalWebIds: [org] });
    expect(JSON.stringify(filter)).toContain(personal);
    expect(JSON.stringify(filter)).not.toContain(org);
  });

  it("does not widen an invalid or empty web selection", () => {
    for (const web of ["invalid", ""]) {
      const selection = readWebFilter(new URLSearchParams({ web }), webs);
      expect(selection.selectedInternalWebIds.size).toBe(0);
      expect(encodeWebFilter(selection, webs).toString()).toBe("web=");
    }
  });
});
