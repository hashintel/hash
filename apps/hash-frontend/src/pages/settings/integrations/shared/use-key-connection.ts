import { useCallback, useEffect, useRef, useState } from "react";

import { apiOrigin } from "@local/hash-isomorphic-utils/environment";

/** The user's saved connection at the API's `path`, without its key, or `null` if it couldn't be read. */
export const fetchKeyConnection = async <Settings>(
  path: string,
): Promise<Settings | null> => {
  const response = await fetch(`${apiOrigin}${path}`, {
    credentials: "include",
  }).catch(() => null);

  if (!response?.ok) {
    return null;
  }

  return (await response.json().catch(() => null)) as Settings | null;
};

/**
 * Saves `request` as the connection at the API's `path`, or removes the connection if there is none.
 *
 * @returns `null` if it worked, or else the failure, with the API's account of it if the API gave one
 */
const changeKeyConnection = async (
  path: string,
  request: unknown,
): Promise<{ reason?: string } | null> => {
  const response = await fetch(`${apiOrigin}${path}`, {
    method: request ? "POST" : "DELETE",
    credentials: "include",
    headers: request ? { "Content-Type": "application/json" } : undefined,
    body: request ? JSON.stringify(request) : undefined,
  }).catch(() => null);

  if (response?.ok) {
    return null;
  }

  const reply = (await response?.json().catch(() => null)) as
    | { error?: string }
    | null
    | undefined;

  return { reason: reply?.error };
};

const isConnected = <Settings extends { connected: boolean }>(
  settings: Settings,
): settings is Settings & { connected: true } => settings.connected;

export type KeyConnection<
  Settings extends { connected: boolean },
  ConnectRequest,
> = {
  settings: Settings | "loading" | "failed";
  /** The saved connection, or `null` if there is none or it hasn't loaded. */
  connection: (Settings & { connected: true }) | null;
  errorMessage: string | null;
  setErrorMessage: (errorMessage: string | null) => void;
  /** The change being made to the connection, during which no other can start. */
  pending: "saving" | "removing" | null;
  save: (request: ConnectRequest) => Promise<void>;
  remove: () => Promise<void>;
  /** Drops what the user typed, and any error it caused. */
  discard: () => void;
};

/**
 * A connection the user makes by giving HASH a key of theirs, as its settings page reads and changes it through the
 * API's REST route at `path`. A change that fails leaves the saved connection as it was, so the page keeps showing it.
 *
 * @param resetForm empties the page's fields, once a change has been saved or the user discards what they typed
 */
export const useKeyConnection = <
  Settings extends { connected: boolean },
  ConnectRequest extends object,
>({
  path,
  enabled,
  resetForm,
}: {
  path: string;
  enabled: boolean;
  resetForm: () => void;
}): KeyConnection<Settings, ConnectRequest> => {
  const [settings, setSettings] = useState<Settings | "loading" | "failed">(
    "loading",
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [pending, setPending] = useState<"saving" | "removing" | null>(null);

  // React state lags a same-tick second submit
  const submittingRef = useRef(false);

  const load = useCallback(async () => {
    setSettings((await fetchKeyConnection<Settings>(path)) ?? "failed");
  }, [path]);

  useEffect(() => {
    if (enabled) {
      void load();
    }
  }, [enabled, load]);

  const change = async (request: ConnectRequest | null) => {
    if (submittingRef.current) {
      return;
    }

    setErrorMessage(null);
    submittingRef.current = true;
    setPending(request ? "saving" : "removing");

    try {
      const failure = await changeKeyConnection(path, request);

      if (failure) {
        setErrorMessage(
          failure.reason ??
            `Something went wrong ${request ? "saving" : "removing"} the connection. Please try again.`,
        );
        return;
      }

      await load();
      resetForm();
    } finally {
      submittingRef.current = false;
      setPending(null);
    }
  };

  return {
    settings,
    connection:
      typeof settings === "object" && isConnected(settings) ? settings : null,
    errorMessage,
    setErrorMessage,
    pending,
    save: change,
    remove: () => change(null),
    discard: () => {
      resetForm();
      setErrorMessage(null);
    },
  };
};
