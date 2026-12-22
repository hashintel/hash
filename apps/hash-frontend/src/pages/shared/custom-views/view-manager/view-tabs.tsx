import { Box, Tab, Typography } from "@mui/material";
import { useEffect, useRef, useState } from "react";

import { Button, Chip, Icon, Menu } from "@hashintel/ds-components";

import { Tabs } from "../../../../shared/ui/tabs";

import type { ItemOrGroup, MenuItem } from "@hashintel/ds-components";
import type { TabProps, Theme } from "@mui/material";
import type { ReactNode } from "react";

const divider = (theme: Theme) => ({
  ml: 1,
  overflow: "visible",
  "&::before": {
    content: '""',
    position: "absolute",
    left: theme.spacing(-2),
    top: "50%",
    transform: "translateY(-50%)",
    width: "1px",
    height: 18,
    backgroundColor: theme.palette.gray[30],
    pointerEvents: "none",
  },
});

const fadeWidth = 40;

export const ViewTabs = ({
  children,
  value,
}: {
  children: ReactNode;
  value: string | false;
}) => {
  const scroller = useRef<HTMLDivElement>(null);
  const [left, setLeft] = useState(false);
  const [right, setRight] = useState(false);

  useEffect(() => {
    const strip = scroller.current;
    const list = strip?.firstElementChild;
    if (!strip || !list) {
      return;
    }
    const updateEdges = () => {
      setLeft(strip.scrollLeft > 1);
      setRight(strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1);
    };
    const revealSelected = () => {
      const selected = list.querySelector('[aria-selected="true"]');
      if (selected) {
        const tab = selected.getBoundingClientRect();
        const bounds = strip.getBoundingClientRect();
        if (tab.left < bounds.left + fadeWidth) {
          strip.scrollLeft += tab.left - bounds.left - fadeWidth;
        } else if (tab.right > bounds.right - fadeWidth) {
          strip.scrollLeft += tab.right - bounds.right + fadeWidth;
        }
      }
      updateEdges();
    };
    const observer = new ResizeObserver(updateEdges);
    observer.observe(strip);
    observer.observe(list);
    strip.addEventListener("scroll", updateEdges);
    revealSelected();
    return () => {
      observer.disconnect();
      strip.removeEventListener("scroll", updateEdges);
    };
  }, [value]);

  const scrollButton = (side: "left" | "right") => (
    <Box
      className="hash-ds-root"
      style={{
        background: `linear-gradient(to ${side}, transparent, white 60%)`,
      }}
      sx={{
        position: "absolute",
        [side]: 0,
        insetBlock: 0,
        width: fadeWidth,
        display: "flex",
        alignItems: "center",
        justifyContent: side === "left" ? "flex-start" : "flex-end",
        pointerEvents: "none",
        "& button": { pointerEvents: "auto" },
      }}
    >
      <Button
        aria-label={`Scroll tabs ${side}`}
        size="xs"
        variant="ghost"
        tone="neutral"
        iconName={side === "left" ? "chevronLeft" : "chevronRight"}
        onClick={() => {
          const strip = scroller.current;
          if (strip) {
            strip.scrollBy({
              left: (side === "left" ? -1 : 1) * strip.clientWidth * 0.8,
              behavior: "smooth",
            });
          }
        }}
      />
    </Box>
  );

  return (
    <Box sx={{ position: "relative", minWidth: 0 }}>
      <Box
        ref={scroller}
        sx={{
          overflowX: "auto",
          overscrollBehaviorX: "contain",
          scrollbarWidth: "none",
          scrollPaddingInline: `${fadeWidth}px`,
          pb: "1px",
          mb: "-1px",
          "&::-webkit-scrollbar": { display: "none" },
        }}
      >
        <Tabs value={value} sx={{ width: "max-content" }}>
          {children}
        </Tabs>
      </Box>
      {left && scrollButton("left")}
      {right && scrollButton("right")}
    </Box>
  );
};

export const OpenViewTab = ({
  name,
  first,
  onClose,
  ...props
}: TabProps<"div"> & {
  name: string;
  first: boolean;
  onClose: () => void;
}) => (
  <Tab
    {...props}
    component="div"
    disableRipple
    sx={first ? divider : undefined}
    aria-label={name}
    aria-keyshortcuts="Delete"
    onKeyDown={(event) => {
      if (event.key === "Delete") {
        event.preventDefault();
        const tab = event.currentTarget;
        const neighbor = tab.nextElementSibling ?? tab.previousElementSibling;
        onClose();
        if (neighbor instanceof HTMLElement) {
          neighbor.focus();
        }
      }
    }}
    label={
      <Typography
        variant="smallTextLabels"
        fontWeight={500}
        noWrap
        title={name}
        sx={{ maxWidth: 220 }}
      >
        {name}
      </Typography>
    }
    iconPosition="end"
    icon={
      <Box
        component="span"
        className="hash-ds-root"
        style={{ background: "transparent", display: "inline-flex" }}
      >
        <Button
          size="xs"
          variant="ghost"
          tone="neutral"
          iconName="close"
          tabIndex={-1}
          aria-label={`Close ${name} tab`}
          tooltip={`Close ${name} tab`}
          onClick={(event) => {
            event.stopPropagation();
            onClose();
          }}
        />
      </Box>
    }
  />
);

export const ViewsMenu = ({
  items,
  first,
  count,
}: {
  items: ItemOrGroup<MenuItem>[];
  first: boolean;
  count: number;
}) => (
  <Menu
    items={items}
    trigger={
      <Tab
        role="button"
        tabIndex={0}
        sx={first ? divider : undefined}
        label={
          <Typography variant="smallTextLabels" fontWeight={500} noWrap>
            Views
          </Typography>
        }
        iconPosition="end"
        icon={
          <Box
            component="span"
            className="hash-ds-root"
            style={{
              background: "transparent",
              color: "inherit",
              display: "inline-flex",
              alignItems: "center",
              gap: 6,
            }}
          >
            {count > 0 && (
              <Chip
                size="xs"
                variant="soft"
                shape="round"
                color="grey"
                aria-label={`${count} ${count === 1 ? "view" : "views"}`}
              >
                {count}
              </Chip>
            )}
            <Icon name="chevronDown" size="xs" />
          </Box>
        }
      />
    }
  />
);
