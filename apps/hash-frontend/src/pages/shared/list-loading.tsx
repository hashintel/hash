import { Box, keyframes, Skeleton, Stack, useTheme } from "@mui/material";

import { LoadingSpinner } from "@hashintel/design-system";
import { gridRowHeight } from "@local/hash-isomorphic-utils/data-grid";

import { gridHeaderHeightWithBorder } from "../../components/grid/grid";
import {
  getCellHorizontalPadding,
  listGridSpacing,
} from "../../components/grid/utils";

const appear = keyframes({ from: { opacity: 0 }, to: { opacity: 1 } });

const sweep = keyframes({
  from: { transform: "translateX(-100%)" },
  to: { transform: "translateX(100%)" },
});

const { rowMarkerWidth, firstColumnLeftPadding } = listGridSpacing;

// Entity property columns aren't known until the first page arrives.
const entityColumns = [300, 220, 150, 200, 200, 200, 200, 200].map(
  (width, id) => ({ width, id }),
);
const barWidths = [52, 36, 63, 44, 56, 31, 47];

export const ListTableSkeleton = ({
  label,
  height,
  columns = entityColumns,
}: {
  label: string;
  height: string;
  columns?: { id: string | number; width: number }[];
}) => {
  const tracks = columns
    .map(({ width }, index) =>
      index === 0 ? `minmax(${width + rowMarkerWidth}px, 1fr)` : `${width}px`,
    )
    .join(" ");

  return (
    <Box
      role="status"
      aria-label={label}
      sx={{
        maxHeight: height,
        overflow: "hidden",
        position: "relative",
        bgcolor: "common.white",
        maskImage: "linear-gradient(black 55%, transparent)",
        "@media (prefers-reduced-motion: no-preference)": {
          animation: `${appear} 140ms ease-out 100ms backwards`,
          "&::after": {
            content: '""',
            position: "absolute",
            inset: 0,
            background:
              "linear-gradient(105deg, transparent 30%, rgba(255,255,255,0.75) 50%, transparent 70%)",
            animation: `${sweep} 1.6s ease-in-out infinite`,
          },
        },
      }}
    >
      {Array.from({ length: 13 }, (_, row) => (
        <Box
          key={row}
          aria-hidden
          sx={{
            display: "grid",
            gridTemplateColumns: tracks,
            height: row === 0 ? gridHeaderHeightWithBorder : gridRowHeight,
            boxSizing: "border-box",
            bgcolor: row === 0 ? "gray.20" : "common.white",
            borderBottom: 1,
            borderColor: "gray.20",
          }}
        >
          {columns.map(({ id }, column) => (
            <Stack
              key={id}
              justifyContent="center"
              sx={{
                pl: `${column === 0 ? rowMarkerWidth + firstColumnLeftPadding : getCellHorizontalPadding()}px`,
                borderRight: row === 0 ? 0 : 1,
                borderColor: "gray.20",
              }}
            >
              <Skeleton
                animation={false}
                variant="rounded"
                width={`${row === 0 ? 30 : barWidths[(row + 2 * column) % barWidths.length]}%`}
                height={row > 0 && column === 0 ? 22 : 12}
                sx={{
                  bgcolor: row === 0 ? "gray.30" : "gray.20",
                  borderRadius: "12px",
                  maxWidth: 200,
                }}
              />
            </Stack>
          ))}
        </Box>
      ))}
    </Box>
  );
};

export const ListLoadingSpinner = ({ label }: { label: string }) => {
  const { palette } = useTheme();

  return (
    <Stack
      role="status"
      aria-label={label}
      alignItems="center"
      justifyContent="center"
      sx={{ height: "100%", width: "100%" }}
    >
      <Box aria-hidden>
        <LoadingSpinner size={42} color={palette.blue[60]} />
      </Box>
    </Stack>
  );
};
