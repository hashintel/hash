import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { zerothBridgeOrigin } from "@local/petrinaut-zeroth";

import {
  describeZerothConnection,
  isZerothConnectionOpen,
  type ZerothConnection,
} from "./connection";
import { StatusDot } from "./status-dot";

import type { ReactNode } from "react";

/** The command that starts the CLI, from a checkout of the repository. */
const startCommand = "yarn workspace @local/petrinaut-zeroth serve";

const panelStyle = css({
  display: "flex",
  alignItems: "stretch",
  gap: "6",
  height: "[100%]",
  minHeight: "[0]",
  padding: "4",
  fontSize: "sm",
  color: "neutral.s120",
});

const connectionStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "3",
  flexShrink: "0",
  width: "[280px]",
});

const statusStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  fontWeight: "medium",
});

const detailStyle = css({
  color: "neutral.s100",
  lineHeight: "[20px]",
});

const codeStyle = css({
  padding: "2",
  borderRadius: "md",
  backgroundColor: "neutral.s10",
  fontFamily: "mono",
  fontSize: "xs",
  userSelect: "all",
});

const factsStyle = css({
  display: "grid",
  gridTemplateColumns: "[auto 1fr]",
  columnGap: "4",
  rowGap: "1",
  margin: "0",
  "& dt": { color: "neutral.s90" },
  "& dd": { margin: "0" },
});

/**
 * The Zeroth tab of the bottom panel: the connection, what the CLI exposes
 * and how to start it, beside `children`, what the CLI made of the net.
 */
export const ZerothPanel = ({
  connection,
  onConnect,
  onDisconnect,
  children,
}: {
  connection: ZerothConnection;
  onConnect: () => void;
  onDisconnect: () => void;
  children?: ReactNode;
}) => {
  const { label, detail } = describeZerothConnection(connection);

  return (
    <div className={panelStyle}>
      <section aria-label="Zeroth connection" className={connectionStyle}>
        <div className={statusStyle} role="status">
          <StatusDot status={connection.status} />
          {label}
        </div>
        <p className={detailStyle}>{detail}</p>

        {connection.status === "connected" ? (
          <dl className={factsStyle}>
            <dt>Address</dt>
            <dd>{zerothBridgeOrigin}</dd>
            <dt>Protocol</dt>
            <dd>{connection.hello.protocol}</dd>
            <dt>Capabilities</dt>
            <dd>
              {connection.hello.capabilities.length === 0
                ? "None yet."
                : connection.hello.capabilities.join(", ")}
            </dd>
          </dl>
        ) : null}

        {connection.status === "failed" &&
        connection.failure.kind === "no-answer" ? (
          <code className={codeStyle}>{startCommand}</code>
        ) : null}

        {isZerothConnectionOpen(connection) ? (
          <Button size="sm" variant="subtle" onClick={onDisconnect}>
            Disconnect
          </Button>
        ) : (
          <Button size="sm" onClick={onConnect}>
            Connect
          </Button>
        )}
      </section>
      {children}
    </div>
  );
};
