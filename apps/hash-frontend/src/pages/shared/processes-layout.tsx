import { Box } from "@mui/material";

import { BoltLightIcon } from "../../shared/icons/bolt-light-icon";
import { getLayoutWithSidebar } from "../../shared/layout";
import { TopContextBar } from "./top-context-bar";

import type { ReactElement } from "react";

export const getProcessesLayout = (
  page: ReactElement,
  title: "Flows" | "Triggers" | "Activity Log",
) =>
  getLayoutWithSidebar(
    <Box sx={{ minHeight: "100%", backgroundColor: "#f8fafc" }}>
      <TopContextBar
        crumbs={[
          {
            href: "/flows",
            id: "processes",
            icon: <BoltLightIcon />,
            title: "Processes",
          },
          { id: title, icon: null, title },
        ]}
        sx={({ palette }) => ({
          background: palette.gray[5],
          borderBottom: `1px solid ${palette.gray[20]}`,
        })}
      />
      {page}
    </Box>,
    { fullWidth: true },
  );
