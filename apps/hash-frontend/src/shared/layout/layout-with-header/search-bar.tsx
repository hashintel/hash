import { useHotkeys } from "@mantine/hooks";
import {
  Box,
  ButtonBase,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
  useMediaQuery,
  useTheme,
} from "@mui/material";
import { useRouter } from "next/router";
import { useRef, useState } from "react";

import { useSlideStack } from "../../../pages/shared/slide-stack";
import { SearchIcon } from "../../icons/search-icon";
import { Button } from "../../ui";
import {
  placeholder,
  SearchField,
  SearchInput,
} from "./search-bar/search-input";

import type { Result } from "./search-bar/results";
import type { SearchState } from "./search-bar/search-input";

export const SearchBar = () => {
  const { pushToSlideStack, currentSlideRef } = useSlideStack();
  const router = useRouter();
  const theme = useTheme();
  const mobile = useMediaQuery(theme.breakpoints.down("md"));
  const [search, setSearch] = useState<SearchState>();
  const [property, setProperty] = useState<{
    result: Result;
    search: SearchState;
  }>();
  const trigger = useRef<HTMLButtonElement>(null);
  useHotkeys([
    [
      "mod+/",
      () => {
        if (!property && !currentSlideRef) {
          setSearch({});
        }
      },
    ],
  ]);
  const select = (result: Result, previous: SearchState) => {
    setSearch(undefined);
    const { target } = result;
    if (target.kind === "propertyType") {
      setProperty({ result, search: previous });
    } else if (target.kind === "page") {
      void router.push(target.href);
    } else {
      pushToSlideStack({ ...target, onEscape: () => setSearch(previous) });
    }
  };
  const close = (restoreFocus: boolean) => {
    setSearch(undefined);
    if (restoreFocus) {
      requestAnimationFrame(() => trigger.current?.focus());
    }
  };
  const closeProperty = () => {
    setProperty(undefined);
    close(true);
  };
  return (
    <>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          ml: { xs: 1.5, md: 2.5 },
          mr: "auto",
          width: { xs: 32, md: "min(46vw, 500px)" },
          ...(mobile &&
            search && {
              position: "absolute",
              insetInline: 0,
              top: "50%",
              transform: "translateY(-50%)",
              ml: 0,
              width: "100%",
              zIndex: 1,
              bgcolor: "white",
              px: 1.5,
              py: 1,
            }),
        }}
      >
        {search ? (
          <>
            <SearchInput initial={search} select={select} close={close} />
            {mobile && (
              <ButtonBase
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => close(true)}
                sx={{ pl: 1.5, height: 34, fontSize: 14 }}
              >
                Cancel
              </ButtonBase>
            )}
          </>
        ) : (
          <ButtonBase
            ref={trigger}
            onClick={() => setSearch({})}
            aria-label={placeholder}
            aria-keyshortcuts="Meta+/ Control+/"
            sx={({ palette }) => ({
              width: "100%",
              borderRadius: mobile ? "50%" : 2,
              "&:focus-visible": { outline: `2px solid ${palette.blue[50]}` },
              ...(mobile && {
                height: 32,
                border: "1px solid",
                borderColor: palette.gray[20],
                backgroundColor: palette.gray[10],
              }),
            })}
          >
            {mobile ? <SearchIcon sx={{ fontSize: 16 }} /> : <SearchField />}
          </ButtonBase>
        )}
      </Box>
      {/* Property types have no dedicated page or slide. Show their definition in place. */}
      {property?.result.target.kind === "propertyType" && (
        <Dialog
          open
          onClose={(_, reason) => {
            if (reason === "escapeKeyDown") {
              setProperty(undefined);
              setSearch(property.search);
            } else {
              closeProperty();
            }
          }}
          maxWidth="xs"
          fullWidth
          aria-labelledby="property-search-title"
        >
          <DialogTitle id="property-search-title">
            {property.result.title}
          </DialogTitle>
          <DialogContent>
            <Stack spacing={1}>
              <Typography variant="smallTextLabels" color="text.secondary">
                Property type · {property.result.detail}
              </Typography>
              <Typography>{property.result.target.description}</Typography>
              <Typography
                sx={{
                  overflowWrap: "anywhere",
                  fontSize: 12,
                  color: "text.secondary",
                  userSelect: "all",
                }}
              >
                {property.result.target.itemId}
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button size="small" onClick={closeProperty}>
              Close
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
};
