import { useHotkeys, useOs } from "@mantine/hooks";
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
import { placeholder, SearchInput } from "./search-bar/search-input";

import type { Result } from "./search-bar/results";

export const SearchBar = () => {
  const { pushToSlideStack } = useSlideStack();
  const router = useRouter();
  const theme = useTheme();
  const os = useOs();
  const mobile = useMediaQuery(theme.breakpoints.down("md"));
  const [active, setActive] = useState(false);
  const [property, setProperty] = useState<Result>();
  const trigger = useRef<HTMLButtonElement>(null);
  useHotkeys([
    [
      "mod+/",
      () => {
        if (!property) {
          setActive(true);
        }
      },
    ],
  ]);
  const select = (result: Result) => {
    setActive(false);
    const { target } = result;
    if (target.kind === "propertyType") {
      setProperty(result);
    } else if (target.kind === "page") {
      void router.push(target.href);
    } else {
      pushToSlideStack(target);
    }
  };
  const close = (restoreFocus: boolean) => {
    setActive(false);
    if (restoreFocus) {
      requestAnimationFrame(() => trigger.current?.focus());
    }
  };
  return (
    <>
      <Box
        sx={{
          display: "flex",
          alignItems: "center",
          ...(mobile && !active
            ? { ml: "auto", mr: 1 }
            : {
                position: "absolute",
                top: "50%",
                transform: "translate(-50%, -50%)",
                left: "50%",
                width: mobile ? "100%" : "min(46%, 500px)",
                zIndex: 1,
                bgcolor: "white",
                ...(mobile && { px: 1.5, py: 1 }),
              }),
        }}
      >
        {active ? (
          <>
            <SearchInput select={select} close={close} />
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
            onClick={() => setActive(true)}
            aria-label={placeholder}
            aria-keyshortcuts="Meta+/ Control+/"
            sx={({ palette }) => ({
              width: mobile ? 32 : "100%",
              height: mobile ? 32 : 34,
              borderRadius: mobile ? "50%" : 2,
              border: "1px solid",
              borderColor: palette.gray[20],
              backgroundColor: palette.gray[10],
              color: palette.gray[60],
              px: mobile ? 0 : 1.5,
              gap: 1,
              justifyContent: mobile ? "center" : "flex-start",
              fontSize: 14,
              "&:hover": { borderColor: palette.gray[30] },
              "&:focus-visible": { outline: `2px solid ${palette.blue[50]}` },
            })}
          >
            <SearchIcon sx={{ fontSize: 16 }} />
            {!mobile && (
              <>
                {placeholder}
                <Box
                  component="kbd"
                  sx={({ palette }) => ({
                    ml: "auto",
                    px: 0.75,
                    borderRadius: 1,
                    border: "1px solid",
                    borderColor: palette.gray[30],
                    backgroundColor: palette.white,
                    fontFamily: "inherit",
                    fontSize: 12,
                    color: palette.gray[60],
                  })}
                >
                  {os === "macos" || os === "ios" ? "⌘" : "Ctrl"} /
                </Box>
              </>
            )}
          </ButtonBase>
        )}
      </Box>
      {/* Property types have no dedicated page or slide. Show their definition in place. */}
      {property?.target.kind === "propertyType" && (
        <Dialog
          open
          onClose={() => setProperty(undefined)}
          maxWidth="xs"
          fullWidth
          aria-labelledby="property-search-title"
        >
          <DialogTitle id="property-search-title">{property.title}</DialogTitle>
          <DialogContent>
            <Stack spacing={1}>
              <Typography variant="smallTextLabels" color="text.secondary">
                Property type · {property.detail}
              </Typography>
              <Typography>{property.target.description}</Typography>
              <Typography
                sx={{
                  overflowWrap: "anywhere",
                  fontSize: 12,
                  color: "text.secondary",
                  userSelect: "all",
                }}
              >
                {property.target.itemId}
              </Typography>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button size="small" onClick={() => setProperty(undefined)}>
              Close
            </Button>
          </DialogActions>
        </Dialog>
      )}
    </>
  );
};
