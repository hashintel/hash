import {
  Autocomplete,
  Box,
  CircularProgress,
  InputAdornment,
  Stack,
  Typography,
} from "@mui/material";
import { useState } from "react";

import { TextField } from "@hashintel/design-system";

import { AsteriskLightIcon } from "../../../icons/asterisk-light-icon";
import { FileRegularIcon } from "../../../icons/file-regular-icon";
import { FilesRegularIcon } from "../../../icons/files-regular-icon";
import { SearchIcon } from "../../../icons/search-icon";
import { useSearchResults } from "./use-search-results";

import type { Result } from "./results";

export const placeholder = "Search entities and types";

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
      renderInput={({ inputProps, InputProps, ...params }) => (
        <TextField
          {...params}
          autoFocus
          placeholder={placeholder}
          InputProps={{
            ...InputProps,
            inputProps: {
              ...inputProps,
              "aria-label": placeholder,
              maxLength: 128,
            },
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon sx={{ fontSize: 16 }} />
              </InputAdornment>
            ),
            endAdornment: (
              <>
                {!!term && loading && (
                  <CircularProgress size={14} aria-label="Searching" />
                )}
                {error && !!results.length && (
                  <Typography role="status" sx={{ fontSize: 11 }}>
                    {error}
                  </Typography>
                )}
                {InputProps.endAdornment}
              </>
            ),
          }}
          sx={({ palette }) => ({
            "& .MuiOutlinedInput-root.MuiInputBase-sizeSmall": {
              height: 34,
              pl: 1.5,
              borderRadius: 2,
              backgroundColor: palette.common.white,
              fontSize: 14,
            },
            "& .MuiOutlinedInput-root.Mui-focused .MuiOutlinedInput-notchedOutline":
              {
                borderWidth: 1,
                borderColor: palette.blue[50],
                boxShadow: `0 0 0 3px ${palette.blue[10]}`,
              },
            "& .MuiInputBase-input.MuiAutocomplete-input": {
              padding: "0 !important",
              minWidth: 0,
            },
          })}
        />
      )}
    />
  );
};
