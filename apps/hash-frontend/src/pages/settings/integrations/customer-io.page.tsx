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
import { useCallback, useEffect, useRef, useState } from "react";

import { TextField } from "@hashintel/design-system";
import {
  customerIoConnectionPath,
  getCustomerIoRegionFromKey,
  invalidCustomerIoKeyMessage,
} from "@local/hash-isomorphic-utils/customer-io-integration";
import { apiOrigin } from "@local/hash-isomorphic-utils/environment";

import { Button } from "../../../shared/ui";
import { getSettingsLayout } from "../../shared/settings-layout";
import { useEnabledFeatureFlags } from "../../shared/use-enabled-feature-flags";
import { IntegrationIconTile } from "../integrations.page/integration-icon-tile";
import { SettingsPageContainer } from "../shared/settings-page-container";

import type { NextPageWithLayout } from "../../../shared/layout";
import type {
  ConnectCustomerIoRequest,
  ConnectCustomerIoResponse,
  CustomerIoConnectionResponse,
  CustomerIoRegion,
  DisconnectCustomerIoResponse,
} from "@local/hash-isomorphic-utils/customer-io-integration";

type CustomerIoConnectionSettings = Exclude<
  CustomerIoConnectionResponse,
  { error: string }
>;

const regionLabels: Record<CustomerIoRegion, string> = {
  eu: "EU data center",
  us: "US data center",
};

/**
 * Connects Customer.io with `privateKey`, or removes the connection if it is `null`.
 *
 * @returns `null` if it worked, or else the failure, with the API's account of it if the API gave one
 */
const changeCustomerIoConnection = async (
  privateKey: string | null,
): Promise<{ reason?: string } | null> => {
  const response = await fetch(`${apiOrigin}${customerIoConnectionPath}`, {
    method: privateKey ? "POST" : "DELETE",
    credentials: "include",
    headers: privateKey ? { "Content-Type": "application/json" } : undefined,
    body: privateKey
      ? JSON.stringify({ privateKey } satisfies ConnectCustomerIoRequest)
      : undefined,
  }).catch(() => null);

  if (response?.ok) {
    return null;
  }

  const reply = (await response?.json().catch(() => null)) as
    | ConnectCustomerIoResponse
    | DisconnectCustomerIoResponse
    | null
    | undefined;

  return { reason: reply && "error" in reply ? reply.error : undefined };
};

/** The user's saved Customer.io connection, without its private key, or `null` if it couldn't be read. */
const fetchCustomerIoConnection =
  async (): Promise<CustomerIoConnectionSettings | null> => {
    const response = await fetch(`${apiOrigin}${customerIoConnectionPath}`, {
      credentials: "include",
    }).catch(() => null);

    if (!response?.ok) {
      return null;
    }

    return (await response
      .json()
      .catch(() => null)) as CustomerIoConnectionSettings | null;
  };

const CustomerIoIntegrationPage: NextPageWithLayout = () => {
  const { customerIoIntegration: enabled } = useEnabledFeatureFlags();

  const [settings, setSettings] = useState<
    CustomerIoConnectionSettings | "loading" | "failed"
  >("loading");

  const [privateKey, setPrivateKey] = useState("");

  const loadSettings = useCallback(async () => {
    setSettings((await fetchCustomerIoConnection()) ?? "failed");
  }, []);

  useEffect(() => {
    if (enabled) {
      void loadSettings();
    }
  }, [enabled, loadSettings]);

  const loading = settings === "loading";
  const connection =
    typeof settings === "object" && settings.connected ? settings : null;

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // React state lags a same-tick second submit
  const submittingRef = useRef(false);

  const saveConnection = async () => {
    const trimmedKey = privateKey.trim();

    if (submittingRef.current || !trimmedKey) {
      return;
    }

    if (!getCustomerIoRegionFromKey(trimmedKey)) {
      setErrorMessage(invalidCustomerIoKeyMessage);
      return;
    }

    setErrorMessage(null);
    submittingRef.current = true;
    setConnecting(true);

    try {
      const failure = await changeCustomerIoConnection(trimmedKey);

      /* A key that fails leaves the saved connection as it was, so the page keeps showing it. */
      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong saving the connection. Please try again.",
        );
        return;
      }

      setPrivateKey("");

      await loadSettings();
    } finally {
      submittingRef.current = false;
      setConnecting(false);
    }
  };

  const removeConnection = async () => {
    if (submittingRef.current) {
      return;
    }

    setErrorMessage(null);
    submittingRef.current = true;
    setDisconnecting(true);

    try {
      const failure = await changeCustomerIoConnection(null);

      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong removing the connection. Please try again.",
        );
        return;
      }

      setPrivateKey("");

      await loadSettings();
    } finally {
      submittingRef.current = false;
      setDisconnecting(false);
      setConfirmingRemoval(false);
    }
  };

  return (
    <>
      <NextSeo title="Customer.io" />

      <SettingsPageContainer
        heading={
          <>
            <Box component="span" sx={{ lineHeight: 0, mr: 2 }}>
              <IntegrationIconTile name="Customer.io" tileSize={42} />
            </Box>
            Customer.io
          </>
        }
        subHeading="Find, read and update people in flows using your Customer.io workspace"
        sectionLabel={
          !enabled || typeof settings !== "object"
            ? undefined
            : connection
              ? "Connected"
              : "Set up connection"
        }
        topRightElement={
          enabled && connection ? (
            <Button
              variant="secondary"
              size="xs"
              disabled={connecting}
              onClick={() => setConfirmingRemoval(true)}
              // match the heading's mt={-1} so flex centering aligns both
              sx={{ mt: -1 }}
            >
              Remove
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
              The Customer.io integration isn't enabled for your account.
            </Typography>
          </Box>
        ) : loading ? null : settings === "failed" ? (
          <Box px={5} py={4}>
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({ color: palette.red[70] })}
            >
              Couldn't load your Customer.io connection. Refresh the page to try
              again.
            </Typography>
          </Box>
        ) : (
          <Box
            component="form"
            px={5}
            py={4}
            onSubmit={(event) => {
              event.preventDefault();
              void saveConnection();
            }}
          >
            {connection ? (
              <Box
                sx={({ palette }) => ({
                  border: `1px solid ${palette.gray[20]}`,
                  borderRadius: 1.5,
                  px: 2.5,
                  py: 2,
                  mb: 3,
                  maxWidth: 480,
                })}
              >
                <Typography
                  variant="microText"
                  sx={({ palette }) => ({
                    color: palette.gray[70],
                    display: "block",
                    fontWeight: 500,
                    mb: 0.5,
                  })}
                >
                  Workspace
                </Typography>
                <Typography
                  sx={({ palette }) => ({
                    color: palette.gray[90],
                    fontSize: 16,
                    fontWeight: 600,
                  })}
                >
                  {connection.workspace.name}
                </Typography>
                <Typography
                  variant="smallTextParagraphs"
                  sx={({ palette }) => ({ color: palette.gray[70] })}
                >
                  {regionLabels[connection.workspace.region]} · Workspace ID{" "}
                  {connection.workspace.id}
                </Typography>
              </Box>
            ) : null}
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({
                color: palette.gray[70],
                display: "block",
                mb: 3,
              })}
            >
              {connection
                ? "Flows use this workspace when you run them or schedule them. Your saved private key isn't shown. To use another workspace, enter its private key."
                : "Flows use your workspace when you run them or schedule them. HASH checks that the key can read your segments, and never changes a person while connecting."}
            </Typography>
            <Box mb={2.5} maxWidth={480}>
              <TextField
                fullWidth
                type="password"
                autoComplete="off"
                label={connection ? "New private key" : "Private key"}
                placeholder="sk_eu_... or sk_us_..."
                helperText="Create one in Customer.io under Account Settings → API Credentials, as a private key."
                value={privateKey}
                onChange={({ target }) => setPrivateKey(target.value)}
              />
            </Box>
            <Stack direction="row" spacing={2}>
              <Button
                type="submit"
                loading={connecting}
                disabled={!privateKey.trim() || connecting}
              >
                {connection ? "Replace key" : "Connect"}
              </Button>
              {connection ? (
                <Button
                  type="button"
                  variant="tertiary"
                  disabled={!privateKey || connecting}
                  onClick={() => {
                    setPrivateKey("");
                    setErrorMessage(null);
                  }}
                >
                  Discard
                </Button>
              ) : null}
            </Stack>
            {errorMessage ? (
              <Typography sx={{ color: "red.60", mt: 1 }}>
                {errorMessage}
              </Typography>
            ) : null}
          </Box>
        )}
      </SettingsPageContainer>

      <Dialog
        open={confirmingRemoval}
        onClose={() => {
          if (!disconnecting) {
            setConfirmingRemoval(false);
          }
        }}
      >
        <DialogTitle variant="h5" sx={{ fontSize: 22 }}>
          Remove Customer.io connection?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            HASH will erase your saved Customer.io private key. Flows using
            Customer.io steps will fail until you reconnect.
          </DialogContentText>
        </DialogContent>
        <DialogActions sx={{ justifyContent: "space-between", px: 3, pb: 3 }}>
          <Button
            variant="secondary"
            size="small"
            disabled={disconnecting}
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

CustomerIoIntegrationPage.getLayout = (page) => getSettingsLayout(page);

export default CustomerIoIntegrationPage;
