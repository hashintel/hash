import { Box, Tab, Typography } from "@mui/material";

import { Button, Chip, Icon, Menu } from "@hashintel/ds-components";

import type { ItemOrGroup, MenuItem } from "@hashintel/ds-components";
import type { TabProps, Theme } from "@mui/material";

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

// Both components are direct children of Tabs so it can manage selection and arrow keys.
export const OpenViewTab = ({
  name,
  first,
  onClose,
  ...props
}: TabProps<"div"> & {
  name: string;
  first: boolean;
  onClose?: () => void;
}) => (
  <Tab
    {...props}
    component="div"
    disableRipple
    sx={first ? divider : undefined}
    aria-label={name}
    aria-keyshortcuts={onClose ? "Delete" : undefined}
    onKeyDown={(event) => {
      if (onClose && event.key === "Delete") {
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
      onClose ? (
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
      ) : undefined
    }
  />
);

export const ViewsMenuTab = ({
  items,
  first,
  count,
  ...props
}: TabProps & {
  items: ItemOrGroup<MenuItem>[];
  first: boolean;
  count: number;
}) => (
  <Menu
    items={items}
    trigger={
      <Tab
        {...props}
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
