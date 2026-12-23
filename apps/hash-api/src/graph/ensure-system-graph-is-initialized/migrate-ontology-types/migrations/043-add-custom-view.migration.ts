import { blockProtocolPropertyTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import {
  createSystemEntityTypeIfNotExists,
  createSystemPropertyTypeIfNotExists,
} from "../util";

import type { MigrationFunction } from "../types";

const migrate: MigrationFunction = async ({
  context,
  authentication,
  migrationState,
}) => {
  const configuration = await createSystemPropertyTypeIfNotExists(
    context,
    authentication,
    {
      propertyTypeDefinition: {
        title: "View Configuration",
        description: "The fields, query and metrics to show in a shared view.",
        possibleValues: [{ primitiveDataType: "object" }],
      },
      webShortname: "h",
      migrationState,
    },
  );

  await createSystemEntityTypeIfNotExists(context, authentication, {
    entityTypeDefinition: {
      title: "Custom View",
      titlePlural: "Custom Views",
      labelProperty: blockProtocolPropertyTypes.name.propertyTypeBaseUrl,
      description: "A shared view of an entity type or of its entities.",
      properties: [
        {
          propertyType: blockProtocolPropertyTypes.name.propertyTypeId,
          required: true,
        },
        { propertyType: configuration, required: true },
      ],
    },
    webShortname: "h",
    migrationState,
  });

  return migrationState;
};

export default migrate;
