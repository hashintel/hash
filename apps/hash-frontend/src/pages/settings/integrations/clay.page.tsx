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
  clayConnectionPath,
  clayRoutineLabels,
  getInvalidClayRoutineIdMessage,
  isValidClayRoutineId,
} from "@local/hash-isomorphic-utils/clay-integration";
import { apiOrigin } from "@local/hash-isomorphic-utils/environment";

import { Button } from "../../../shared/ui";
import { getSettingsLayout } from "../../shared/settings-layout";
import { useEnabledFeatureFlags } from "../../shared/use-enabled-feature-flags";
import { IntegrationIconTile } from "../integrations.page/integration-icon-tile";
import { SettingsPageContainer } from "../shared/settings-page-container";

import type { NextPageWithLayout } from "../../../shared/layout";
import type {
  ClayConnectionResponse,
  ClayRoutineField,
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
    headers: connection ? { "Content-Type": "application/json" } : undefined,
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

type ClayConnectionSettings = Exclude<
  ClayConnectionResponse,
  { error: string }
>;

const routineFields = Object.keys(clayRoutineLabels) as ClayRoutineField[];

type RoutineIds = Record<ClayRoutineField, string>;

/** The routine IDs saved on the connection, as the form shows them. */
const savedRoutineIdsOf = (
  settings: ClayConnectionSettings | "loading" | "failed" | null,
): RoutineIds => {
  const connection =
    typeof settings === "object" && settings?.connected ? settings : null;

  return {
    enrichCompanyRoutineId: connection?.enrichCompanyRoutineId ?? "",
    enrichPersonRoutineId: connection?.enrichPersonRoutineId ?? "",
  };
};

/** The user's saved Clay connection, without its API key, or `null` if it couldn't be read. */
const fetchClayConnection =
  async (): Promise<ClayConnectionSettings | null> => {
    const response = await fetch(`${apiOrigin}${clayConnectionPath}`, {
      credentials: "include",
    }).catch(() => null);

    if (!response?.ok) {
      return null;
    }

    return (await response
      .json()
      .catch(() => null)) as ClayConnectionSettings | null;
  };

const ClayIntegrationPage: NextPageWithLayout = () => {
  const { clayIntegration: enabled } = useEnabledFeatureFlags();

  const [settings, setSettings] = useState<
    ClayConnectionSettings | "loading" | "failed"
  >("loading");

  const [apiKey, setApiKey] = useState("");
  const [routineIds, setRoutineIds] = useState<RoutineIds>(
    savedRoutineIdsOf(null),
  );

  const loadSettings = useCallback(async () => {
    const loaded = await fetchClayConnection();

    setSettings(loaded ?? "failed");
    setRoutineIds(savedRoutineIdsOf(loaded));
  }, []);

  useEffect(() => {
    if (enabled) {
      void loadSettings();
    }
  }, [enabled, loadSettings]);

  const loading = settings === "loading";
  const connected = typeof settings === "object" && settings.connected;
  const savedRoutineIds = savedRoutineIdsOf(settings);

  const changedRoutineFields = routineFields.filter(
    (field) => routineIds[field].trim() !== savedRoutineIds[field],
  );
  const isDirty = apiKey.trim() !== "" || changedRoutineFields.length > 0;

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  // React state lags a same-tick second submit
  const submittingRef = useRef(false);

  const saveConnection = async () => {
    if (submittingRef.current || !isDirty) {
      return;
    }

    const trimmedApiKey = apiKey.trim();

    if (!connected && !trimmedApiKey) {
      setErrorMessage("Please enter your Clay API key.");
      return;
    }

    if (routineFields.every((field) => !routineIds[field].trim())) {
      setErrorMessage(
        "Please enter at least one routine ID: the one for each kind of step you use.",
      );
      return;
    }

    const invalidField = routineFields.find((field) => {
      const routineId = routineIds[field].trim();
      return routineId && !isValidClayRoutineId(routineId);
    });

    if (invalidField) {
      setErrorMessage(getInvalidClayRoutineIdMessage(invalidField));
      return;
    }

    setErrorMessage(null);
    submittingRef.current = true;
    setConnecting(true);

    try {
      /* An emptied routine ID is sent empty, which removes it. */
      const payload: ConnectClayRequest = {
        ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
        ...Object.fromEntries(
          changedRoutineFields.map((field) => [
            field,
            routineIds[field].trim(),
          ]),
        ),
      };
      const failure = await changeClayConnection(payload);

      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong saving the connection. Please try again.",
        );
        return;
      }

      setApiKey("");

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
      const failure = await changeClayConnection(null);

      if (failure) {
        setErrorMessage(
          failure.reason ??
            "Something went wrong removing the connection. Please try again.",
        );
        return;
      }

      await loadSettings();
    } finally {
      submittingRef.current = false;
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
        subHeading="Enrich companies and people in flows using your Clay account"
        sectionLabel={
          !enabled || typeof settings !== "object"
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
              The Clay integration isn't enabled for your account.
            </Typography>
          </Box>
        ) : loading ? null : settings === "failed" ? (
          <Box px={5} py={4}>
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({ color: palette.red[70] })}
            >
              Couldn't load your Clay connection. Refresh the page to try again.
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
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({
                color: palette.gray[70],
                display: "block",
                mb: 3,
              })}
            >
              {connected
                ? "Lookups use your Clay credits. Your saved API key isn't shown; leave it blank to keep it."
                : "Lookups run on your Clay account and use your Clay credits."}{" "}
              Add the routine ID for each kind of step you use, from your Clay
              workspace, including the function: prefix.
            </Typography>
            <Stack gap={2.5} mb={2.5} maxWidth={480}>
              <TextField
                fullWidth
                type="password"
                autoComplete="off"
                label="API key"
                placeholder={
                  connected
                    ? "Leave blank to keep current"
                    : "Your Clay API key"
                }
                helperText={
                  connected
                    ? undefined
                    : "Create one in Clay under API and CLI → API keys."
                }
                value={apiKey}
                onChange={({ target }) => setApiKey(target.value)}
              />
              {routineFields.map((field) => (
                <TextField
                  key={field}
                  fullWidth
                  type="text"
                  autoComplete="off"
                  label={`${clayRoutineLabels[field]} routine ID`}
                  placeholder="function:t_..."
                  value={routineIds[field]}
                  onChange={({ target }) =>
                    setRoutineIds((current) => ({
                      ...current,
                      [field]: target.value,
                    }))
                  }
                />
              ))}
            </Stack>
            <Stack direction="row" spacing={2}>
              <Button
                type="submit"
                loading={connecting}
                disabled={!isDirty || connecting}
              >
                {connected ? "Update" : "Connect"}
              </Button>
              {connected ? (
                <Button
                  type="button"
                  variant="tertiary"
                  disabled={!isDirty || connecting}
                  onClick={() => {
                    setApiKey("");
                    setRoutineIds(savedRoutineIds);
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
          Remove Clay connection?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>
            HASH will erase your saved Clay API key and routines configuration.
            Flows using Clay steps will fail until you reconnect.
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

ClayIntegrationPage.getLayout = (page) => getSettingsLayout(page);

export default ClayIntegrationPage;
