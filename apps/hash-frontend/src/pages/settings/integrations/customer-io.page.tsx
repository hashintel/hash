import { useState } from "react";

import { TextField } from "@hashintel/design-system";
import {
  customerIoConnectionPath,
  customerIoRegionLabels,
  getCustomerIoRegionFromKey,
  invalidCustomerIoKeyMessage,
} from "@local/hash-isomorphic-utils/customer-io-integration";

import { getSettingsLayout } from "../../shared/settings-layout";
import { useEnabledFeatureFlags } from "../../shared/use-enabled-feature-flags";
import { KeyConnectionPage } from "./shared/key-connection-page";
import { useKeyConnection } from "./shared/use-key-connection";

import type { NextPageWithLayout } from "../../../shared/layout";
import type {
  ConnectCustomerIoRequest,
  CustomerIoConnectionSettings,
} from "@local/hash-isomorphic-utils/customer-io-integration";

const CustomerIoIntegrationPage: NextPageWithLayout = () => {
  const { customerIoIntegration: enabled } = useEnabledFeatureFlags();

  const [privateKey, setPrivateKey] = useState("");
  const trimmedKey = privateKey.trim();

  const keyConnection = useKeyConnection<
    CustomerIoConnectionSettings,
    ConnectCustomerIoRequest
  >({
    path: customerIoConnectionPath,
    enabled,
    resetForm: () => setPrivateKey(""),
  });

  const { connection } = keyConnection;

  return (
    <KeyConnectionPage
      name="Customer.io"
      subHeading="Find and update people in Customer.io from your flows"
      enabled={enabled}
      keyConnection={keyConnection}
      intro={
        connection ? (
          <>
            Connected to <strong>{connection.workspace.name}</strong> (
            {customerIoRegionLabels[connection.workspace.region]}). Flows you
            run or schedule use this workspace. To switch to another one, paste
            its private key.
          </>
        ) : (
          "Paste a private key from the workspace your flows should use. Connecting doesn't change anything in Customer.io."
        )
      }
      dirty={trimmedKey !== ""}
      onSubmit={() => {
        if (!getCustomerIoRegionFromKey(trimmedKey)) {
          keyConnection.setErrorMessage(invalidCustomerIoKeyMessage);
          return;
        }

        void keyConnection.save({ privateKey: trimmedKey });
      }}
      removalWarning="Your private key will be deleted from HASH. Flows that use Customer.io will stop working until you connect again."
    >
      <TextField
        fullWidth
        type="password"
        autoComplete="off"
        label="Private key"
        placeholder="sk_..."
        helperText={
          connection
            ? undefined
            : "Create one in Customer.io under Account Settings → API Credentials."
        }
        value={privateKey}
        onChange={({ target }) => setPrivateKey(target.value)}
      />
    </KeyConnectionPage>
  );
};

CustomerIoIntegrationPage.getLayout = (page) => getSettingsLayout(page);

export default CustomerIoIntegrationPage;
