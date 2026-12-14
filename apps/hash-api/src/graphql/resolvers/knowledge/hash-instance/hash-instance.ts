import { getHashInstance } from "@local/hash-backend-utils/hash-instance";
import { isUserHashInstanceAdmin } from "@local/hash-graph-sdk/principal/hash-instance-admins";

import { enabledIntegrations } from "../../../../integrations/enabled-integrations";
import { graphQLContextToImpureGraphContext } from "../../util";

import type { HashInstanceSettings, ResolverFn } from "../../../api-types.gen";
import type { GraphQLContext } from "../../../context";

export const hashInstanceSettingsResolver: ResolverFn<
  Promise<HashInstanceSettings>,
  Record<string, never>,
  GraphQLContext,
  Record<string, never>
> = async (_, __, graphQLContext) => {
  const { authentication, user } = graphQLContext;
  const context = graphQLContextToImpureGraphContext(graphQLContext);

  // TODO(BE-90): `getHashInstance` filters `path: ["type", "baseUrl"]` over transitive `allOf` supertypes
  // (`inheritance_depth: None`), whereas HashQL exposes only direct `entity_type_ids` until `is_of_type` lands.
  const { entity } = await getHashInstance(context, authentication);

  const isUserAdmin = user
    ? await isUserHashInstanceAdmin(context, authentication, {
        userAccountId: authentication.actorId,
      })
    : false;

  return {
    entity: entity.toJSON(),
    isUserAdmin,
    enabledIntegrations: {
      googleSheets: enabledIntegrations.googleSheets,
    },
  };
};
