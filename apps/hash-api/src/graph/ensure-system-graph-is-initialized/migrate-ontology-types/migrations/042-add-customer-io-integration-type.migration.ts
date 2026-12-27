import {
  createSystemEntityTypeIfNotExists,
  getCurrentHashLinkEntityTypeId,
  getCurrentHashSystemEntityTypeId,
} from "../util";

import type { MigrationFunction } from "../types";

/**
 * Adds `Customer.io Integration`: a user's connection to a Customer.io workspace, which they make by giving HASH a
 * private key of theirs. The key, and the region and name of the workspace it belongs to, are in Vault, behind the
 * `User Secret` the integration links to. Flow steps that read or update people in Customer.io use the connection of
 * the user the flow runs as.
 *
 * The integration has no properties: it syncs nothing, and a user has at most one, in their own web.
 */
const migrate: MigrationFunction = async ({
  context,
  authentication,
  migrationState,
}) => {
  const integrationEntityTypeId = getCurrentHashSystemEntityTypeId({
    migrationState,
    entityTypeKey: "integration",
  });

  const usesUserSecretLinkEntityTypeId = getCurrentHashLinkEntityTypeId({
    migrationState,
    linkEntityTypeKey: "usesUserSecret",
  });

  const userSecretEntityTypeId = getCurrentHashSystemEntityTypeId({
    migrationState,
    entityTypeKey: "userSecret",
  });

  await createSystemEntityTypeIfNotExists(context, authentication, {
    entityTypeDefinition: {
      allOf: [integrationEntityTypeId],
      title: "Customer.io Integration",
      titlePlural: "Customer.io Integrations",
      description:
        "A user's connection to a Customer.io workspace, which holds people, their attributes and segments.",
      properties: [],
      outgoingLinks: [
        {
          linkEntityType: usesUserSecretLinkEntityTypeId,
          destinationEntityTypes: [userSecretEntityTypeId],
          minItems: 0,
          maxItems: 1,
        },
      ],
    },
    webShortname: "h",
    migrationState,
  });

  return migrationState;
};

export default migrate;
