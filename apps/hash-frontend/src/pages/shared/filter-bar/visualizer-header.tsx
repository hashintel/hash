import { Box, Collapse, Tooltip, useMediaQuery } from "@mui/material";
import { useEffect, useId, useRef, useState } from "react";

import { IconButton } from "@hashintel/design-system";

import { FilterLightIcon } from "../../../shared/icons/filter-light-icon";
import { ListHeader } from "../list-page";
import { headerIconSx } from "./pill-styles";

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
  isFiltered: boolean;
  bulkActions?: ReactNode;
  onContentTopChange: (top: number) => void;
  bottomRight?: ReactNode;
};

export const VisualizerHeader: FunctionComponent<VisualizerHeaderProps> = ({
  listHeader,
  topLeft,
  topRight,
  bottomLeft,
  isFiltered,
  bulkActions,
  onContentTopChange,
  bottomRight,
}) => {
  const fullWidth = !!listHeader;
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersId = useId();
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const barOpen = !fullWidth || filtersOpen || !!bulkActions;
  // Keep the controls in place during collapse unless only bulk actions remain.
  const showFilters = !fullWidth || filtersOpen || !bulkActions;
  const headerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const header = headerRef.current;
    if (!header) {
      return;
    }
    const measure = () =>
      onContentTopChange(header.getBoundingClientRect().bottom);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    observer.observe(document.documentElement);
    return () => observer.disconnect();
  }, [onContentTopChange]);

  const filterBar = (
    <Box
      id={filtersId}
      inert={!barOpen}
      sx={{
        display: "flow-root",
        ...(fullWidth &&
          !reducedMotion && {
            opacity: barOpen ? 1 : 0,
            transition: "opacity 100ms ease-out",
            "@starting-style": { opacity: 0 },
          }),
        background: ({ palette }) => (fullWidth ? "#f8fafc" : palette.gray[20]),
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
      {showFilters && bottomRight ? (
        <Box sx={{ float: "right", ml: 1, my: 0.5 }}>{bottomRight}</Box>
      ) : null}
      {bulkActions}
      {showFilters && bottomLeft}
    </Box>
  );

  return (
    <Box
      ref={headerRef}
      sx={{ display: "flex", flexDirection: "column", gap: fullWidth ? 0 : 1 }}
    >
      {listHeader ? (
        <ListHeader
          {...listHeader}
          count={
            <>
              {topLeft}
              <Tooltip
                title={
                  filtersOpen
                    ? "Hide filters"
                    : isFiltered
                      ? "Show active filters"
                      : "Show filters"
                }
                placement="top"
              >
                <IconButton
                  aria-label="Filter"
                  aria-expanded={filtersOpen}
                  aria-controls={filtersOpen ? filtersId : undefined}
                  onClick={() => setFiltersOpen((open) => !open)}
                  sx={[
                    headerIconSx,
                    { ml: -0.75 },
                    (isFiltered || filtersOpen) && { color: "blue.70" },
                    isFiltered && {
                      "&::after": {
                        content: '""',
                        position: "absolute",
                        top: 3,
                        right: 3,
                        width: 5,
                        height: 5,
                        borderRadius: "50%",
                        bgcolor: "blue.70",
                      },
                    },
                  ]}
                >
                  <FilterLightIcon />
                </IconButton>
              </Tooltip>
            </>
          }
          tableActions={topRight}
        />
      ) : topLeft !== undefined || topRight !== undefined ? (
        <Box
          sx={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            columnGap: 1.5,
          }}
        >
          <Box sx={{ alignSelf: "flex-end" }}>{topLeft}</Box>
          <Box sx={{ display: "flex", alignItems: "center", columnGap: 1.5 }}>
            {topRight}
          </Box>
        </Box>
      ) : null}
      {fullWidth ? (
        <Collapse
          in={barOpen}
          unmountOnExit
          timeout={reducedMotion ? 0 : { enter: 210, exit: 145 }}
          easing={{
            enter: "cubic-bezier(0.2, 0.8, 0.2, 1)",
            exit: "ease-in-out",
          }}
        >
          {filterBar}
        </Collapse>
      ) : (
        filterBar
      )}
    </Box>
  );
};
