import { useQuery } from "@apollo/client";
import {
  Box,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableRow,
} from "@mui/material";
import { useMemo } from "react";

import { isExternalOntologyElementMetadata } from "@blockprotocol/type-system";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";

import { summarizeEntitiesQuery } from "../../graphql/queries/knowledge/entity.queries";
import { useLatestEntityTypesOptional } from "../../shared/entity-types-context/hooks";
import { isTypeArchived } from "../../shared/is-archived";
import { usePropertyTypes } from "../../shared/property-types-context";
import { Link } from "../../shared/ui/link";
import { useDataTypesContext } from "../shared/data-types-context";
import { buildEntitiesFilter } from "../shared/entities-visualizer/shared/build-filter";
import { createDefaultFilterState } from "../shared/entities-visualizer/shared/filter-state";
import { useInternalWebs } from "../shared/filter-bar/use-internal-webs";
import { DashboardSection, SectionStatus } from "./dashboard-section";

import type {
  SummarizeEntitiesQuery,
  SummarizeEntitiesQueryVariables,
} from "../../graphql/api-types.gen";
import type { WebId } from "@blockprotocol/type-system";

const useTypeCounts = () => {
  const { latestEntityTypes, error: entityError } =
    useLatestEntityTypesOptional();
  const { propertyTypes, error: propertyError } = usePropertyTypes({
    latestOnly: true,
    includeArchived: true,
  });
  const { latestDataTypes, error } = useDataTypesContext();
  const counts = useMemo(() => {
    if (!latestEntityTypes || !propertyTypes || !latestDataTypes) {
      return undefined;
    }
    const byWeb = new Map<WebId, number>();
    for (const type of [
      ...latestEntityTypes,
      ...Object.values(propertyTypes),
      ...Object.values(latestDataTypes),
    ]) {
      if (
        isTypeArchived(type) ||
        isExternalOntologyElementMetadata(type.metadata)
      ) {
        continue;
      }
      const { webId } = type.metadata;
      byWeb.set(webId, (byWeb.get(webId) ?? 0) + 1);
    }
    return byWeb;
  }, [latestEntityTypes, propertyTypes, latestDataTypes]);
  return { counts, error: entityError ?? propertyError ?? error };
};

const Count = ({ value, failed }: { value?: number; failed: boolean }) =>
  value !== undefined ? (
    value.toLocaleString()
  ) : failed ? (
    "—"
  ) : (
    <Skeleton width={28} sx={{ ml: "auto" }} />
  );

export const WebSummary = () => {
  const webs = useInternalWebs();
  const variables = useMemo(() => {
    const internalWebIds = webs.map(({ webId }) => webId);
    return {
      request: {
        filter: buildEntitiesFilter({
          filterState: createDefaultFilterState(internalWebIds),
          internalWebIds,
        }),
        temporalAxes: currentTimeInstantTemporalAxes,
        includeDrafts: false,
        includeCount: true,
        includeWebIds: true,
      },
    };
  }, [webs]);
  const { data, error } = useQuery<
    SummarizeEntitiesQuery,
    SummarizeEntitiesQueryVariables
  >(summarizeEntitiesQuery, { variables, fetchPolicy: "cache-and-network" });
  const summary = data?.summarizeEntities;
  const { counts, error: typeError } = useTypeCounts();
  const totalTypes =
    counts &&
    webs.reduce((sum, { webId }) => sum + (counts.get(webId) ?? 0), 0);

  return (
    <DashboardSection title="Your webs">
      <Box sx={{ overflowX: "auto" }}>
        <Table
          aria-label="Entities and types in your webs"
          sx={{
            "& th, & td": {
              borderColor: "gray.20",
              color: "gray.80",
              px: 2.25,
              py: 1.25,
              fontSize: 14,
              fontVariantNumeric: "tabular-nums",
            },
            "& thead th": {
              bgcolor: "gray.10",
              color: "gray.60",
              fontSize: 13,
              py: 1.5,
            },
            "& tbody th": { fontWeight: 500 },
            "& thead a": {
              textDecoration: "none",
              "&:hover": { textDecoration: "underline" },
            },
            "& tfoot td, & tfoot th": { borderBottom: 0, fontWeight: 600 },
          }}
        >
          <TableHead>
            <TableRow>
              <TableCell>Web</TableCell>
              <TableCell align="right">
                <Link href="/entities">Entities</Link>
              </TableCell>
              <TableCell align="right">
                <Link href="/types">Types</Link>
              </TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {webs.map(({ webId, name }) => (
              <TableRow key={webId}>
                <TableCell component="th" scope="row">
                  <Link
                    noLinkStyle
                    href={`/${name}`}
                    sx={{ color: "gray.80", "&:hover": { color: "blue.70" } }}
                  >
                    <Stack direction="row" gap={1.25} alignItems="center">
                      <Box
                        component="span"
                        sx={{
                          display: "grid",
                          placeItems: "center",
                          width: 24,
                          height: 24,
                          flexShrink: 0,
                          color: "blue.70",
                          bgcolor: "blue.10",
                          fontSize: 12,
                          fontWeight: 600,
                          borderRadius: 1,
                        }}
                      >
                        {name.slice(1, 2).toUpperCase()}
                      </Box>
                      <Box component="span" sx={{ overflowWrap: "anywhere" }}>
                        {name}
                      </Box>
                    </Stack>
                  </Link>
                </TableCell>
                <TableCell align="right">
                  <Count
                    value={summary && (summary.webIds?.[webId] ?? 0)}
                    failed={!!error}
                  />
                </TableCell>
                <TableCell align="right">
                  <Count
                    value={counts && (counts.get(webId) ?? 0)}
                    failed={!!typeError}
                  />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
          <TableFooter>
            <TableRow>
              <TableCell component="th" scope="row">
                Total
              </TableCell>
              <TableCell align="right">
                <Count value={summary?.count ?? undefined} failed={!!error} />
              </TableCell>
              <TableCell align="right">
                <Count value={totalTypes} failed={!!typeError} />
              </TableCell>
            </TableRow>
          </TableFooter>
        </Table>
      </Box>
      {(error || typeError) && (
        <SectionStatus>
          Some counts couldn’t load. Refresh to try again.
        </SectionStatus>
      )}
    </DashboardSection>
  );
};
