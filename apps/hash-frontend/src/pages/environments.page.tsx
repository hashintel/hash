import { Box } from "@mui/material";
import { NextSeo } from "next-seo";
import { useMemo, useState } from "react";

import { extractEntityUuidFromEntityId } from "@blockprotocol/type-system";
import { Button, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ChartNetworkRegularIcon } from "../shared/icons/chart-network-regular-icon";
import { getLayoutWithSidebar } from "../shared/layout";
import { Link } from "../shared/ui/link";
import { usePersistedNets } from "./environments.page/use-persisted-nets";
import { FlowsEmptyState } from "./flows.page/flows-empty-state";
import { DsComponentsScope } from "./shared/ds-components-scope";
import { ListPageHeader } from "./shared/list-page-header";
import {
  content,
  loading as loadingStyle,
  box,
  formatEditTime,
  nameText,
  openableRow,
  table,
} from "./shared/list-table";
import { TopContextBar } from "./shared/top-context-bar";

import type { NextPageWithLayout } from "../shared/layout";

const createButton = (
  <Button href="/environments/draft" size="sm" variant="solid" iconName="plus">
    Create environment
  </Button>
);
const row = css({
  position: "relative",
  "& a::after": { content: '""', position: "absolute", inset: "0" },
  "& td:first-child": { overflowWrap: "anywhere" },
});
const accessColumn = css({ width: "[25%]" });
const editedColumn = css({ width: "[32%]", maxWidth: "[200px]" });

const EnvironmentsPage: NextPageWithLayout = () => {
  const { persistedNets, loading, error, refetch } = usePersistedNets();
  const [searchText, setSearchText] = useState("");
  const search = searchText.trim();
  const matches = useMemo(
    () =>
      persistedNets
        .map(({ title, entityId, lastUpdated, userEditable }) => ({
          name: title || "Untitled environment",
          entityId,
          lastUpdated,
          userEditable,
        }))
        .filter(({ name }) => name.toLowerCase().includes(search.toLowerCase()))
        .sort((a, b) => Date.parse(b.lastUpdated) - Date.parse(a.lastUpdated)),
    [persistedNets, search],
  );
  const now = new Date();

  return (
    <DsComponentsScope>
      <NextSeo title="Environments" />
      <main className={content}>
        <ListPageHeader
          name="Environments"
          description="Models you can open and simulate"
          hasItems={persistedNets.length > 0}
          searchText={searchText}
          setSearchText={setSearchText}
          createButton={createButton}
        />
        {!persistedNets.length && loading ? (
          <div className={loadingStyle}>
            <LoadingSpinner size="lg" />
          </div>
        ) : !persistedNets.length && error ? (
          <FlowsEmptyState
            icon={<ChartNetworkRegularIcon />}
            title="Couldn’t load environments"
            description="Try loading your environments again."
          >
            <Button
              size="sm"
              variant="subtle"
              onClick={() => {
                void refetch();
              }}
            >
              Try again
            </Button>
          </FlowsEmptyState>
        ) : !persistedNets.length ? (
          <FlowsEmptyState
            icon={<ChartNetworkRegularIcon />}
            title="No environments yet"
            description="Create an environment to model and simulate how a system behaves."
          >
            {createButton}
          </FlowsEmptyState>
        ) : !matches.length ? (
          <FlowsEmptyState
            icon={<ChartNetworkRegularIcon />}
            title="No matching environments"
            description={`Nothing is called “${search}”.`}
          />
        ) : (
          <div className={box}>
            <table className={table}>
              <thead>
                <tr>
                  <th>Name</th>
                  <th className={accessColumn}>Access</th>
                  <th className={editedColumn}>Last edited</th>
                </tr>
              </thead>
              <tbody>
                {matches.map(
                  ({ name, entityId, lastUpdated, userEditable }) => (
                    <tr key={entityId} className={`${openableRow} ${row}`}>
                      <td>
                        <Link
                          href={`/environments/${extractEntityUuidFromEntityId(entityId)}`}
                          noLinkStyle
                        >
                          <span className={nameText}>{name}</span>
                        </Link>
                      </td>
                      <td>{userEditable ? "Can edit" : "View only"}</td>
                      <td>
                        <time dateTime={lastUpdated}>
                          {formatEditTime(new Date(lastUpdated), now)}
                        </time>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </DsComponentsScope>
  );
};

EnvironmentsPage.getLayout = (page) =>
  getLayoutWithSidebar(
    <Box sx={{ minHeight: "100%", backgroundColor: "#f8fafc" }}>
      <TopContextBar
        crumbs={[
          {
            id: "environments",
            href: "/environments",
            icon: <ChartNetworkRegularIcon />,
            title: "Environments",
          },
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

export default EnvironmentsPage;
