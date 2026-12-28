import { faAngleRight } from "@fortawesome/free-solid-svg-icons";
import {
  Box,
  Breadcrumbs as MuiBreadcrumbs,
  breadcrumbsClasses,
  ListItemIcon,
  ListItemText,
  Menu,
} from "@mui/material";
import {
  bindMenu,
  bindTrigger,
  usePopupState,
} from "material-ui-popup-state/hooks";
import { useRouter } from "next/router";

import { FontAwesomeIcon, IconButton } from "@hashintel/design-system";

import { Button, MenuItem } from "../../shared/ui";
import { PAGE_TITLE_PLACEHOLDER } from "./block-collection/page-title/page-title";

import type { ReactElement, ReactNode } from "react";

export type Breadcrumb = {
  title: string;
  href?: string;
  icon?: ReactNode | null;
  control?: ReactElement;
  id: string;
};

type SubMenuProps = {
  items: Breadcrumb[];
  defaultIcon: ReactNode;
};

const SubMenu = ({ items, defaultIcon }: SubMenuProps) => {
  const popupState = usePopupState({
    variant: "popover",
    popupId: "submenu",
  });

  return (
    <>
      <IconButton size="small" unpadded {...bindTrigger(popupState)}>
        …
      </IconButton>
      <Menu
        {...bindMenu(popupState)}
        transformOrigin={{
          vertical: "top",
          horizontal: "center",
        }}
      >
        {items.map((item) => (
          <MenuItem href={item.href} key={item.title}>
            <ListItemIcon>{item.icon ?? defaultIcon}</ListItemIcon>
            <ListItemText>{item.title || "Untitled"}</ListItemText>
          </MenuItem>
        ))}
      </Menu>
    </>
  );
};

export type BreadcrumbsProps = {
  crumbs: Breadcrumb[];
  defaultIcon?: ReactNode;
  scrollToTop: () => void;
};

export const Breadcrumbs = ({
  crumbs,
  defaultIcon,
  scrollToTop,
}: BreadcrumbsProps) => {
  const router = useRouter();
  let items: (Breadcrumb | { submenu: Breadcrumb[] })[] = crumbs;

  if (crumbs.length > 4) {
    items = [
      crumbs[0]!,
      {
        submenu: crumbs.slice(1, -1),
      },
      crumbs[crumbs.length - 1]!,
    ];
  }

  return (
    <MuiBreadcrumbs
      sx={{ [`& .${breadcrumbsClasses.separator}`]: { mx: 0.25 } }}
      separator={
        <FontAwesomeIcon
          icon={faAngleRight}
          sx={({ palette }) => ({
            fontSize: 14,
            color: palette.gray[50],
          })}
        />
      }
    >
      {items.map((item, index) => {
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition -- @todo improve logic or types to remove this comment
        if (item && "submenu" in item) {
          return (
            <SubMenu
              key={item.submenu.map((submenuItem) => submenuItem.id).join("-")}
              items={item.submenu}
              defaultIcon={defaultIcon}
            />
          );
        }

        if (item.control) {
          return <Box key={item.id}>{item.control}</Box>;
        }

        let maxLength = 18;
        if (items.length === 1 || index !== 0) {
          maxLength = 36;
        }

        return (
          <Box key={item.title}>
            <Button
              disabled={!item.href}
              variant="tertiary_quiet"
              // don't attach href if it's the current page
              {...(item.href &&
                !item.href.includes(router.asPath) && { href: item.href })}
              onClick={() => {
                if (item.href?.includes(router.asPath)) {
                  scrollToTop();
                }
              }}
              size="xs"
              startIcon={
                item.icon === null ? undefined : (item.icon ?? defaultIcon)
              }
              sx={{
                background: "transparent",
                "&:disabled": {
                  background: "transparent",
                  borderColor: "transparent",
                  color: "inherit",
                },
                px: 1,
              }}
            >
              <Box
                component="span"
                sx={{
                  maxWidth: `${maxLength}ch`,
                  whiteSpace: "nowrap",
                  overflowX: "hidden",
                  textOverflow: "ellipsis",
                }}
              >
                {item.title || PAGE_TITLE_PLACEHOLDER}
              </Box>
            </Button>
          </Box>
        );
      })}
    </MuiBreadcrumbs>
  );
};
