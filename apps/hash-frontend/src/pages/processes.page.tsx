import { NextSeo } from "next-seo";

import { getLayoutWithSidebar } from "../shared/layout";
import FlowsPage from "./flows.page";
import GoalsPage from "./goals.page";
import { useEnabledSections } from "./shared/use-enabled-sections";

import type { NextPageWithLayout } from "../shared/layout";

const ProcessesPage: NextPageWithLayout = () => {
  const { goals } = useEnabledSections();

  return (
    <>
      <NextSeo title="Processes" />
      {goals ? <GoalsPage /> : <FlowsPage />}
    </>
  );
};

ProcessesPage.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default ProcessesPage;
