import {
  breadcrumbsClasses,
  buttonClasses,
  Container,
  Typography,
} from "@mui/material";
import { NextSeo } from "next-seo";

import { BellLightIcon } from "@hashintel/design-system";

import { getLayoutWithSidebar } from "../shared/layout";
import { NotificationsTable } from "./messages.page/notifications-table";
import { NotificationsWithLinksContextProvider } from "./messages.page/notifications-with-links-context-provider";
import { TopContextBar } from "./shared/top-context-bar";

import type { NextPageWithLayout } from "../shared/layout";

const MessagesPage: NextPageWithLayout = () => {
  return (
    <>
      <NextSeo title="Messages" />
      <TopContextBar
        defaultCrumbIcon={null}
        crumbs={[
          {
            title: "Messages",
            id: "messages",
            icon: <BellLightIcon />,
          },
        ]}
        sx={{
          background: "transparent",
          [`.${breadcrumbsClasses.ol} .${buttonClasses.root}`]: {
            background: "transparent",
            borderColor: "transparent",
          },
        }}
      />
      <Container sx={{ paddingY: 6 }}>
        <Typography variant="h5" sx={{ marginBottom: 4 }}>
          Messages
        </Typography>
        <NotificationsWithLinksContextProvider>
          <NotificationsTable />
        </NotificationsWithLinksContextProvider>
      </Container>
    </>
  );
};

MessagesPage.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default MessagesPage;
