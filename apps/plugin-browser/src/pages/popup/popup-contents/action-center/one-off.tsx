import { Box } from "@mui/material";

import { InferEntitiesAction } from "./one-off/infer-entities-action";
import {
  generateTabPanelA11yProps,
  type TabPanelProps,
} from "./shared/tab-props";

import type { LocalStorage } from "../../../../shared/storage";
import type { Tabs } from "webextension-polyfill";

export const OneOff = ({
  activeTab,
  user,
  ...panelProps
}: {
  activeTab?: Tabs.Tab | null;
  user: NonNullable<LocalStorage["user"]>;
} & TabPanelProps) => {
  return (
    <Box {...generateTabPanelA11yProps("One-off")} {...panelProps}>
      <InferEntitiesAction activeTab={activeTab} user={user} />
    </Box>
  );
};
