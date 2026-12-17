import { css, cva } from "@hashintel/ds-helpers/css";
import { Box, Grid, HStack, VStack } from "@hashintel/ds-helpers/jsx";
import { token } from "@hashintel/ds-helpers/tokens";

import type { PaletteName } from "./_types";
import type { CSSProperties } from "react";

const COLOR_PALETTES: readonly PaletteName[] = [
  "neutral",
  "blue",
  "red",
  "orange",
  "yellow",
  "green",
  "purple",
  "pink",
];

const variantNames = ["ghost", "outline", "soft", "defined", "solid"] as const;
type VariantName = (typeof variantNames)[number];

const variantColors = (variant: VariantName) =>
  ({
    "--variant-bg": token.var(`colors.colorPalette.${variant}.bg`),
    "--variant-bg-hover": token.var(`colors.colorPalette.${variant}.bg.hover`),
    "--variant-bg-active": token.var(
      `colors.colorPalette.${variant}.bg.active`,
    ),
    "--variant-bd": token.var(`colors.colorPalette.${variant}.bd`),
    "--variant-bd-hover": token.var(`colors.colorPalette.${variant}.bd.hover`),
    "--variant-bd-active": token.var(
      `colors.colorPalette.${variant}.bd.active`,
    ),
    "--variant-fg": token.var(`colors.colorPalette.${variant}.fg`),
    "--variant-fg-hover": token.var(`colors.colorPalette.${variant}.fg.hover`),
    "--variant-fg-active": token.var(
      `colors.colorPalette.${variant}.fg.active`,
    ),
  }) as CSSProperties;

const variantExample = cva({
  base: {
    borderWidth: "1px",
    borderStyle: "solid",
    backgroundColor: "var(--variant-bg)",
    borderColor: "var(--variant-bd)",
    color: "var(--variant-fg)",
    cursor: "pointer",
    userSelect: "none",
    _hover: {
      backgroundColor: "var(--variant-bg-hover)",
      borderColor: "var(--variant-bd-hover)",
      color: "var(--variant-fg-hover)",
    },
    _active: {
      backgroundColor: "var(--variant-bg-active)",
      borderColor: "var(--variant-bd-active)",
      color: "var(--variant-fg-active)",
    },
  },
  variants: {
    shape: {
      banner: {
        flex: "1",
        minWidth: "0",
        padding: "[12px]",
        borderRadius: "2xl",
        textStyle: "sm",
      },
      chip: {
        flexShrink: "0",
        px: "1",
        py: "[1px]",
        borderRadius: "md",
        textStyle: "xs",
        fontWeight: "medium",
        whiteSpace: "nowrap",
      },
    },
  },
});

const PaletteSection = ({ palette }: { palette: string }) => (
  <Box css={{ colorPalette: palette as "bg.min" }}>
    <VStack gap="2" css={{ alignItems: "stretch" }}>
      {variantNames.map((variant) => (
        <HStack key={variant} gap="3" style={variantColors(variant)}>
          <div className={variantExample({ shape: "banner" })}>
            <div className={css({ textStyle: "base", fontWeight: "semibold" })}>
              Banner title
            </div>
            <div className={css({ mt: "[2px]" })}>
              A short description of what happened.
            </div>
          </div>
          <div className={variantExample({ shape: "chip" })}>Chip</div>
        </HStack>
      ))}
    </VStack>
  </Box>
);

export const ColorVariantsDemo = () => (
  <Grid columns={2} gap="10" css={{ p: "6" }}>
    {COLOR_PALETTES.map((palette) => (
      <PaletteSection key={palette} palette={palette} />
    ))}
  </Grid>
);
