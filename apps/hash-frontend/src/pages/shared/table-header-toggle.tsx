import {
  Box,
  ToggleButton,
  toggleButtonClasses,
  ToggleButtonGroup,
  Tooltip,
} from "@mui/material";

import { SegmentedControl } from "@hashintel/ds-components";

import { type ViewLayout, viewLayouts } from "./visualizer-views";

type TableHeaderToggleProps<Option extends ViewLayout> = {
  inPanel: boolean;
  options: Option[];
  setValue: (value: Option) => void;
  value: Option;
};

export const TableHeaderToggle = <Option extends ViewLayout>({
  inPanel,
  options,
  setValue,
  value: selectedValue,
}: TableHeaderToggleProps<Option>) => {
  if (inPanel) {
    return (
      <SegmentedControl
        aria-label="Layout"
        size="sm"
        value={selectedValue}
        onChange={setValue}
        items={options.map((value) => {
          const { label, iconName } = viewLayouts[value];
          return { value, label, iconName };
        })}
      />
    );
  }

  return (
    <ToggleButtonGroup
      value={selectedValue}
      exclusive
      onChange={(_, updatedValue) => {
        if (updatedValue) {
          setValue(updatedValue);
        }
      }}
      aria-label="view"
      size="small"
      sx={{
        gap: "3px",
        padding: "3px",
        borderRadius: "8px",
        backgroundColor: ({ palette }) => palette.gray[10],
        border: ({ palette }) => `1px solid ${palette.gray[20]}`,
        [`.${toggleButtonClasses.root}`]: {
          // Override the grouped defaults (shared borders, collapsed radii) so
          // each option is an independent pill on the track.
          border: "0 !important",
          borderRadius: "6px !important",
          margin: "0 !important",
          // A fixed square so every selected pill is 1:1.
          minWidth: 0,
          width: "26px",
          height: "26px",
          padding: 0,
          backgroundColor: "transparent",
          transition: ({ transitions }) =>
            transitions.create(["background-color", "box-shadow"]),
          svg: {
            transition: ({ transitions }) => transitions.create("color"),
            color: ({ palette }) => palette.gray[50],
          },
          "&:hover": {
            backgroundColor: "transparent",
            svg: {
              color: ({ palette }) => palette.gray[80],
            },
          },
          [`&.${toggleButtonClasses.selected}`]: {
            backgroundColor: ({ palette }) => palette.common.white,
            boxShadow: ({ boxShadows }) => boxShadows.sm,
            svg: {
              color: ({ palette }) => palette.gray[90],
            },
            "&:hover": {
              backgroundColor: ({ palette }) => palette.common.white,
            },
          },
        },
      }}
    >
      {options.map((optionValue) => {
        const { icon, tooltip } = viewLayouts[optionValue];
        return (
          <ToggleButton
            key={optionValue}
            disableRipple
            value={optionValue}
            aria-label={tooltip}
          >
            <Tooltip title={tooltip} placement="top">
              <Box sx={{ lineHeight: 0 }}>{icon}</Box>
            </Tooltip>
          </ToggleButton>
        );
      })}
    </ToggleButtonGroup>
  );
};
