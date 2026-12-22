import {
  Box,
  ButtonBase,
  Container,
  Skeleton,
  Stack,
  Tooltip,
  Typography,
} from "@mui/material";
import { NextSeo } from "next-seo";

import { extractVersion } from "@blockprotocol/type-system";
import {
  DataTypeIcon,
  EntityOrTypeIcon,
  PropertyTypeIcon,
} from "@hashintel/design-system";

import { useLatestEntityTypesOptional } from "../../shared/entity-types-context/hooks";
import { useEntityTypesContextRequired } from "../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { ChevronRightRegularIcon } from "../../shared/icons/chevron-right-regular-icon";
import { isTypeArchived } from "../../shared/is-archived";
import { usePropertyTypes } from "../../shared/property-types-context";
import { CopyableOntologyChip } from "./copyable-ontology-chip";
import { useDataTypesContext } from "./data-types-context";
import { NotFound } from "./not-found";
import { propertyTypePath } from "./property-type-route";
import { inSlideContainerStyles } from "./shared/slide-styles";
import { TypeDefinitionContainer } from "./shared/type-editor-styling";
import { typeHeaderContainerStyles } from "./shared/type-header-container-styles";
import { useSlideStack } from "./slide-stack/context";
import { propertyTypeUses } from "./slide-stack/property-type-uses";
import { TopContextBar } from "./top-context-bar";
import { OpenInNewTabMenuItem } from "./top-context-bar/open-in-new-tab-menu-item";

import type {
  BaseUrl,
  PropertyType,
  VersionedUrl,
} from "@blockprotocol/type-system";
import type { ReactNode } from "react";

const rowStyles = {
  width: "100%",
  minHeight: 44,
  px: 2.5,
  py: 1.5,
  gap: 1.5,
  alignItems: "center",
} as const;

const Placeholder = ({
  width,
  height = 12,
}: {
  width: string | number;
  height?: number;
}) => (
  <Skeleton
    variant="rounded"
    animation="wave"
    width={width}
    height={height}
    sx={{
      bgcolor: "gray.20",
      maxWidth: "100%",
      "@media (prefers-reduced-motion: reduce)": {
        "&::after": { animation: "none" },
      },
    }}
  />
);

const LoadingRow = () => (
  <Stack direction="row" sx={rowStyles} role="status" aria-label="Loading type">
    <Placeholder width={16} height={16} />
    <Placeholder width="14%" />
    <Box sx={{ ml: "auto" }}>
      <Placeholder width={72} height={10} />
    </Box>
    <Placeholder width={12} />
  </Stack>
);

const TypeRow = ({
  id,
  kind,
  title,
  detail,
  icon,
  isLink = false,
}: {
  id: VersionedUrl;
  kind: "dataType" | "propertyType" | "entityType";
  title?: string;
  detail: string;
  icon?: string;
  isLink?: boolean;
}) => {
  const { pushToSlideStack } = useSlideStack();
  return (
    <ButtonBase
      aria-label={
        title
          ? `Open ${title} · ${detail} · v${extractVersion(id).toString()}`
          : undefined
      }
      disabled={!title}
      onClick={() => pushToSlideStack({ kind, itemId: id })}
      sx={({ palette }) => ({
        ...rowStyles,
        justifyContent: "flex-start",
        textAlign: "left",
        color: title ? palette.gray[80] : palette.gray[70],
        "&:hover": { bgcolor: palette.gray[10] },
        "&.Mui-focusVisible": {
          bgcolor: palette.gray[20],
          outline: `2px solid ${palette.gray[50]}`,
          outlineOffset: -2,
        },
      })}
    >
      {kind === "entityType" ? (
        <EntityOrTypeIcon
          entity={null}
          icon={icon}
          isLink={isLink}
          fontSize={16}
          fill={({ palette }) => palette.gray[50]}
        />
      ) : kind === "propertyType" ? (
        <PropertyTypeIcon sx={{ fontSize: 16, color: "gray.50" }} />
      ) : (
        <DataTypeIcon
          sx={{ fontSize: 16, fill: ({ palette }) => palette.gray[50] }}
        />
      )}
      <Typography
        variant="smallTextLabels"
        color="inherit"
        sx={{ overflowWrap: "anywhere", fontWeight: 500 }}
      >
        {title ?? id}
      </Typography>
      <Typography
        variant="microText"
        sx={{
          ml: "auto",
          whiteSpace: "nowrap",
          color: ({ palette }) => palette.gray[70],
        }}
      >
        {detail} · v{extractVersion(id).toString()}
      </Typography>
      {title && (
        <ChevronRightRegularIcon
          sx={{ fontSize: 12, fill: ({ palette }) => palette.gray[50] }}
        />
      )}
    </ButtonBase>
  );
};

const Panel = ({ children }: { children: ReactNode }) => (
  <Stack
    sx={({ palette }) => ({
      overflow: "hidden",
      borderRadius: 2,
      border: `1px solid ${palette.gray[20]}`,
      bgcolor: "white",
      "& > :not(:first-child)": { borderTop: `1px solid ${palette.gray[20]}` },
    })}
  >
    {children}
  </Stack>
);

export const PropertyTypeDefinition = ({
  propertyTypeId,
  baseUrl,
  inSlide = false,
}:
  | { inSlide: true; propertyTypeId: VersionedUrl; baseUrl?: never }
  | { inSlide?: false; baseUrl: BaseUrl; propertyTypeId?: VersionedUrl }) => {
  const { slideContainerRef } = useSlideStack();
  const { propertyTypes } = usePropertyTypes({ includeArchived: true });
  const { propertyTypes: latestProperties } = usePropertyTypes({
    latestOnly: true,
  });
  const { dataTypes, error } = useDataTypesContext();
  const { entityTypes, entityTypeParentIds } = useEntityTypesContextRequired();
  const { latestEntityTypes, isSpecialEntityTypeLookup } =
    useLatestEntityTypesOptional();
  const property = propertyTypeId
    ? propertyTypes?.[propertyTypeId]
    : Object.values(latestProperties ?? {}).find(
        ({ metadata }) => metadata.recordId.baseUrl === baseUrl,
      );

  if (!inSlide && propertyTypes && !property) {
    return (
      <NotFound
        resourceLabel={{
          label: "property type",
          withArticle: "a property type",
        }}
      />
    );
  }

  const uses =
    property &&
    entityTypes &&
    latestEntityTypes &&
    entityTypeParentIds &&
    latestProperties
      ? propertyTypeUses(
          property.schema.$id,
          entityTypes,
          latestEntityTypes,
          entityTypeParentIds,
          Object.values(latestProperties),
        )
      : null;

  const renderValue = (
    value: PropertyType["oneOf"][number],
    key: number,
  ): ReactNode => {
    if ("$ref" in value) {
      return !dataTypes && !error ? (
        <LoadingRow key={key} />
      ) : (
        <TypeRow
          key={key}
          id={value.$ref}
          kind="dataType"
          title={dataTypes?.[value.$ref]?.schema.title}
          detail="Data type"
        />
      );
    }
    const array = value.type === "array";
    const { minItems, maxItems } = array ? value : {};
    return (
      <Stack key={key} spacing={1} sx={{ py: 1.5, px: 2.5 }}>
        <Typography variant="smallTextLabels">
          {array ? "Array" : "Object"}
          {minItems !== undefined && ` · Minimum ${minItems}`}
          {maxItems !== undefined && ` · Maximum ${maxItems}`}
        </Typography>
        <Panel>
          {array
            ? value.items.oneOf.map(renderValue)
            : Object.entries(value.properties).map(([url, field]) => {
                const multiple = "items" in field;
                const id = (multiple ? field.items : field).$ref;
                const required = value.required?.some(
                  (requiredUrl) => requiredUrl === url,
                );
                return (
                  <TypeRow
                    key={url}
                    id={id}
                    kind="propertyType"
                    title={propertyTypes?.[id]?.schema.title}
                    detail={`${required ? "Required" : "Optional"}${multiple ? " · Multiple" : ""}`}
                  />
                );
              })}
        </Panel>
      </Stack>
    );
  };

  return (
    <>
      {!inSlide && property && (
        <NextSeo title={`${property.schema.title} | Property Type`} />
      )}
      <TopContextBar
        actionMenuItems={
          inSlide && property
            ? [
                <OpenInNewTabMenuItem
                  key="open-in-new-tab"
                  href={propertyTypePath(property.schema.$id)}
                />,
              ]
            : undefined
        }
        defaultCrumbIcon={null}
        crumbs={[
          { href: "/types", title: "Types", id: "types" },
          {
            href: "/types/property-type",
            title: "Property Types",
            id: "property-types",
          },
          {
            title: property?.schema.title ?? "Property type",
            id: propertyTypeId ?? baseUrl,
          },
        ]}
        sx={
          inSlide
            ? { pl: 4, pr: "var(--slide-actions-inset, 144px)", mt: -0.6 }
            : undefined
        }
      />
      {!property && propertyTypes ? (
        <Box sx={{ p: 4 }}>
          <Typography>This property type is unavailable.</Typography>
        </Box>
      ) : (
        <>
          <Box sx={typeHeaderContainerStyles}>
            <Container sx={inSlide ? inSlideContainerStyles : undefined}>
              <Stack spacing={2} alignItems="flex-start" sx={{ pb: 4 }}>
                {!property ? (
                  <>
                    <Placeholder width={284} height={48} />
                    <Placeholder width={360} height={16} />
                  </>
                ) : (
                  <>
                    <Stack
                      direction="row"
                      alignItems="center"
                      gap={1.5}
                      sx={{ maxWidth: "100%" }}
                    >
                      <Tooltip
                        placement="top-start"
                        slotProps={{
                          popper: { container: slideContainerRef?.current },
                          tooltip: {
                            sx: {
                              p: 0,
                              maxWidth: "unset",
                              background: "transparent",
                            },
                          },
                        }}
                        title={
                          <CopyableOntologyChip
                            versionedUrl={property.schema.$id}
                            hideOpenInNew
                          />
                        }
                      >
                        <Typography
                          variant="h1"
                          fontWeight="bold"
                          sx={{ overflowWrap: "anywhere", minWidth: 0 }}
                        >
                          {property.schema.title}
                        </Typography>
                      </Tooltip>
                      <Typography variant="smallTextLabels" color="gray.60">
                        v{extractVersion(property.schema.$id).toString()}
                      </Typography>
                      {isTypeArchived(property) && (
                        <Typography variant="smallTextLabels">
                          Archived
                        </Typography>
                      )}
                    </Stack>
                    {property.schema.description && (
                      <Typography>{property.schema.description}</Typography>
                    )}
                  </>
                )}
              </Stack>
            </Container>
          </Box>
          <TypeDefinitionContainer inSlide={inSlide}>
            <Stack spacing={4}>
              <Stack spacing={1.5}>
                <Typography variant="h5">Expected values</Typography>
                <Panel>
                  {property ? (
                    property.schema.oneOf.map(renderValue)
                  ) : (
                    <LoadingRow />
                  )}
                </Panel>
              </Stack>
              <Stack spacing={1.5}>
                <Stack direction="row" alignItems="center" gap={1}>
                  <Typography variant="h5">Used by</Typography>
                  {uses && (
                    <Typography
                      variant="microText"
                      sx={{
                        px: 1,
                        borderRadius: 3,
                        bgcolor: "gray.20",
                        color: "gray.80",
                        fontWeight: 500,
                      }}
                    >
                      {uses.length}
                    </Typography>
                  )}
                </Stack>
                <Panel>
                  {!uses ? (
                    <LoadingRow />
                  ) : uses.length ? (
                    uses.map(({ schema, inherited }) => {
                      const label =
                        schema.kind === "propertyType"
                          ? "Property type"
                          : isSpecialEntityTypeLookup?.[schema.$id]?.isLink
                            ? "Link type"
                            : "Entity type";
                      return (
                        <TypeRow
                          key={schema.$id}
                          id={schema.$id}
                          kind={schema.kind}
                          title={schema.title}
                          icon={
                            schema.kind === "entityType"
                              ? schema.icon
                              : undefined
                          }
                          isLink={
                            isSpecialEntityTypeLookup?.[schema.$id]?.isLink
                          }
                          detail={inherited ? `${label} · Inherited` : label}
                        />
                      );
                    })
                  ) : (
                    <Typography
                      sx={{ px: 2.5, py: 2 }}
                      variant="smallTextParagraphs"
                    >
                      No current types you can see use this version.
                    </Typography>
                  )}
                </Panel>
              </Stack>
            </Stack>
          </TypeDefinitionContainer>
        </>
      )}
    </>
  );
};
