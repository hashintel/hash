import {
  Box,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  Stack,
  Typography,
} from "@mui/material";
import { NextSeo } from "next-seo";
import { useRef, useState } from "react";

import { TextField } from "@hashintel/design-system";
import { clayConnectionPath } from "@local/hash-isomorphic-utils/clay-integration";
import { apiOrigin } from "@local/hash-isomorphic-utils/environment";

import { Button } from "../../../shared/ui";
import { getSettingsLayout } from "../../shared/settings-layout";
import { useEnabledFeatureFlags } from "../../shared/use-enabled-feature-flags";
import { IntegrationIconTile } from "../integrations.page/integration-icon-tile";
import { SettingsPageContainer } from "../shared/settings-page-container";
import { useClayIntegration } from "./shared/use-clay-integration";

import type { NextPageWithLayout } from "../../../shared/layout";
import type {
  ConnectClayRequest,
  ConnectClayResponse,
  DisconnectClayResponse,
} from "@local/hash-isomorphic-utils/clay-integration";

/**
 * Connects Clay with `connection`'s API key, or removes the connection if there is none.
 *
 * @returns `null` if it worked, or else the failure, with the API's account of it if the API gave one
 */
const changeClayConnection = async (
  connection: ConnectClayRequest | null,
): Promise<{ reason?: string } | null> => {
  const response = await fetch(`${apiOrigin}${clayConnectionPath}`, {
    method: connection ? "POST" : "DELETE",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: connection ? JSON.stringify(connection) : undefined,
  }).catch(() => null);

  if (response?.ok) {
    return null;
  }

  const reply = (await response?.json().catch(() => null)) as
    | ConnectClayResponse
    | DisconnectClayResponse
    | null
    | undefined;

  return { reason: reply && "error" in reply ? reply.error : undefined };
};

const ClayIntegrationPage: NextPageWithLayout = () => {
  const { flowIntegrations: enabled } = useEnabledFeatureFlags();

  const { integrationEntityId, loading, refetch } = useClayIntegration();

  const connected = !!integrationEntityId;

  const [apiKey, setApiKey] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [keyReplaced, setKeyReplaced] = useState(false);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // `connecting` is React state and lags a same-tick second submit
  const submittingRef = useRef(false);

  const saveApiKey = async () => {
    if (submittingRef.current) {
      return;
    }

    const trimmedApiKey = apiKey.trim();

    if (!trimmedApiKey) {
      setErrorMessage("Please enter your Clay API key.");
      return;
    }

    setErrorMessage(null);
    setKeyReplaced(false);
    submittingRef.current = true;
    setConnecting(true);

    try {
      const failure = await changeClayConnection({ apiKey: trimmedApiKey });

      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong saving the key. Please try again.",
        );
        return;
      }

      setApiKey("");
      setKeyReplaced(connected);

      await refetch();
    } finally {
      submittingRef.current = false;
      setConnecting(false);
    }
  };

  const removeConnection = async () => {
    setErrorMessage(null);
    setKeyReplaced(false);
    setDisconnecting(true);

    try {
      const failure = await changeClayConnection(null);

      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong removing the connection. Please try again.",
        );
        return;
      }

      await refetch();
    } finally {
      setDisconnecting(false);
      setConfirmingRemoval(false);
    }
  };

  return (
    <>
      <NextSeo title="Clay" />

      <SettingsPageContainer
        heading={
          <>
            <Box component="span" sx={{ lineHeight: 0, mr: 2 }}>
              <IntegrationIconTile name="Clay" tileSize={42} />
            </Box>
            Clay
          </>
        }
        subHeading="Look companies up in your flows, with your own Clay account"
        sectionLabel={
          !enabled || loading
            ? undefined
            : connected
              ? "Connected"
              : "Set up connection"
        }
        topRightElement={
          enabled && connected ? (
            <Button
              variant="secondary"
              size="xs"
              onClick={() => setConfirmingRemoval(true)}
              // match the heading's mt={-1} so flex centering aligns both
              sx={{ mt: -1 }}
            >
              Remove connection
            </Button>
          ) : undefined
        }
      >
        {!enabled ? (
          <Box px={5} py={4}>
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({ color: palette.gray[70] })}
            >
              The Clay integration isn't enabled for your account.
            </Typography>
          </Box>
        ) : loading ? null : (
          <Box
            component="form"
            px={5}
            py={4}
            onSubmit={(event) => {
              event.preventDefault();
              void saveApiKey();
            }}
          >
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({
                color: palette.gray[70],
                display: "block",
                mb: 3,
              })}
            >
              {connected
                ? "Flows you run, and schedules you create, look companies up with your Clay API key, and Clay charges your account for each lookup. The key can't be shown again. To use a different one, enter it below."
                : "Enter a Clay API key of yours to use the Enrich company step in flows you run and schedules you create. Clay charges your account for each lookup. You can create a key in Clay, under API and CLI → API keys."}
            </Typography>
            <Box mb={2.5} maxWidth={480}>
              <TextField
                fullWidth
                type="password"
                autoComplete="off"
                label={connected ? "New API key" : "API key"}
                placeholder="Your Clay API key"
                value={apiKey}
                onChange={({ target }) => setApiKey(target.value)}
              />
            </Box>
            {errorMessage ? (
              <Typography
                variant="smallTextParagraphs"
                sx={({ palette }) => ({
                  color: palette.red[70],
                  display: "block",
                  mb: 2,
                })}
              >
                {errorMessage}
              </Typography>
            ) : null}
            <Stack direction="row" alignItems="center" gap={2}>
              <Button
                size="small"
                type="submit"
                loading={connecting}
                disabled={connecting}
              >
                {connected ? "Replace key" : "Connect"}
              </Button>
              {keyReplaced ? (
                <Typography
                  variant="smallTextParagraphs"
                  role="status"
                  sx={({ palette }) => ({ color: palette.gray[70] })}
                >
                  Key replaced.
                </Typography>
              ) : null}
            </Stack>
          </Box>
        )}
      </SettingsPageContainer>

      <Dialog
        open={confirmingRemoval}
        onClose={() => setConfirmingRemoval(false)}
      >
        <DialogTitle variant="h5" sx={{ fontSize: 22 }}>
          Remove your connection to Clay?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            HASH will erase your Clay API key. Flows you run and schedules you
            created will fail at any step that looks something up with Clay,
            until you connect it again.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ justifyContent: "space-between", px: 3, pb: 3 }}>
          <Button
            variant="secondary"
            size="small"
            onClick={() => setConfirmingRemoval(false)}
          >
            Cancel
          </Button>
          <Button
            autoFocus
            variant="danger"
            size="small"
            loading={disconnecting}
            disabled={disconnecting}
            onClick={() => {
              void removeConnection();
            }}
          >
            Remove
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};

ClayIntegrationPage.getLayout = (page) => getSettingsLayout(page);

export default ClayIntegrationPage;
