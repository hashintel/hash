import {
  createSystemEntityTypeIfNotExists,
  getCurrentHashLinkEntityTypeId,
  getCurrentHashSystemEntityTypeId,
} from "../util";

import type { MigrationFunction } from "../types";

/**
 * Adds `Clay Integration`: a user's connection to Clay, which they make by giving HASH an API key of theirs. The key
 * itself is in Vault, behind the `User Secret` the integration links to. Flow steps that look records up with Clay use
 * the key of the user the flow runs as.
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
      title: "Clay Integration",
      titlePlural: "Clay Integrations",
      description:
        "A user's connection to Clay, a provider of data about companies and people.",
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
