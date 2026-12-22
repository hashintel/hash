import { Box } from "@mui/material";

import { ListHeader } from "../list-page";

import type { ListHeaderProps } from "../list-page";
import type { FunctionComponent, ReactNode } from "react";

/**
 * Fallback height for the header (floating top row + grey bar), used in the
 * available-height calculation until the content position is measured.
 */
export const visualizerHeaderHeight = 94;

type VisualizerHeaderProps = {
  listHeader?: ListHeaderProps;
  topLeft?: ReactNode;
  topRight?: ReactNode;
  bottomLeft: ReactNode;
  bottomRight?: ReactNode;
};

export const VisualizerHeader: FunctionComponent<VisualizerHeaderProps> = ({
  listHeader,
  topLeft,
  topRight,
  bottomLeft,
  bottomRight,
}) => {
  const fullWidth = !!listHeader;
  return (
    <Box sx={{ display: "flex", flexDirection: "column", gap: 1 }}>
      {listHeader && <ListHeader {...listHeader} count={topLeft} />}
      {topLeft !== undefined || topRight !== undefined ? (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            columnGap: 1.5,
            ...(fullWidth && {
              px: 4,
              pt: 1,
              borderTop: 1,
              borderColor: "gray.20",
            }),
          }}
        >
          <Box sx={{ alignSelf: fullWidth ? "center" : "flex-end" }}>
            {!listHeader && topLeft}
          </Box>
          <Box sx={{ display: "flex", alignItems: "center", columnGap: 1.5 }}>
            {topRight}
          </Box>
        </Box>
      ) : null}
      <Box
        sx={{
          display: "flow-root",
          background: ({ palette }) =>
            fullWidth ? "transparent" : palette.gray[20],
          borderWidth: fullWidth ? "1px 0" : 1,
          borderStyle: "solid",
          borderColor: ({ palette }) => palette.gray[fullWidth ? 20 : 30],
          px: fullWidth ? 4 : 1.5,
          py: 1,
          borderTopLeftRadius: fullWidth ? 0 : "6px",
          borderTopRightRadius: fullWidth ? 0 : "6px",
          minHeight: 52,
        }}
      >
        {bottomRight ? (
          <Box sx={{ float: "right", ml: 1, my: 0.5 }}>{bottomRight}</Box>
        ) : null}
        {bottomLeft}
      </Box>
    </Box>
  );
};
