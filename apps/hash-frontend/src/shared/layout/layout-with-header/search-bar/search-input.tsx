import { useOs } from "@mantine/hooks";
import {
  Autocomplete,
  Box,
  CircularProgress,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";

import { AsteriskLightIcon } from "../../../icons/asterisk-light-icon";
import { FileRegularIcon } from "../../../icons/file-regular-icon";
import { FilesRegularIcon } from "../../../icons/files-regular-icon";
import { SearchIcon } from "../../../icons/search-icon";
import { useSearchResults } from "./use-search-results";

import type { Result } from "./results";
import type { AutocompleteRenderInputParams } from "@mui/material";

export const placeholder = "Search entities and types";

// Keep the same geometry while mounting the search queries only on demand.
export const SearchField = ({
  params,
  loading,
  error,
}: {
  params?: AutocompleteRenderInputParams;
  loading?: boolean;
  error?: string;
}) => {
  const os = useOs();
  return (
    <Box
      component="span"
      ref={params?.InputProps.ref}
      sx={({ palette, typography }) => ({
        display: "flex",
        alignItems: "center",
        width: "100%",
        height: 34,
        gap: 1,
        px: 1.5,
        borderRadius: 2,
        border: "1px solid",
        borderColor: palette.gray[20],
        backgroundColor: palette.gray[10],
        color: palette.gray[60],
        fontFamily: typography.fontFamily,
        fontSize: 14,
        fontWeight: 400,
        lineHeight: "20px",
        cursor: "text",
        "&:hover": { borderColor: palette.gray[30] },
        "&:focus-within": {
          borderColor: palette.blue[50],
          boxShadow: `0 0 0 3px ${palette.blue[10]}`,
        },
      })}
    >
      <SearchIcon sx={{ fontSize: 16 }} />
      {params ? (
        <Box
          component="input"
          {...params.inputProps}
          autoFocus
          placeholder={placeholder}
          aria-label={placeholder}
          aria-keyshortcuts="Meta+/ Control+/"
          maxLength={128}
          sx={({ palette }) => ({
            flex: 1,
            minWidth: 0,
            border: 0,
            padding: 0,
            outline: "none",
            background: "transparent",
            color: palette.gray[90],
            font: "inherit",
            "&::placeholder": { color: palette.gray[60], opacity: 1 },
          })}
        />
      ) : (
        placeholder
      )}
      {loading && <CircularProgress size={14} aria-label="Searching" />}
      {error && (
        <Typography role="status" sx={{ fontSize: 11 }}>
          {error}
        </Typography>
      )}
      {!params?.inputProps.value && (
        <Box
          component="kbd"
          sx={({ palette }) => ({
            display: { xs: "none", md: "block" },
            ml: "auto",
            px: 0.75,
            borderRadius: 1,
            border: "1px solid",
            borderColor: palette.gray[30],
            backgroundColor: palette.white,
            fontFamily: "inherit",
            fontSize: 12,
            lineHeight: "16px",
          })}
        >
          {os === "macos" || os === "ios" ? "⌘" : "Ctrl"} /
        </Box>
      )}
      {params?.InputProps.endAdornment}
    </Box>
  );
};

export const SearchInput = ({
  select,
  close,
}: {
  select: (result: Result) => void;
  close: (restoreFocus: boolean) => void;
}) => {
  const [input, setInput] = useState("");
  const term = input.trim();
  const { results, loading, error } = useSearchResults(term);
  return (
    <Autocomplete<Result, false, false, false>
      open={!!term}
      autoHighlight
      forcePopupIcon={false}
      options={results}
      filterOptions={(items) => items}
      getOptionLabel={(item) => item.title}
      getOptionKey={(item) => item.target.itemId}
      inputValue={input}
      onInputChange={(_, text, reason) => {
        if (reason !== "reset") {
          setInput(text);
        }
      }}
      onChange={(_, value) => {
        if (value) {
          select(value);
        }
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          close(true);
        }
      }}
      onBlur={() => close(false)}
      loading={loading}
      noOptionsText={error ?? "No results found"}
      loadingText="Searching…"
      size="small"
      fullWidth
      componentsProps={{
        popper: { sx: { maxWidth: { md: "min(46vw, 500px)" } } },
        paper: {
          sx: ({ palette, boxShadows }) => ({
            mt: 0.75,
            borderRadius: 2,
            border: "1px solid",
            borderColor: palette.gray[20],
            boxShadow: boxShadows.md,
            "& .MuiAutocomplete-listbox": {
              py: 0.5,
              maxHeight: "min(480px, 65vh)",
            },
            "& .MuiAutocomplete-option": { minHeight: 46, px: 1.5, gap: 1.25 },
            "& .MuiAutocomplete-option.Mui-focused": {
              backgroundColor: palette.blue[10],
            },
            "& .MuiAutocomplete-loading, & .MuiAutocomplete-noOptions": {
              fontSize: 14,
              color: palette.gray[70],
              p: 1.5,
            },
          }),
        },
      }}
      renderOption={({ key, ...props }, result) => {
        const Icon =
          result.kind === "Entity"
            ? AsteriskLightIcon
            : result.kind === "Page" || result.kind === "Dashboard"
              ? FileRegularIcon
              : FilesRegularIcon;
        return (
          <Box component="li" key={key} {...props}>
            <Icon
              sx={{ fontSize: 16, color: ({ palette }) => palette.gray[50] }}
            />
            <Stack sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                noWrap
                sx={{ fontSize: 14, fontWeight: 500, lineHeight: 1.45 }}
              >
                {result.title}
              </Typography>
              {!!result.detail && (
                <Typography
                  noWrap
                  sx={{
                    fontSize: 12,
                    lineHeight: 1.5,
                    color: ({ palette }) => palette.gray[60],
                  }}
                >
                  {result.detail}
                </Typography>
              )}
            </Stack>
            <Typography
              sx={{
                fontSize: 12,
                color: ({ palette }) => palette.gray[60],
                whiteSpace: "nowrap",
              }}
            >
              {result.kind}
            </Typography>
          </Box>
        );
      }}
      renderInput={(params) => (
        <SearchField
          params={params}
          loading={!!term && loading}
          error={results.length ? error : undefined}
        />
      )}
    />
  );
};
