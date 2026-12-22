import { Box, useTheme } from "@mui/material";

import { LoadingSpinner } from "@hashintel/design-system";
import { formatNumber } from "@local/hash-isomorphic-utils/format-number";

import type { FunctionComponent } from "react";

type QueryCountProps = {
  compact?: boolean;
  count: number | null | undefined;
  loading: boolean;
  noun: { singular: string; plural: string };
};

export const QueryCount: FunctionComponent<QueryCountProps> = ({
  compact = false,
  count,
  loading,
  noun,
}) => {
  const theme = useTheme();

  if (!loading && count == null) {
    return null;
  }

  const number = count == null ? "" : formatNumber(count);
  const label = loading
    ? "Loading"
    : `${number} ${count === 1 ? noun.singular : noun.plural}`;

  return (
    <Box
      role="status"
      aria-label={label}
      title={compact ? label : undefined}
      sx={{
        display: "flex",
        alignItems: "center",
        alignSelf: "center",
        gap: 0.75,
        color: compact ? "gray.80" : "gray.70",
        fontSize: compact ? 12 : 13,
        fontWeight: 500,
        ...(compact &&
          !loading && {
            px: 1,
            minWidth: 24,
            borderRadius: "10px",
            bgcolor: "gray.20",
            fontVariantNumeric: "tabular-nums",
            lineHeight: "20px",
            justifyContent: "center",
          }),
      }}
    >
      {loading && <LoadingSpinner size={14} color={theme.palette.blue[70]} />}
      {compact ? !loading && number : label}
    </Box>
  );
};
