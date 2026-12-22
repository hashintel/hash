import { Box } from "@mui/material";

import { ChartNetworkRegularIcon } from "../../shared/icons/chart-network-regular-icon";
import { exampleTiles } from "../environments.page/example-tiles-data";
import { DashboardRow } from "./dashboard-section";

export const EnvironmentExamples = () => (
  <>
    {exampleTiles.slice(0, 3).map(({ slug, title }) => (
      <DashboardRow
        key={slug}
        icon={<ChartNetworkRegularIcon />}
        title={title}
        aside={
          <Box component="span" sx={{ fontSize: 12, color: "gray.60" }}>
            Example
          </Box>
        }
        href={`/environments/draft?example=${slug}`}
      />
    ))}
  </>
);
