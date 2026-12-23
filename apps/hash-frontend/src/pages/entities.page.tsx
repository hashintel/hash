import {
  Box,
  buttonClasses,
  Container,
  Fade,
  Stack,
  Typography,
} from "@mui/material";
import { NextSeo } from "next-seo";
import { useRouter } from "next/router";
import { useCallback, useMemo } from "react";

import {
  extractBaseUrl,
  extractVersion,
  isBaseUrl,
} from "@blockprotocol/type-system";
import {
  AsteriskRegularIcon,
  EntityOrTypeIcon,
} from "@hashintel/design-system";
import {
  blockProtocolEntityTypes,
  systemEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";
import { pluralize } from "@local/hash-isomorphic-utils/pluralize";

import { useAccountPages } from "../components/hooks/use-account-pages";
import { useCreatePage } from "../components/hooks/use-create-page";
import { useHashInstance } from "../components/hooks/use-hash-instance";
import { getPathFromAsPath } from "../lib/routes";
import { useLatestEntityTypesOptional } from "../shared/entity-types-context/hooks";
import { useEntityTypesContextRequired } from "../shared/entity-types-context/hooks/use-entity-types-context-required";
import { generateLinkParameters } from "../shared/generate-link-parameters";
import { CanvasNewIcon } from "../shared/icons/canvas-new-icon";
import { FileCirclePlusRegularIcon } from "../shared/icons/file-circle-plus-regular-icon";
import { FilesLightIcon } from "../shared/icons/files-light-icon";
import { FilesRegularIcon } from "../shared/icons/files-regular-icon";
import { PlusRegularIcon } from "../shared/icons/plus-regular";
import { getLayoutWithSidebar } from "../shared/layout";
import { Button } from "../shared/ui/button";
import { useUserPermissionsOnEntityType } from "../shared/use-user-permissions-on-entity-type";
import { CreateDashboard } from "./entities.page/create-dashboard";
import { usePageEntityTypeIds } from "./entities.page/use-page-entity-type-ids";
import { CreateButton } from "./shared/create-button";
import { EntitiesVisualizer } from "./shared/entities-visualizer";
import { ListPage } from "./shared/list-page";
import { largePageMaxWidthCss } from "./shared/page-width";
import { TopContextBar } from "./shared/top-context-bar";
import { useEnabledFeatureFlags } from "./shared/use-enabled-feature-flags";
import { useEnabledSections } from "./shared/use-enabled-sections";
import { useActiveWorkspace } from "./shared/workspace-context";

import type { NextPageWithLayout } from "../shared/layout";
import type { Breadcrumb } from "./shared/breadcrumbs";
import type {
  EntityTypeWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { FunctionComponent } from "react";

type ParsedQueryParams = {
  entityTypeIdOrBaseUrl?: string;
};

export const CreateButtons: FunctionComponent<{
  entityType?: EntityTypeWithMetadata;
}> = ({ entityType }) => {
  const router = useRouter();
  const { activeWorkspaceWebId, activeWorkspace } = useActiveWorkspace();

  const { isSpecialEntityTypeLookup } = useEntityTypesContextRequired();

  const { lastRootPageIndex } = useAccountPages(activeWorkspaceWebId);
  const [createUntitledPage] = useCreatePage({
    shortname: activeWorkspace?.shortname,
    webId: activeWorkspaceWebId,
  });

  const { isFile, isLink } = useMemo(
    () =>
      entityType
        ? (isSpecialEntityTypeLookup?.[entityType.schema.$id] ?? {
            isFile: false,
            isLink:
              entityType.schema.$id ===
              blockProtocolEntityTypes.link.entityTypeId,
          })
        : { isFile: false, isLink: false },
    [isSpecialEntityTypeLookup, entityType],
  );

  const createDocument = useCallback(async () => {
    await createUntitledPage(lastRootPageIndex, "document");
  }, [lastRootPageIndex, createUntitledPage]);

  const createCanvas = useCallback(async () => {
    await createUntitledPage(lastRootPageIndex, "canvas");
  }, [lastRootPageIndex, createUntitledPage]);

  const createEntity = useCallback(async () => {
    await router.push(
      /**
       * If the entity type is a file entity type, we want to redirect the
       * user to the upload tab of the entity type page instead of the
       * entity editor.
       */
      entityType && isFile
        ? `${generateLinkParameters(entityType.schema.$id).href}?tab=upload`
        : `/new/entity${
            entityType
              ? `?entity-type-id=${encodeURIComponent(entityType.schema.$id)}`
              : ""
          }`,
    );
  }, [entityType, isFile, router]);

  const isViewAllPagesPage = useMemo(() => {
    return entityType?.schema.$id === systemEntityTypes.page.entityTypeId;
  }, [entityType]);

  const isViewAllDocumentsPage = useMemo(() => {
    return entityType?.schema.$id === systemEntityTypes.document.entityTypeId;
  }, [entityType]);

  const isViewAllCanvasesPage = useMemo(() => {
    return entityType?.schema.$id === systemEntityTypes.canvas.entityTypeId;
  }, [entityType]);

  const enabledFeatureFlags = useEnabledFeatureFlags();

  if (isLink) {
    return null;
  }

  return isViewAllPagesPage ||
    isViewAllDocumentsPage ||
    isViewAllCanvasesPage ? (
    <Box display="flex" gap={3}>
      {(isViewAllPagesPage || isViewAllDocumentsPage) &&
      enabledFeatureFlags.pages &&
      enabledFeatureFlags.documents ? (
        <CreateButton
          variant="tertiary_quiet"
          endIcon={<FileCirclePlusRegularIcon />}
          onClick={createDocument}
        >
          Create document
        </CreateButton>
      ) : null}
      {(isViewAllPagesPage || isViewAllCanvasesPage) &&
      enabledFeatureFlags.pages &&
      enabledFeatureFlags.canvases ? (
        <CreateButton
          variant="tertiary_quiet"
          sx={{
            [`.${buttonClasses.endIcon}`]: {
              fontSize: 18,
            },
          }}
          endIcon={<CanvasNewIcon />}
          onClick={createCanvas}
        >
          Create canvas
        </CreateButton>
      ) : null}
    </Box>
  ) : (
    <CreateButton
      onClick={createEntity}
      variant="tertiary_quiet"
      endIcon={<PlusRegularIcon />}
    >
      {isFile ? "Add " : "Create "}
      {entityType?.schema.title.toLowerCase() ?? "entity"}
      {isFile ? "(s)" : ""}
    </CreateButton>
  );
};

const EntitiesPage: NextPageWithLayout = () => {
  const router = useRouter();
  const enabledSections = useEnabledSections();
  const { activeWorkspaceWebId } = useActiveWorkspace();

  const { hashInstance } = useHashInstance();

  const isPagesRoute = getPathFromAsPath(router.asPath) === "/pages";
  const {
    pageEntityTypeIds,
    loading: pageEntityTypesLoading,
    error: pageEntityTypesError,
    refetch: refetchPageEntityTypes,
  } = usePageEntityTypeIds();

  const { entityTypeId, entityTypeBaseUrl } = useMemo(() => {
    if (router.isReady) {
      const { entityTypeIdOrBaseUrl } = router.query as ParsedQueryParams;

      return {
        entityTypeId:
          entityTypeIdOrBaseUrl && !isBaseUrl(entityTypeIdOrBaseUrl)
            ? (entityTypeIdOrBaseUrl as VersionedUrl)
            : undefined,
        entityTypeBaseUrl:
          entityTypeIdOrBaseUrl && isBaseUrl(entityTypeIdOrBaseUrl)
            ? entityTypeIdOrBaseUrl
            : undefined,
      };
    }
    return {};
  }, [router]);

  // A stable identity — the column list feeds the table query hook's
  // processing effect, which a fresh array on every render would re-run.
  const hideColumns = useMemo(
    () => (entityTypeId ? ["entityTypes" as const] : []),
    [entityTypeId],
  );

  const { latestEntityTypes } = useLatestEntityTypesOptional({
    includeArchived: true,
  });

  const entityType = useMemo(
    () =>
      (entityTypeId ?? entityTypeBaseUrl)
        ? latestEntityTypes?.find(({ schema }) =>
            entityTypeId
              ? schema.$id === entityTypeId
              : extractBaseUrl(schema.$id) === entityTypeBaseUrl,
          )
        : undefined,
    [latestEntityTypes, entityTypeId, entityTypeBaseUrl],
  );

  const { userPermissions, loading: userPermissionsLoading } =
    useUserPermissionsOnEntityType(entityType?.schema.$id);

  const isViewAllPagesPage =
    entityType && entityType.schema.$id === systemEntityTypes.page.entityTypeId;

  const pageTitle = entityType
    ? entityTypeId
      ? `${entityType.schema.title} v${extractVersion(entityTypeId).toString()}`
      : // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing -- we don't want an empty string
        entityType.schema.titlePlural || pluralize(entityType.schema.title)
    : "Entities";

  const displayCreateEntityButton = useMemo(() => {
    if (userPermissionsLoading) {
      return false;
    }

    if (userPermissions && !userPermissions.instantiate) {
      return false;
    }

    if (isViewAllPagesPage) {
      return hashInstance?.properties.pagesAreEnabled;
    }

    return true;
  }, [
    isViewAllPagesPage,
    hashInstance,
    userPermissions,
    userPermissionsLoading,
  ]);

  const breadcrumbs = useMemo(() => {
    const rootCrumb = {
      title: "Entities",
      href: entityType ? "/entities" : undefined,
      id: "entities",
      icon: <AsteriskRegularIcon />,
    };
    const crumbs: Breadcrumb[] = [rootCrumb];

    if (entityType) {
      crumbs.push({
        title: pageTitle,
        id: pageTitle,
        icon: isViewAllPagesPage ? (
          <FilesRegularIcon />
        ) : (
          <EntityOrTypeIcon
            entity={null}
            fill={({ palette }) => palette.gray[50]}
            fontSize={14}
            icon={entityType.schema.icon}
            isLink={
              /**
               * @todo H-3363 use closed schema to take account of indirectly inherited link status
               */
              entityType.schema.$id ===
                blockProtocolEntityTypes.link.entityTypeId ||
              !!entityType.schema.allOf?.some(
                (allOf) =>
                  allOf.$ref === blockProtocolEntityTypes.link.entityTypeId,
              )
            }
          />
        ),
      });
    }

    return crumbs;
  }, [entityType, isViewAllPagesPage, pageTitle]);

  const createButtons = (
    <Fade in={displayCreateEntityButton}>
      <Box>
        <CreateButtons entityType={entityType} />
      </Box>
    </Fade>
  );

  const visualizer = (
    <EntitiesVisualizer
      listHeader={
        isPagesRoute
          ? undefined
          : { crumbs: breadcrumbs, actions: createButtons }
      }
      entityTypeBaseUrl={isPagesRoute ? undefined : entityTypeBaseUrl}
      entityTypeId={isPagesRoute ? undefined : entityTypeId}
      entityTypeIds={isPagesRoute ? pageEntityTypeIds : undefined}
      isViewingPages={isPagesRoute}
      hideColumns={hideColumns}
    />
  );

  if (!isPagesRoute) {
    return <ListPage title={pageTitle}>{visualizer}</ListPage>;
  }

  return (
    <>
      <NextSeo title={pageTitle} />
      <TopContextBar
        defaultCrumbIcon={null}
        crumbs={breadcrumbs.length === 1 ? [] : breadcrumbs}
        scrollToTop={() => {}}
      />
      <Box
        sx={{
          borderBottom: 1,
          borderColor: ({ palette }) => palette.gray[20],
          backgroundColor: ({ palette }) => palette.common.white,
        }}
      >
        <Container sx={largePageMaxWidthCss}>
          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="flex-end"
          >
            <Stack direction="row" alignItems="center" gap={2} mt={3} mb={5}>
              {isViewAllPagesPage ? (
                <FilesLightIcon />
              ) : (
                <EntityOrTypeIcon
                  entity={null}
                  fill={({ palette }) => palette.gray[70]}
                  fontSize={40}
                  icon={entityType?.schema.icon}
                  isLink={
                    /**
                     * @todo H-3363 use closed schema to take account of indirectly inherited link status
                     */
                    entityType?.schema.$id ===
                      blockProtocolEntityTypes.link.entityTypeId ||
                    !!entityType?.schema.allOf?.some(
                      (allOf) =>
                        allOf.$ref ===
                        blockProtocolEntityTypes.link.entityTypeId,
                    )
                  }
                />
              )}
              <Typography variant="h1" fontWeight="bold">
                {pageTitle}
              </Typography>
            </Stack>
            <Stack direction="row" gap={3} alignItems="center">
              {createButtons}
              {enabledSections.dashboards && activeWorkspaceWebId && (
                <CreateDashboard
                  key={activeWorkspaceWebId}
                  webId={activeWorkspaceWebId}
                />
              )}
            </Stack>
          </Stack>
        </Container>
      </Box>
      <Container sx={{ ...largePageMaxWidthCss, pt: 2, pb: 5 }}>
        {!pageEntityTypeIds ? (
          pageEntityTypesLoading ? (
            <Typography>Loading pages…</Typography>
          ) : pageEntityTypesError ? (
            <Stack role="alert" direction="row" alignItems="center" gap={1}>
              <Typography>Could not load pages.</Typography>
              <Button
                size="xs"
                variant="tertiary_quiet"
                onClick={() => {
                  void refetchPageEntityTypes().catch(() => undefined);
                }}
              >
                Try again
              </Button>
            </Stack>
          ) : (
            <Typography>No pages to display.</Typography>
          )
        ) : (
          visualizer
        )}
      </Container>
    </>
  );
};

EntitiesPage.getLayout = (page) =>
  getLayoutWithSidebar(page, {
    fullWidth: true,
  });

export default EntitiesPage;
