import { Box, Paper, Stack, Typography } from "@mui/material";
import DOMPurify from "dompurify";
import { useContext, useEffect, useMemo, useState } from "react";

import {
  allIntegrations,
  type Integration,
} from "@hashintel/integrations-catalog";
import {
  customerIoConnectionPath,
  customerIoRegionLabels,
} from "@local/hash-isomorphic-utils/customer-io-integration";

import { useHashInstance } from "../../components/hooks/use-hash-instance";
import { extractWebId } from "../../lib/user-and-org";
import { Button } from "../../shared/ui/button";
import { getSettingsLayout } from "../shared/settings-layout";
import { useEnabledFeatureFlags } from "../shared/use-enabled-feature-flags";
import { WorkspaceContext } from "../shared/workspace-context";
import { IntegrationIconTile } from "./integrations.page/integration-icon-tile";
import { fetchKeyConnection } from "./integrations/shared/use-key-connection";
import { useUserSecretIntegration } from "./integrations/shared/use-user-secret-integration";
import { UserConnectedIntegrations } from "./integrations/user-connected-integrations";
import { SettingsPageContainer } from "./shared/settings-page-container";

import type { EnabledIntegrations } from "../../graphql/api-types.gen";
import type { NextPageWithLayout } from "../../shared/layout";
import type { UserConnectedIntegration } from "./integrations/user-connected-integrations";
import type { WebId } from "@blockprotocol/type-system";
import type { CustomerIoConnectionSettings } from "@local/hash-isomorphic-utils/customer-io-integration";
import type { FeatureFlag } from "@local/hash-isomorphic-utils/feature-flags";
import type { FunctionComponent, ReactNode } from "react";

type IntegrationCardProps = {
  href?: string;
  name: string;
  description: ReactNode;
  isConnectable?: boolean;
  /** Whether the user has connected it already, in which case its page manages the connection. */
  isConnected?: boolean;
};

const IntegrationCard = ({
  href,
  name,
  description,
  isConnectable,
  isConnected,
}: IntegrationCardProps) => {
  return (
    <Paper
      sx={{
        padding: ({ spacing }) => spacing(2.25, 3.5),
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
      }}
    >
      <Box
        display="flex"
        justifyContent="space-between"
        alignItems="center"
        mb={1}
      >
        <IntegrationIconTile name={name} />
        <Button
          openInNewTab={!isConnectable}
          variant={
            isConnectable ? (isConnected ? "secondary" : "primary") : "tertiary"
          }
          size="xs"
          href={href}
        >
          {isConnectable ? (isConnected ? "Manage" : "Connect") : "Contact us"}
        </Button>
      </Box>
      <Typography>
        <strong>{name}</strong>
      </Typography>
      <Typography sx={{ fontSize: 14 }}>{description}</Typography>
    </Paper>
  );
};

type DisplayedIntegration = Pick<
  Integration,
  "availability" | "summaryHtml"
> & {
  name: string;
};

/**
 * Integrations that the published catalog doesn't list yet, each shown only to the users who can connect it.
 *
 * @todo add Clay and Customer.io to `@hashintel/integrations-catalog`, with their icons, and remove them from here
 */
const uncataloguedIntegrations: DisplayedIntegration[] = [
  {
    name: "Clay",
    summaryHtml:
      "Company and person data for the enrichment steps of your flows, from your own Clay account",
    availability: "Available",
  },
  {
    name: "Customer.io",
    summaryHtml: "Find and update people in Customer.io from your flows",
    availability: "Available",
  },
];

/**
 * Integrations that a user can connect from this page, keyed by their name. An integration is connectable when
 * what it is `enabledBy` is on: a key of the HASH instance's enabled integrations, or a feature flag of the user's.
 */
const connectableIntegrationsByName: Partial<
  Record<
    string,
    {
      enabledBy:
        | { instanceKey: keyof Omit<EnabledIntegrations, "__typename"> }
        | { featureFlag: FeatureFlag };
      getConnectHref: (params: { webId: WebId }) => string;
    }
  >
> = {
  Clay: {
    enabledBy: { featureFlag: "clayIntegration" },
    getConnectHref: () => "/settings/integrations/clay",
  },
  "Customer.io": {
    enabledBy: { featureFlag: "customerIoIntegration" },
    getConnectHref: () => "/settings/integrations/customer-io",
  },
};

const availabilityRank: Record<Integration["availability"], number> = {
  Available: 0,
  "Coming soon": 1,
  "On Request": 2,
};

const AddNewIntegrations: FunctionComponent<{
  /** The names of the integrations the user has connected. */
  connectedIntegrationNames: string[];
}> = ({ connectedIntegrationNames }) => {
  const { activeWorkspace } = useContext(WorkspaceContext);
  const { enabledIntegrations } = useHashInstance();
  const enabledFeatureFlags = useEnabledFeatureFlags();

  const cards = useMemo(() => {
    if (!activeWorkspace) {
      return null;
    }

    const isConnectable = (integration: DisplayedIntegration) => {
      const enabledBy =
        connectableIntegrationsByName[integration.name]?.enabledBy;

      if (!enabledBy) {
        return false;
      }

      return "featureFlag" in enabledBy
        ? enabledFeatureFlags[enabledBy.featureFlag]
        : enabledIntegrations[enabledBy.instanceKey];
    };

    const displayedIntegrations: DisplayedIntegration[] = [
      ...allIntegrations,
      ...uncataloguedIntegrations.filter(isConnectable),
    ];

    const sortedIntegrations = displayedIntegrations.sort((a, b) => {
      // Integrations the user can connect right now always sit at the top.
      const connectableDifference =
        Number(isConnectable(b)) - Number(isConnectable(a));

      if (connectableDifference !== 0) {
        return connectableDifference;
      }

      const rankDifference =
        availabilityRank[a.availability] - availabilityRank[b.availability];

      if (rankDifference !== 0) {
        return rankDifference;
      }

      return a.name.localeCompare(b.name);
    });

    return sortedIntegrations.map((integration) => {
      const isEnabledForUser = isConnectable(integration);

      const connectable = connectableIntegrationsByName[integration.name];

      const href =
        isEnabledForUser && connectable
          ? connectable.getConnectHref({
              webId: extractWebId(activeWorkspace),
            })
          : "https://hash.ai/contact?topic=support&category=integrations";

      return (
        <IntegrationCard
          key={integration.name}
          href={href}
          isConnectable={isEnabledForUser}
          isConnected={connectedIntegrationNames.includes(integration.name)}
          name={integration.name}
          description={
            <span
              // The catalog stores short marketing descriptions as HTML so
              // a few entries can include light formatting (e.g. <strong>).
              // eslint-disable-next-line react/no-danger
              dangerouslySetInnerHTML={{
                __html: DOMPurify.sanitize(integration.summaryHtml, {
                  ALLOWED_TAGS: ["strong", "em", "br", "p", "div"],
                }),
              }}
            />
          }
        />
      );
    });
  }, [
    activeWorkspace,
    connectedIntegrationNames,
    enabledFeatureFlags,
    enabledIntegrations,
  ]);

  if (!activeWorkspace) {
    return <>Loading workspace...</>;
  }

  return (
    <Box>
      <Typography variant="mediumCaps" mb={2} component="div">
        Available integrations
      </Typography>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))",
          gap: 2,
        }}
      >
        {cards}
      </Box>
    </Box>
  );
};

const IntegrationsPage: NextPageWithLayout = () => {
  const { integrationEntityId: clayIntegrationEntityId } =
    useUserSecretIntegration("clayIntegration");

  const { customerIoIntegration: customerIoEnabled } = useEnabledFeatureFlags();

  /** Read from the API because the graph holds only that a connection exists: the workspace is in Vault with the key. */
  const [customerIoSettings, setCustomerIoSettings] = useState<
    CustomerIoConnectionSettings | "failed" | null
  >(null);
  useEffect(() => {
    let active = true;
    if (customerIoEnabled) {
      void fetchKeyConnection<CustomerIoConnectionSettings>(
        customerIoConnectionPath,
      ).then((settings) => {
        if (active) {
          setCustomerIoSettings(settings ?? "failed");
        }
      });
    }
    return () => {
      active = false;
    };
  }, [customerIoEnabled]);
  const customerIoWorkspace =
    customerIoEnabled &&
    customerIoSettings &&
    customerIoSettings !== "failed" &&
    customerIoSettings.connected
      ? customerIoSettings.workspace
      : null;

  const connectedIntegrations = useMemo<UserConnectedIntegration[]>(
    () => [
      ...(clayIntegrationEntityId
        ? [
            {
              integrationName: "Clay",
              integrationSlug: "clay",
              sourceResource: { name: "API key" },
              syncedWebNames: [],
            },
          ]
        : []),
      ...(customerIoWorkspace
        ? [
            {
              integrationName: "Customer.io",
              integrationSlug: "customer-io",
              sourceResource: {
                name: `${customerIoWorkspace.name} (${customerIoRegionLabels[customerIoWorkspace.region]})`,
              },
              syncedWebNames: [],
            },
          ]
        : []),
    ],
    [clayIntegrationEntityId, customerIoWorkspace],
  );

  const connectedIntegrationNames = useMemo(
    () => connectedIntegrations.map(({ integrationName }) => integrationName),
    [connectedIntegrations],
  );

  return (
    <SettingsPageContainer
      heading="Integrations"
      subHeading="Connect HASH with the apps and services you use"
      disableContentWrapper
    >
      <Stack gap={6}>
        <AddNewIntegrations
          connectedIntegrationNames={connectedIntegrationNames}
        />
        {customerIoEnabled && customerIoSettings === "failed" && (
          <Typography role="alert">
            Couldn't load your Customer.io connection. Refresh the page to try
            again.
          </Typography>
        )}
        <UserConnectedIntegrations integrations={connectedIntegrations} />
      </Stack>
    </SettingsPageContainer>
  );
};

IntegrationsPage.getLayout = (page) => getSettingsLayout(page);

export default IntegrationsPage;
