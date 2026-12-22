import startCase from "lodash/startCase";

import type { BaseUrl } from "@blockprotocol/type-system";

/** A shared filter can have no matching rows from which to read the schema title. */
export const filterTitleFromUrl = (baseUrl: BaseUrl) =>
  startCase(baseUrl.split("/").at(-2)) || baseUrl;
