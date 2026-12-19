import { Button } from "@hashintel/ds-components";

import {
  describeZerothConnection,
  isZerothConnectionOpen,
  type ZerothConnection,
} from "./connection";
import { StatusDot } from "./status-dot";

/** The top bar's Zeroth button: shows the connection's status, and connects or disconnects. */
export const ZerothStatusButton = ({
  connection,
  onConnect,
  onDisconnect,
}: {
  connection: ZerothConnection;
  onConnect: () => void;
  onDisconnect: () => void;
}) => {
  const open = isZerothConnectionOpen(connection);
  const { label } = describeZerothConnection(connection);

  return (
    <Button
      aria-label={`Zeroth: ${label}`}
      pressed={open}
      prefix={<StatusDot status={connection.status} />}
      size="sm"
      tooltip={
        open
          ? `Zeroth: ${label}. Click to disconnect.`
          : `Zeroth: ${label}. Click to connect to the CLI on this computer.`
      }
      variant="ghost"
      onClick={open ? onDisconnect : onConnect}
    >
      Zeroth
    </Button>
  );
};
