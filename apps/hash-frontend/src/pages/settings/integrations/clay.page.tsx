import { useState } from "react";

import { TextField } from "@hashintel/design-system";
import {
  clayConnectionPath,
  clayRoutineLabels,
  getInvalidClayRoutineIdMessage,
  isValidClayRoutineId,
} from "@local/hash-isomorphic-utils/clay-integration";

import { getSettingsLayout } from "../../shared/settings-layout";
import { useEnabledFeatureFlags } from "../../shared/use-enabled-feature-flags";
import { KeyConnectionPage } from "./shared/key-connection-page";
import { useKeyConnection } from "./shared/use-key-connection";

import type { NextPageWithLayout } from "../../../shared/layout";
import type {
  ClayConnectionResponse,
  ClayRoutineField,
  ConnectClayRequest,
} from "@local/hash-isomorphic-utils/clay-integration";

type ClayConnectionSettings = Exclude<
  ClayConnectionResponse,
  { error: string }
>;

const routineFields = Object.keys(clayRoutineLabels) as ClayRoutineField[];

type RoutineIds = Record<ClayRoutineField, string>;

const ClayIntegrationPage: NextPageWithLayout = () => {
  const { clayIntegration: enabled } = useEnabledFeatureFlags();

  const [apiKey, setApiKey] = useState("");

  /** The routine IDs the user has typed over the saved ones. */
  const [routineIdEdits, setRoutineIdEdits] = useState<Partial<RoutineIds>>({});

  const keyConnection = useKeyConnection<
    ClayConnectionSettings,
    ConnectClayRequest
  >({
    path: clayConnectionPath,
    enabled,
    resetForm: () => {
      setApiKey("");
      setRoutineIdEdits({});
    },
  });

  const { connection } = keyConnection;

  const savedRoutineIds: RoutineIds = {
    enrichCompanyRoutineId: connection?.enrichCompanyRoutineId ?? "",
    enrichPersonRoutineId: connection?.enrichPersonRoutineId ?? "",
  };
  const routineIds: RoutineIds = { ...savedRoutineIds, ...routineIdEdits };

  const changedRoutineFields = routineFields.filter(
    (field) => routineIds[field].trim() !== savedRoutineIds[field],
  );
  const trimmedApiKey = apiKey.trim();

  const saveConnection = () => {
    if (!connection && !trimmedApiKey) {
      keyConnection.setErrorMessage("Please enter your Clay API key.");
      return;
    }

    if (routineFields.every((field) => !routineIds[field].trim())) {
      keyConnection.setErrorMessage(
        "Please enter at least one routine ID: the one for each kind of step you use.",
      );
      return;
    }

    const invalidField = routineFields.find((field) => {
      const routineId = routineIds[field].trim();
      return routineId && !isValidClayRoutineId(routineId);
    });

    if (invalidField) {
      keyConnection.setErrorMessage(
        getInvalidClayRoutineIdMessage(invalidField),
      );
      return;
    }

    /* An emptied routine ID is sent empty, which removes it. */
    void keyConnection.save({
      ...(trimmedApiKey ? { apiKey: trimmedApiKey } : {}),
      ...Object.fromEntries(
        changedRoutineFields.map((field) => [field, routineIds[field].trim()]),
      ),
    });
  };

  return (
    <KeyConnectionPage
      name="Clay"
      subHeading="Enrich companies and people in flows using your Clay account"
      enabled={enabled}
      keyConnection={keyConnection}
      intro={
        <>
          {connection
            ? "Lookups use your Clay credits. Your saved API key isn't shown; leave it blank to keep it."
            : "Lookups run on your Clay account and use your Clay credits."}{" "}
          Add the routine ID for each kind of step you use, from your Clay
          workspace, including the function: prefix.
        </>
      }
      dirty={trimmedApiKey !== "" || changedRoutineFields.length > 0}
      onSubmit={saveConnection}
      removalWarning="HASH will erase your saved Clay API key and routines configuration. Flows using Clay steps will fail until you reconnect."
    >
      <TextField
        fullWidth
        type="password"
        autoComplete="off"
        label="API key"
        placeholder={
          connection ? "Leave blank to keep current" : "Your Clay API key"
        }
        helperText={
          connection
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
            setRoutineIdEdits((current) => ({
              ...current,
              [field]: target.value,
            }))
          }
        />
      ))}
    </KeyConnectionPage>
  );
};

ClayIntegrationPage.getLayout = (page) => getSettingsLayout(page);

export default ClayIntegrationPage;
