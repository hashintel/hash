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
import { useState } from "react";

import { Button } from "../../../../shared/ui";
import { IntegrationIconTile } from "../../integrations.page/integration-icon-tile";
import { SettingsPageContainer } from "../../shared/settings-page-container";

import type { KeyConnection } from "./use-key-connection";
import type { ReactNode } from "react";

/**
 * The settings page of an integration the user connects with a key of theirs: its heading, the form's buttons and
 * error, and the dialog that confirms removing the connection. The integration's page gives it the form's fields.
 */
export const KeyConnectionPage = ({
  name,
  subHeading,
  enabled,
  keyConnection: {
    settings,
    connection,
    errorMessage,
    pending,
    remove,
    discard,
  },
  intro,
  dirty,
  onSubmit,
  removalWarning,
  children,
}: {
  /** The integration's name in the integrations catalog. */
  name: string;
  subHeading: string;
  /** Whether the user has the integration's feature flag. */
  enabled: boolean;
  keyConnection: KeyConnection<{ connected: boolean }, never>;
  /** What the user should know before filling in the form. */
  intro: ReactNode;
  /** Whether the user has typed something to save. */
  dirty: boolean;
  /** Checks what the user typed and saves it. */
  onSubmit: () => void;
  /** What removing the connection erases and stops, for the dialog that confirms it. */
  removalWarning: string;
  /** The form's fields. */
  children: ReactNode;
}) => {
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);

  const saving = pending === "saving";
  const removing = pending === "removing";

  return (
    <>
      <NextSeo title={name} />

      <SettingsPageContainer
        heading={
          <>
            <Box component="span" sx={{ lineHeight: 0, mr: 2 }}>
              <IntegrationIconTile name={name} tileSize={42} />
            </Box>
            {name}
          </>
        }
        subHeading={subHeading}
        sectionLabel={
          !enabled || typeof settings !== "object"
            ? undefined
            : connection
              ? "Connected"
              : "Set up connection"
        }
        topRightElement={
          enabled && (connection || settings === "failed") ? (
            <Button
              variant="secondary"
              size="xs"
              disabled={saving}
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
              The {name} integration isn't enabled for your account.
            </Typography>
          </Box>
        ) : settings === "loading" ? null : settings === "failed" ? (
          <Box px={5} py={4}>
            <Typography
              variant="smallTextParagraphs"
              sx={({ palette }) => ({ color: palette.red[70] })}
            >
              {errorMessage ??
                `Couldn't load your ${name} connection. Refresh the page to try again.`}
            </Typography>
          </Box>
        ) : (
          <Box
            component="form"
            px={5}
            py={4}
            onSubmit={(event) => {
              event.preventDefault();

              if (dirty) {
                onSubmit();
              }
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
              {intro}
            </Typography>
            <Stack
              component="fieldset"
              disabled={saving || removing}
              gap={2.5}
              mb={2.5}
              maxWidth={480}
              sx={{ border: 0, p: 0, mx: 0, minWidth: 0 }}
            >
              {children}
            </Stack>
            <Stack direction="row" spacing={2}>
              <Button
                type="submit"
                loading={saving}
                disabled={!dirty || saving}
              >
                {connection ? "Update" : "Connect"}
              </Button>
              {connection ? (
                <Button
                  type="button"
                  variant="tertiary"
                  disabled={!dirty || saving}
                  onClick={discard}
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
          if (!removing) {
            setConfirmingRemoval(false);
          }
        }}
      >
        <DialogTitle variant="h5" sx={{ fontSize: 22 }}>
          Remove {name} connection?
        </DialogTitle>
        <DialogContent>
          <DialogContentText>{removalWarning}</DialogContentText>
        </DialogContent>
        <DialogActions sx={{ justifyContent: "space-between", px: 3, pb: 3 }}>
          <Button
            variant="secondary"
            size="small"
            disabled={removing}
            onClick={() => setConfirmingRemoval(false)}
          >
            Cancel
          </Button>
          <Button
            autoFocus
            variant="danger"
            size="small"
            loading={removing}
            disabled={removing}
            onClick={() => {
              void remove().finally(() => setConfirmingRemoval(false));
            }}
          >
            Remove
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
