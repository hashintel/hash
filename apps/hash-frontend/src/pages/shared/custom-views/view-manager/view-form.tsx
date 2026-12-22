import { Autocomplete, Box, Stack, Typography } from "@mui/material";
import { useState } from "react";

import { extractBaseUrl } from "@blockprotocol/type-system";
import { TextField } from "@hashintel/design-system";

import { useLatestEntityTypesOptional } from "../../../../shared/entity-types-context/hooks";
import { useEntityTypesContextRequired } from "../../../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { usePropertyTypes } from "../../../../shared/property-types-context";
import { Button, MenuItem } from "../../../../shared/ui";
import { useDataTypesContext } from "../../data-types-context";

import type { CustomViews } from "../../custom-views";
import type { Layout, Lookup } from "../model";
import type {
  BaseUrl,
  EntityTypeWithMetadata,
} from "@blockprotocol/type-system";

type Target = CustomViews["editable"][number];
type Field = { url: BaseUrl; title: string; numeric: boolean };

const FieldPicker = ({
  label,
  fields,
  selected,
  onChange,
}: {
  label: string;
  fields: Field[];
  selected: BaseUrl[];
  onChange: (urls: BaseUrl[]) => void;
}) => (
  <Stack spacing={1}>
    <Typography variant="smallTextLabels" fontWeight={500}>
      {label}
    </Typography>
    <Stack direction="row" gap={1} flexWrap="wrap">
      {fields.map(({ url, title }) => {
        const order = selected.indexOf(url);
        return (
          <Box
            component="button"
            type="button"
            key={url}
            aria-pressed={order >= 0}
            disabled={order < 0 && selected.length >= 6}
            onClick={() =>
              onChange(
                order < 0
                  ? [...selected, url]
                  : selected.filter((item) => item !== url),
              )
            }
            sx={{
              border: 1,
              borderRadius: 1,
              px: 1.25,
              py: 0.75,
              fontFamily: "inherit",
              fontWeight: 500,
              fontSize: 13,
              cursor: "pointer",
              borderColor: order >= 0 ? "blue.40" : "gray.30",
              color: order >= 0 ? "blue.70" : "gray.70",
              bgcolor: order >= 0 ? "blue.10" : "common.white",
              "&:hover": { borderColor: "blue.50" },
              "&:disabled": { opacity: 0.5, cursor: "default" },
            }}
          >
            {order >= 0 ? `${order + 1} · ` : ""}
            {title}
          </Box>
        );
      })}
      {!fields.length && (
        <Typography variant="smallTextParagraphs">
          This type has no properties.
        </Typography>
      )}
    </Stack>
  </Stack>
);

export const ViewForm = ({
  target,
  onChange,
}: {
  target: Target;
  onChange: (name: string, layout: Layout) => void;
}) => {
  const { type, kind, view } = target;
  const { entityTypes, entityTypeParentIds } = useEntityTypesContextRequired();
  const { latestEntityTypes } = useLatestEntityTypesOptional();
  const { propertyTypes } = usePropertyTypes({ includeArchived: true });
  const { dataTypes } = useDataTypesContext();
  const [name, setName] = useState(view?.name ?? "");
  const [fields, setFields] = useState(view?.layout.fields ?? []);
  const [lookup, setLookup] = useState<Lookup | undefined>(
    view?.layout.lookup ??
      (kind === "type"
        ? {
            direction: "instances",
            typeBaseUrl: type.metadata.recordId.baseUrl,
            columns: [],
          }
        : undefined),
  );

  const fieldsFor = (source: EntityTypeWithMetadata) => {
    const typeIds = new Set([
      source.schema.$id,
      ...(entityTypeParentIds?.[source.schema.$id] ?? []),
    ]);
    const options = new Map<BaseUrl, Field>();
    for (const { schema } of entityTypes ?? []) {
      if (!typeIds.has(schema.$id)) {
        continue;
      }
      for (const property of Object.values(schema.properties)) {
        const ref = "$ref" in property ? property.$ref : property.items.$ref;
        const url = extractBaseUrl(ref);
        const definition = propertyTypes?.[ref]?.schema;
        options.set(url, {
          url,
          title: definition?.title ?? url.split("/").at(-2) ?? url,
          numeric:
            "$ref" in property &&
            !!definition?.oneOf.some((value) => {
              const dataType =
                "$ref" in value ? dataTypes?.[value.$ref]?.schema : undefined;
              return (
                dataType && "type" in dataType && dataType.type === "number"
              );
            }),
        });
      }
    }
    return Array.from(options.values()).sort((left, right) =>
      left.title.localeCompare(right.title),
    );
  };
  const choices =
    latestEntityTypes
      ?.slice()
      .sort((left, right) =>
        left.schema.title.localeCompare(right.schema.title),
      ) ?? [];
  const related =
    kind === "type"
      ? type
      : choices.find(
          (item) => item.metadata.recordId.baseUrl === lookup?.typeBaseUrl,
        );
  const columns = related ? fieldsFor(related) : [];
  const valid = name.trim().length > 0 && (!!lookup || fields.length > 0);
  return (
    <Stack
      component="form"
      gap={2.5}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        if (valid) {
          onChange(name.trim(), { fields, lookup });
        }
      }}
    >
      <TextField
        label="View name"
        value={name}
        inputProps={{ maxLength: 48 }}
        required
        size="small"
        placeholder={kind === "type" ? "Portfolio" : "Highlights"}
        onChange={(event) => setName(event.target.value)}
      />
      {kind === "entity" && (
        <FieldPicker
          label="Featured properties · choose up to six in display order"
          fields={fieldsFor(type)}
          selected={fields}
          onChange={setFields}
        />
      )}
      {kind === "entity" && (
        <Autocomplete
          size="small"
          options={choices}
          getOptionLabel={(option) => option.schema.title}
          getOptionKey={(option) => option.schema.$id}
          isOptionEqualToValue={(option, value) =>
            option.schema.$id === value.schema.$id
          }
          value={related ?? null}
          onChange={(_, choice) =>
            setLookup(
              choice
                ? {
                    typeBaseUrl: choice.metadata.recordId.baseUrl,
                    direction: "outgoing",
                    columns: [],
                  }
                : undefined,
            )
          }
          renderInput={(params) => (
            <TextField
              {...params}
              label="Linked entities (optional)"
              placeholder="Search by entity type"
            />
          )}
        />
      )}
      {lookup && (
        <>
          {kind === "entity" && (
            <TextField
              select
              size="small"
              label="Link direction"
              value={lookup.direction}
              onChange={(event) =>
                setLookup({
                  ...lookup,
                  direction:
                    event.target.value === "incoming" ? "incoming" : "outgoing",
                })
              }
            >
              <MenuItem value="outgoing">Linked from this entity</MenuItem>
              <MenuItem value="incoming">Linking to this entity</MenuItem>
            </TextField>
          )}
          <FieldPicker
            label="Table columns · choose up to six in display order"
            fields={columns}
            selected={lookup.columns}
            onChange={(urls) => setLookup({ ...lookup, columns: urls })}
          />
          <TextField
            select
            size="small"
            label="Summary metrics"
            value={lookup.metric ?? "count"}
            onChange={(event) =>
              setLookup({
                ...lookup,
                metric: columns.find(
                  (field) => field.url === event.target.value,
                )?.url,
              })
            }
          >
            <MenuItem value="count">Count only</MenuItem>
            {columns
              .filter((field) => field.numeric || field.url === lookup.metric)
              .map((field) => (
                <MenuItem key={field.url} value={field.url}>
                  Count, total and average · {field.title}
                </MenuItem>
              ))}
          </TextField>
        </>
      )}
      <Stack
        direction="row"
        alignItems="center"
        gap={2}
        justifyContent="space-between"
      >
        <Typography variant="smallTextParagraphs" color="gray.70">
          Everyone sees this layout. Results follow each viewer’s permissions.
        </Typography>
        <Button
          size="small"
          type="submit"
          disabled={!valid}
          sx={{ flexShrink: 0 }}
        >
          Save view
        </Button>
      </Stack>
    </Stack>
  );
};
