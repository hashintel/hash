import { createFindPeopleAction } from "./customer-io-activities/find-people-action.js";
import { createGetPersonAction } from "./customer-io-activities/get-person-action.js";

import type { CustomerIoServices } from "./customer-io-activities/shared/run-with-customer-io.js";

/**
 * Creates the flow action activities that read people from Customer.io, with the connection the user a flow runs as
 * made under Settings > Integrations.
 */
export const createCustomerIoActivities = (services: CustomerIoServices) => ({
  /** Searches for people by their attributes and segments. */
  findPeopleAction: createFindPeopleAction(services),
  /** Reads one person by their Customer.io ID. */
  getPersonAction: createGetPersonAction(services),
});
