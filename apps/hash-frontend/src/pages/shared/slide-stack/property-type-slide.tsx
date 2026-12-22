import {
  Box,
  ButtonBase,
  Container,
  Skeleton,
  Stack,
  Typography,
} from "@mui/material";

import { extractVersion } from "@blockprotocol/type-system";
import { ArrowRightRegularIcon } from "@hashintel/design-system";

import { useLatestEntityTypesOptional } from "../../../shared/entity-types-context/hooks";
import { useEntityTypesContextRequired } from "../../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { isTypeArchived } from "../../../shared/is-archived";
import { usePropertyTypes } from "../../../shared/property-types-context";
import { CopyableOntologyChip } from "../copyable-ontology-chip";
import { useDataTypesContext } from "../data-types-context";
import { inSlideContainerStyles } from "../shared/slide-styles";
import { TypeDefinitionContainer } from "../shared/type-editor-styling";
import { typeHeaderContainerStyles } from "../shared/type-header-container-styles";
import { TopContextBar } from "../top-context-bar";
import { useSlideStack } from "./context";
import { propertyTypeUses } from "./property-type-uses";

import type { PropertyType, VersionedUrl } from "@blockprotocol/type-system";
import type { ReactNode } from "react";

const TypeRow = ({
  id,
  kind,
  title,
  detail,
}: {
  id: VersionedUrl;
  kind: "dataType" | "propertyType" | "entityType";
  title?: string;
  detail: string;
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
        width: "100%",
        gap: 2,
        justifyContent: "flex-start",
        textAlign: "left",
        px: 2.5,
        py: 1.5,
        color: title ? palette.blue[70] : palette.gray[70],
        "&:hover, &.Mui-focusVisible": { bgcolor: palette.blue[10] },
      })}
    >
      <Typography
        variant="smallTextLabels"
        color="inherit"
        sx={{ overflowWrap: "anywhere" }}
      >
        {title ?? id}
      </Typography>
      <Typography
        variant="microText"
        sx={{ ml: "auto", color: ({ palette }) => palette.gray[70] }}
      >
        {detail} · v{extractVersion(id).toString()}
      </Typography>
      {title && <ArrowRightRegularIcon sx={{ fontSize: 13 }} />}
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

export const PropertyTypeSlide = ({
  propertyTypeId,
}: {
  propertyTypeId: VersionedUrl;
}) => {
  const { propertyTypes } = usePropertyTypes({ includeArchived: true });
  const { propertyTypes: latestProperties } = usePropertyTypes({
    latestOnly: true,
  });
  const { dataTypes, error } = useDataTypesContext();
  const { entityTypes, entityTypeParentIds } = useEntityTypesContextRequired();
  const { latestEntityTypes, isSpecialEntityTypeLookup } =
    useLatestEntityTypesOptional();
  const property = propertyTypes?.[propertyTypeId];
  const uses =
    entityTypes && latestEntityTypes && entityTypeParentIds && latestProperties
      ? propertyTypeUses(
          propertyTypeId,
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
        <Skeleton key={key} height={48} />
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
      <TopContextBar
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
            id: propertyTypeId,
          },
        ]}
        sx={{ bgcolor: "white" }}
      />
      {!property ? (
        <Box sx={{ p: 4 }}>
          {propertyTypes ? (
            <Typography>This property type is unavailable.</Typography>
          ) : (
            <Skeleton height={72} />
          )}
        </Box>
      ) : (
        <>
          <Box sx={typeHeaderContainerStyles}>
            <Container sx={inSlideContainerStyles}>
              <Stack spacing={2} alignItems="flex-start" sx={{ pb: 4 }}>
                <Typography
                  variant="h1"
                  fontWeight="bold"
                  sx={{ overflowWrap: "anywhere", maxWidth: "100%" }}
                >
                  {property.schema.title}
                </Typography>
                {property.schema.description && (
                  <Typography>{property.schema.description}</Typography>
                )}
                <Stack
                  direction="row"
                  alignItems="center"
                  gap={1}
                  sx={{ maxWidth: "100%", overflowX: "auto" }}
                >
                  <CopyableOntologyChip
                    versionedUrl={propertyTypeId}
                    hideOpenInNew
                  />
                  {isTypeArchived(property) && (
                    <Typography variant="smallTextLabels">Archived</Typography>
                  )}
                </Stack>
              </Stack>
            </Container>
          </Box>
          <TypeDefinitionContainer inSlide>
            <Stack spacing={4}>
              <Stack spacing={1.5}>
                <Typography variant="h5">Expected values</Typography>
                <Panel>{property.schema.oneOf.map(renderValue)}</Panel>
              </Stack>
              <Stack spacing={1.5}>
                <Typography variant="h5">
                  Used by{uses ? ` (${uses.length})` : ""}
                </Typography>
                <Panel>
                  {!uses ? (
                    <Skeleton height={48} />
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
