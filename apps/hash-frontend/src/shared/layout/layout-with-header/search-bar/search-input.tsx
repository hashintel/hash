import { useOs } from "@mantine/hooks";
import {
  Paper,
  Popper,
  Box,
  CircularProgress,
  Stack,
  Typography,
} from "@mui/material";
import { useCallback, useId, useState } from "react";

import { AsteriskLightIcon } from "../../../icons/asterisk-light-icon";
import { FileRegularIcon } from "../../../icons/file-regular-icon";
import { FilesRegularIcon } from "../../../icons/files-regular-icon";
import { SearchIcon } from "../../../icons/search-icon";
import { useSearchResults } from "./use-search-results";

import type { Result } from "./results";
import type { InputHTMLAttributes } from "react";

export const placeholder = "Search entities and types";

// Keep the same geometry while mounting the search queries only on demand.
export const SearchField = ({
  inputProps,
  loading,
  error,
}: {
  inputProps?: InputHTMLAttributes<HTMLInputElement>;
  loading?: boolean;
  error?: string;
}) => {
  const os = useOs();
  return (
    <Box
      component="span"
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
      {inputProps ? (
        <Box
          component="input"
          {...inputProps}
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
      {!inputProps?.value && (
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
    </Box>
  );
};

export type SearchState = {
  input?: string;
  results?: Result[];
  index?: number;
};

export const SearchInput = ({
  initial,
  select,
  close,
}: {
  initial: SearchState;
  select: (result: Result, previous: SearchState) => void;
  close: (restoreFocus: boolean) => void;
}) => {
  const [input, setInput] = useState(initial.input ?? "");
  const [index, setIndex] = useState(initial.index ?? 0);
  // Escape restores the exact list, even if the underlying data has changed.
  // Editing the query resumes live search.
  const [snapshot, setSnapshot] = useState(initial.results);
  const term = input.trim();
  const live = useSearchResults(snapshot ? "" : term);
  const results = snapshot ?? live.results;
  const loading = !snapshot && live.loading;
  const error = snapshot ? undefined : live.error;
  const [anchor, setAnchor] = useState<HTMLDivElement | null>(null);
  const listId = useId();
  const optionId = (i: number) => `${listId}-${i}`;
  const revealOption = useCallback((element: HTMLLIElement | null) => {
    element?.scrollIntoView({ block: "nearest" });
  }, []);
  const choose = (i: number) => {
    const result = results[i];
    if (result) {
      select(result, { input, results, index: i });
    }
  };

  return (
    <Box ref={setAnchor} sx={{ width: "100%", minWidth: 0 }}>
      <SearchField
        loading={!!term && loading}
        error={results.length ? error : undefined}
        inputProps={{
          value: input,
          role: "combobox",
          autoComplete: "off",
          autoCapitalize: "none",
          spellCheck: false,
          "aria-autocomplete": "list",
          "aria-expanded": !!term,
          "aria-controls": term ? listId : undefined,
          "aria-activedescendant": results[index] ? optionId(index) : undefined,
          onBlur: () => close(false),
          onChange: (event) => {
            setSnapshot(undefined);
            setInput(event.currentTarget.value);
            setIndex(0);
          },
          onKeyDown: (event) => {
            if (event.nativeEvent.isComposing) {
              return;
            }
            if (event.key === "Escape") {
              event.stopPropagation();
              event.preventDefault();
              if (!event.repeat) {
                close(true);
              }
              return;
            }
            if (!results.length) {
              return;
            }
            switch (event.key) {
              case "Enter":
                choose(index);
                break;
              case "ArrowDown":
                setIndex((index + 1) % results.length);
                break;
              case "ArrowUp":
                setIndex((index + results.length - 1) % results.length);
                break;
              case "Home":
                setIndex(0);
                break;
              case "End":
                setIndex(results.length - 1);
                break;
              case "Tab": {
                const next = index + (event.shiftKey ? -1 : 1);
                if (!results[next]) {
                  return;
                }
                setIndex(next);
                break;
              }
              default:
                return;
            }
            event.preventDefault();
          },
        }}
      />
      <Popper
        open={!!term && !!anchor}
        anchorEl={anchor}
        placement="bottom-start"
        sx={({ zIndex }) => ({
          width: anchor?.clientWidth,
          zIndex: zIndex.modal,
        })}
      >
        <Paper
          sx={({ palette, boxShadows }) => ({
            mt: 0.75,
            borderRadius: 2,
            border: "1px solid",
            borderColor: palette.gray[20],
            boxShadow: boxShadows.md,
            overflow: "hidden",
          })}
        >
          {!results.length && (
            <Typography
              role="status"
              sx={({ palette }) => ({
                fontSize: 14,
                color: palette.gray[70],
                p: 1.5,
              })}
            >
              {loading ? "Searching…" : (error ?? "No results found")}
            </Typography>
          )}
          <Box
            component="ul"
            id={listId}
            role="listbox"
            aria-label="Search results"
            onMouseDown={(event) => event.preventDefault()}
            sx={{
              m: 0,
              p: 0,
              py: results.length ? 0.5 : 0,
              maxHeight: "min(480px, 65vh)",
              overflowY: "auto",
            }}
          >
            {results.map((result, i) => {
              const Icon =
                result.kind === "Entity"
                  ? AsteriskLightIcon
                  : result.kind === "Page" || result.kind === "Dashboard"
                    ? FileRegularIcon
                    : FilesRegularIcon;
              return (
                <Box
                  component="li"
                  id={optionId(i)}
                  key={result.target.itemId}
                  role="option"
                  aria-selected={i === index}
                  ref={i === index ? revealOption : undefined}
                  onMouseMove={() => setIndex(i)}
                  onClick={() => choose(i)}
                  sx={({ palette }) => ({
                    display: "flex",
                    alignItems: "center",
                    minHeight: 46,
                    px: 1.5,
                    py: 0.75,
                    gap: 1.25,
                    cursor: "pointer",
                    backgroundColor: i === index ? palette.blue[10] : undefined,
                  })}
                >
                  <Icon
                    sx={{
                      fontSize: 16,
                      color: ({ palette }) => palette.gray[50],
                    }}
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
            })}
          </Box>
        </Paper>
      </Popper>
    </Box>
  );
};
