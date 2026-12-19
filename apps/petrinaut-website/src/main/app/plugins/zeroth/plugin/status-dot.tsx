import { cva } from "@hashintel/ds-helpers/css";

import type { ZerothConnection } from "./connection";

const dotStyle = cva({
  base: {
    display: "inline-block",
    flexShrink: "0",
    width: "[8px]",
    height: "[8px]",
    borderRadius: "full",
  },
  variants: {
    status: {
      idle: { backgroundColor: "neutral.s60" },
      connecting: { backgroundColor: "blue.s90" },
      connected: { backgroundColor: "green.s100" },
      failed: { backgroundColor: "red.s100" },
    },
  },
});

/** A dot in the colour of the connection's status. The text beside it says the same. */
export const StatusDot = ({
  status,
}: {
  status: ZerothConnection["status"];
}) => <span aria-hidden className={dotStyle({ status })} />;
