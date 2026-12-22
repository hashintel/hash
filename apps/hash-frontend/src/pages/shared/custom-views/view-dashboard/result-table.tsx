import { faArrowRight } from "@fortawesome/free-solid-svg-icons";
import {
  Box,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  Typography,
} from "@mui/material";

import { FontAwesomeIcon } from "@hashintel/design-system";

import { useSlideStack } from "../../slide-stack";
import { displayValue } from "./display-value";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";

export const ResultTable = ({
  title,
  columns,
  metric,
  titleFor,
  results,
  maximum,
  fromType,
}: {
  title: string;
  columns: BaseUrl[];
  metric?: BaseUrl;
  titleFor: (field: BaseUrl) => string;
  results: { item: HashEntity; label: string }[];
  maximum?: number;
  fromType?: BaseUrl;
}) => {
  const { pushToSlideStack } = useSlideStack();
  return (
    <TableContainer
      sx={{
        border: 1,
        borderColor: "gray.20",
        borderRadius: 2,
        bgcolor: "common.white",
        maxHeight: 520,
      }}
    >
      <Table
        stickyHeader
        size="small"
        aria-label={title}
        sx={{
          "& th": {
            bgcolor: "gray.10",
            fontWeight: 500,
            color: "gray.70",
            fontSize: 13,
            py: 1.5,
          },
          "& td": {
            fontSize: 14,
            color: "gray.80",
            py: 1.7,
            fontVariantNumeric: "tabular-nums",
          },
          "& tr:last-child td": { border: 0 },
        }}
      >
        <TableHead>
          <TableRow>
            <TableCell>Entity</TableCell>
            {columns.map((field) => (
              <TableCell
                key={field}
                align={field === metric ? "right" : "left"}
              >
                {titleFor(field)}
              </TableCell>
            ))}
            <TableCell padding="checkbox" />
          </TableRow>
        </TableHead>
        <TableBody>
          {results.map(({ item, label }) => {
            const open = () =>
              pushToSlideStack({
                kind: "entity",
                itemId: item.entityId,
                fromType,
              });
            return (
              <TableRow
                hover
                key={item.entityId}
                sx={{ cursor: "pointer" }}
                onClick={open}
              >
                <TableCell>
                  <Box
                    component="button"
                    type="button"
                    sx={{
                      background: "none",
                      p: 0,
                      border: 0,
                      color: "blue.70",
                      textAlign: "left",
                      font: "inherit",
                      fontWeight: 500,
                      cursor: "pointer",
                      "&:hover": { textDecoration: "underline" },
                    }}
                  >
                    {label}
                  </Box>
                </TableCell>
                {columns.map((field) => {
                  const value = item.properties[field];
                  return (
                    <TableCell
                      key={field}
                      align={field === metric ? "right" : "left"}
                      sx={{ maxWidth: 300, overflowWrap: "anywhere" }}
                    >
                      <Stack
                        direction="row"
                        alignItems="center"
                        gap={1.5}
                        justifyContent={field === metric ? "end" : "start"}
                      >
                        {field === metric &&
                          maximum !== undefined &&
                          maximum > 0 &&
                          typeof value === "number" &&
                          value >= 0 && (
                            <Box
                              sx={{
                                width: 76,
                                height: 6,
                                bgcolor: "blue.10",
                                borderRadius: 1,
                                overflow: "hidden",
                              }}
                            >
                              <Box
                                sx={{
                                  height: "100%",
                                  width: `${(100 * value) / maximum}%`,
                                  bgcolor: "blue.50",
                                }}
                              />
                            </Box>
                          )}
                        {displayValue(value)}
                      </Stack>
                    </TableCell>
                  );
                })}
                <TableCell padding="checkbox">
                  <FontAwesomeIcon
                    icon={faArrowRight}
                    sx={{ fill: "gray.50", fontSize: 13 }}
                  />
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      {!results.length && (
        <Typography sx={{ p: 3, color: "gray.60" }}>
          No matching entities are visible to you.
        </Typography>
      )}
    </TableContainer>
  );
};
