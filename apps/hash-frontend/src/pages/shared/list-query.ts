import { validate as isUuid } from "uuid";
import { z } from "zod";

import {
  validateBaseUrl,
  validateVersionedUrl,
} from "@blockprotocol/type-system";
import { frontendUrl } from "@local/hash-isomorphic-utils/environment";
import { systemPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { getOperatorsForKind } from "./entities-visualizer/shared/property-filters/get-operators-for-kind";
import { typeFilterOperatorsByField } from "./types-table/shared/type-filters";

import type { EntitiesFilterState } from "./entities-visualizer/shared/filter-state";
import type { PropertyFilter } from "./entities-visualizer/shared/property-filters/property-filter";
import type { WebFilterState } from "./filter-bar";
import type { TypeFilter } from "./types-table/shared/type-filters";
import type { WebId } from "@blockprotocol/type-system";

const listKeys = [
  "web",
  "others",
  "type",
  "archived",
  "filter",
  "view",
  "sort",
  "group",
  "freeze",
  "hide",
  "order",
];

export const readListQuery = (asPath: string) => {
  const { searchParams } = new URL(asPath || "/", frontendUrl);
  const query = new URLSearchParams();
  for (const key of listKeys) {
    for (const value of searchParams.getAll(key)) {
      query.append(key, value);
    }
  }
  return query;
};

export const listHref = (asPath: string, query: URLSearchParams) => {
  const url = new URL(asPath, frontendUrl);
  for (const key of listKeys) {
    url.searchParams.delete(key);
  }
  for (const [key, value] of query) {
    url.searchParams.append(key, value);
  }
  const search = url.search.replaceAll("%2F", "/").replaceAll("%40", "@");
  return url.pathname + search + url.hash;
};

export const shortenUrl = (id: string) =>
  id.startsWith(`${frontendUrl}/@`) ? id.slice(frontendUrl.length) : id;

export const expandUrl = (id: string) =>
  id.startsWith("/@") ? frontendUrl + id : id;

// An absent selection means "any". An explicit empty selection matches no rows.
const appendSelection = (
  query: URLSearchParams,
  key: string,
  ids: Set<string>,
) => {
  if (!ids.size) {
    query.append(key, "");
  }
  for (const id of ids) {
    query.append(key, shortenUrl(id));
  }
};

export const encodeWebFilter = (
  web: WebFilterState,
  internalWebIds: WebId[],
) => {
  const query = new URLSearchParams();
  if (
    web.explicitSelection ||
    web.selectedInternalWebIds.size !== internalWebIds.length ||
    internalWebIds.some((id) => !web.selectedInternalWebIds.has(id))
  ) {
    appendSelection(query, "web", web.selectedInternalWebIds);
  }
  if (web.includeOtherWebs) {
    query.set("others", "1");
  }
  return query;
};

export const readWebFilter = (
  query: URLSearchParams,
  internalWebIds: WebId[],
): WebFilterState => {
  const ids = query.getAll("web");
  // Shared links can target a readable web the recipient is not a member of.
  return {
    selectedInternalWebIds: new Set(
      ids.length ? ids.filter((id): id is WebId => isUuid(id)) : internalWebIds,
    ),
    ...(ids.length ? { explicitSelection: true } : {}),
    includeOtherWebs: query.get("others") === "1",
  };
};

const values = {
  value: z.string().optional(),
  values: z.array(z.string()).optional(),
  operator: z.string(),
};

const propertyFilter = z.object({
  ...values,
  baseUrl: z.string(),
  kind: z.enum(["number", "string", "boolean", "enum", "textList", "opaque"]),
  secondValue: z.string().optional(),
});

const typeFilter = z.object({
  ...values,
  field: z.enum([
    "kind",
    "lastEdited",
    "lastEditedBy",
    "inheritsFrom",
    "hasProperty",
  ]),
});

const readFilters = <T>(
  query: URLSearchParams,
  parse: (value: unknown, id: string) => T | undefined,
): T[] => {
  const filters: T[] = [];
  for (const [index, raw] of query.getAll("filter").entries()) {
    try {
      const filter = parse(JSON.parse(raw), `url-${index}`);
      if (filter) {
        filters.push(filter);
      }
    } catch {
      // A malformed clause in a pasted URL should not discard the other filters.
    }
  }
  return filters;
};

const archived = systemPropertyTypes.archived.propertyTypeBaseUrl;

export const encodeEntityFilters = (
  state: EntitiesFilterState,
  internalWebIds: WebId[],
) => {
  const query = encodeWebFilter(state.web, internalWebIds);
  if (state.type.selectedTypeIds) {
    appendSelection(query, "type", state.type.selectedTypeIds);
  }
  if (state.includeArchived) {
    query.set("archived", "1");
  }
  for (const {
    baseUrl,
    kind,
    operator,
    value,
    secondValue,
    values: selected,
  } of state.propertyFilters) {
    if (baseUrl !== archived) {
      query.append(
        "filter",
        JSON.stringify({
          baseUrl: shortenUrl(baseUrl),
          kind,
          operator,
          value,
          secondValue,
          values: selected,
        }),
      );
    }
  }
  return query;
};

export const readEntityFilters = (
  query: URLSearchParams,
  internalWebIds: WebId[],
): EntitiesFilterState => {
  const ids = query.getAll("type").flatMap((raw) => {
    const parsed = validateVersionedUrl(expandUrl(raw));
    return parsed.type === "Ok" ? [parsed.inner] : [];
  });
  const propertyFilters = readFilters<PropertyFilter>(query, (raw, id) => {
    const result = propertyFilter.safeParse(raw);
    if (!result.success) {
      return;
    }
    const data = result.data;
    const url = validateBaseUrl(expandUrl(data.baseUrl));
    const operator = getOperatorsForKind(data.kind).find(
      (option) => option.operator === data.operator,
    )?.operator;
    if (url.type === "Ok" && url.inner !== archived && operator) {
      return { ...data, id, baseUrl: url.inner, title: url.inner, operator };
    }
  });
  const includeArchived = query.get("archived") === "1";
  if (includeArchived) {
    propertyFilters.push({
      id: "url-archived",
      baseUrl: archived,
      title: "Include archived",
      kind: "boolean",
      operator: "included",
    });
  }
  return {
    web: readWebFilter(query, internalWebIds),
    type: { selectedTypeIds: query.has("type") ? new Set(ids) : null },
    includeArchived,
    propertyFilters,
  };
};

export const encodeTypeFilters = (
  web: WebFilterState,
  internalWebIds: WebId[],
  filters: TypeFilter[],
) => {
  const query = encodeWebFilter(web, internalWebIds);
  if (filters.some((filter) => filter.field === "archived")) {
    query.set("archived", "1");
  }
  for (const { field, operator, value, values: selected } of filters) {
    if (field !== "archived") {
      query.append(
        "filter",
        JSON.stringify({ field, operator, value, values: selected }),
      );
    }
  }
  return query;
};

export const readTypeFilters = (query: URLSearchParams) => {
  const filters = readFilters<TypeFilter>(query, (raw, id) => {
    const result = typeFilter.safeParse(raw);
    if (!result.success) {
      return;
    }
    const data = result.data;
    const operator = typeFilterOperatorsByField[data.field].find(
      (option) => option.operator === data.operator,
    )?.operator;
    if (operator) {
      return { ...data, id, operator };
    }
  });
  if (query.get("archived") === "1") {
    filters.push({
      id: "url-archived",
      field: "archived",
      operator: "included",
    });
  }
  return filters;
};
