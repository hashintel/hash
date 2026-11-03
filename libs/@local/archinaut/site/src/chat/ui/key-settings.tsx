/**
 * The provider keys, under `archinaut dev`: each provider that needs one,
 * whether the server holds it, and a field to give or remove it. A key
 * goes to the dev server and stays in its memory; it is never sent back.
 */

import { useState } from "react";

import { refreshAgent } from "../agent-store";
import { agentClient } from "../client";

import type { CatalogueEntry } from "../protocol";

const KeyRow = ({ entry }: { entry: CatalogueEntry }) => {
  const [key, setKey] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async (value: string): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await agentClient.updateSettings({
        credentials: { [entry.provider]: value },
      });
      setKey("");
      await refreshAgent();
      setPending(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setPending(false);
    }
  };
  return (
    <form
      className="pnd-chat-key"
      onSubmit={(event) => {
        event.preventDefault();
        if (key.trim() !== "") {
          void save(key.trim());
        }
      }}
    >
      <div className="pnd-chat-key-head">
        <span>{entry.label}</span>
        <span
          className="pnd-chat-key-state"
          data-ready={entry.ready ? "" : undefined}
        >
          {entry.ready
            ? "Key set"
            : `No key: set ${entry.credentialEnv} or add one`}
        </span>
      </div>
      <div className="pnd-chat-key-row">
        <input
          type="password"
          autoComplete="off"
          spellCheck={false}
          aria-label={`${entry.label} key`}
          placeholder={entry.ready ? "Replace the key" : "Paste a key"}
          value={key}
          onChange={(event) => setKey(event.currentTarget.value)}
        />
        <button
          type="submit"
          className="pnd-chat-button"
          disabled={pending || key.trim() === ""}
        >
          Save
        </button>
        {entry.ready ? (
          <button
            type="button"
            className="pnd-chat-button"
            disabled={pending}
            onClick={() => void save("")}
          >
            Remove
          </button>
        ) : null}
      </div>
      {error === null ? null : (
        <p className="pnd-chat-error" role="alert">
          {error}
        </p>
      )}
    </form>
  );
};

export const KeySettings = ({ catalogue }: { catalogue: CatalogueEntry[] }) => (
  <section className="pnd-chat-settings" aria-label="Model keys">
    <p>
      Keys stay in the dev server's memory until it stops. They are never sent
      back to the page.
    </p>
    {catalogue
      .filter((entry) => entry.credentialEnv !== null)
      .map((entry) => (
        <KeyRow key={entry.provider} entry={entry} />
      ))}
  </section>
);
