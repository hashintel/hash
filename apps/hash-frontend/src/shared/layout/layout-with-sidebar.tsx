import { Box, Collapse, Stack, styled } from "@mui/material";
import { useEffect, useState } from "react";

import { IconButton } from "@hashintel/design-system";

import { EditBarScroller } from "../edit-bar-scroller";
import { ArrowRightToLineIcon } from "../icons";
import { useIsReadonlyModeForApp } from "../readonly-mode";
import { LayoutWithHeader } from "./layout-with-header";
import { HEADER_HEIGHT } from "./layout-with-header/page-header";
import {
  PageSidebar,
  collapsedSidebarWidth,
  useSidebarContext,
} from "./layout-with-sidebar/page-sidebar";
import { SidebarResizeHandle } from "./layout-with-sidebar/sidebar-resize-handle";

import type { FunctionComponent, ReactNode } from "react";

const Main = styled("main")(({ theme }) => ({
  flexGrow: 1,
  marginLeft: "auto",
  marginRight: "auto",
  minWidth: 0,
  width: "100%",
  minHeight: "100%",
  transition: theme.transitions.create("margin", {
    easing: theme.transitions.easing.sharp,
    duration: theme.transitions.duration.leavingScreen,
  }),
}));

export type LayoutWithSidebarProps = {
  children?: ReactNode;
  fullWidth?: boolean;
  grayBackground?: boolean;
};

export const LayoutWithSidebar: FunctionComponent<LayoutWithSidebarProps> = ({
  children,
  fullWidth = false,
  grayBackground = true,
}) => {
  const { openSidebar, sidebarOpen, sidebarWidth, resizing } =
    useSidebarContext();
  const isReadonlyMode = useIsReadonlyModeForApp();
  const [scrollingNode, setScrollingNode] = useState<HTMLElement | null>(null);

  useEffect(() => {
    setScrollingNode(document.body);
  }, []);

  return (
    <LayoutWithHeader>
      <Box
        sx={{
          display: "flex",
          position: "relative",
          minWidth: 0,
          width: "100%",
          overflowX: "hidden",
        }}
      >
        {!isReadonlyMode && <PageSidebar />}
        {!isReadonlyMode && <SidebarResizeHandle />}

        <Stack
          direction="row"
          style={{
            marginLeft: sidebarOpen || isReadonlyMode ? 0 : -sidebarWidth,
          }}
          sx={(theme) => ({
            flex: 1,
            minWidth: 0,
            width: "auto",
            position: "relative",
            overflowX: "hidden",
            overflowY: "hidden",
            transition: resizing
              ? "none"
              : theme.transitions.create("margin", {
                  easing: theme.transitions.easing.easeOut,
                  duration: theme.transitions.duration.enteringScreen,
                }),
          })}
        >
          <Collapse
            orientation="horizontal"
            timeout={resizing ? 0 : 100}
            in={!isReadonlyMode && !sidebarOpen}
          >
            <Stack
              alignItems="center"
              sx={({ palette, zIndex }) => ({
                background: palette.common.white,
                borderRight: `1px solid ${palette.gray[20]}`,
                height: "100%",
                p: 1,
                textAlign: "center",
                width: collapsedSidebarWidth,
                zIndex: zIndex.drawer,
              })}
            >
              <IconButton
                aria-label="Open sidebar"
                size="medium"
                sx={({ palette }) => ({
                  transform: "rotate(180deg)",

                  "&:hover": {
                    backgroundColor: palette.gray[20],
                    color: palette.gray[60],
                  },
                })}
                onClick={openSidebar}
              >
                <ArrowRightToLineIcon />
              </IconButton>
            </Stack>
          </Collapse>

          <Box
            sx={({ palette }) => ({
              backgroundColor: grayBackground
                ? palette.gray[10]
                : palette.common.white,
              display: "flex",
              minHeight: `calc(100vh - ${HEADER_HEIGHT}px)`,
              flex: 1,
              minWidth: 0,
              width: "auto",
            })}
          >
            <Main
              sx={({ spacing }) => ({
                ...(!fullWidth && {
                  padding: spacing(7, 10),
                  margin: "0 auto",
                  maxWidth: 820,
                }),
              })}
            >
              {/* Enables EditBar to make the page scroll as it animates in */}
              <EditBarScroller scrollingNode={scrollingNode}>
                {children}
              </EditBarScroller>
            </Main>
          </Box>
        </Stack>
      </Box>
    </LayoutWithHeader>
  );
};
