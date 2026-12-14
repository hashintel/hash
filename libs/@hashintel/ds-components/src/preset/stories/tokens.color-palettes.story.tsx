import { css } from "@hashintel/ds-helpers/css";
import { Box, HStack, VStack } from "@hashintel/ds-helpers/jsx";
import { token } from "@hashintel/ds-helpers/tokens";

import type {
  AccentAlphaStep,
  AccentSolidStep,
  AlphaStep,
  PaletteName,
  PoleAlphaStep,
  SolidStep,
} from "./_types";
import type { Token } from "@hashintel/ds-helpers/tokens";
import type { ReactNode } from "react";

const DIAGONAL_PATTERN_SVG = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16'%3E%3Cpath d='M-4,4 l8,-8 M0,16 l16,-16 M12,20 l8,-8' stroke='%23808080' stroke-width='0.5' stroke-opacity='0.3'/%3E%3C/svg%3E")`;

const TransparencyBackground = ({ children }: { children: ReactNode }) => (
  <Box
    css={{ p: "4", borderRadius: "md" }}
    style={{
      backgroundImage: DIAGONAL_PATTERN_SVG,
      backgroundSize: "16px 16px",
    }}
  >
    {children}
  </Box>
);

const STATUS_ALIASES: Record<string, string> = {
  blue: "status.info",
  green: "status.success",
  orange: "status.warning",
  red: "status.error",
};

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

const neutralSolidSteps: readonly SolidStep[] = [
  "s05",
  "s10",
  "s15",
  "s20",
  "s30",
  "s40",
  "s50",
  "s60",
  "s70",
  "s80",
  "s90",
];

const neutralAlphaSteps: readonly AlphaStep[] = [
  "a05",
  "a10",
  "a15",
  "a20",
  "a30",
  "a40",
  "a50",
  "a60",
  "a70",
  "a80",
  "a90",
];

const accentSolidSteps: readonly AccentSolidStep[] = [
  "s20",
  "s30",
  "s40",
  "s50",
  "s60",
  "s70",
];

const accentAlphaSteps: readonly AccentAlphaStep[] = [
  "a20",
  "a30",
  "a40",
  "a50",
  "a60",
  "a70",
];

const poleAlphaSteps: readonly PoleAlphaStep[] = [
  "a00",
  "a05",
  "a10",
  "a15",
  "a20",
  "a25",
  "a30",
  "a35",
  "a40",
  "a45",
  "a50",
  "a55",
  "a60",
  "a65",
  "a70",
  "a75",
  "a80",
  "a85",
  "a90",
  "a95",
  "a100",
  "a105",
  "a110",
  "a115",
  "a120",
  "a125",
];

const stepNumber = (step: string): number => Number(step.slice(1));

/**
 * An accent swatch is labelled in its step's `fg` token. Neutral has none: its
 * scale is mode-relative, so a swatch below s60 is near the surface in both
 * modes and takes an ink label, and the rest take a surface label.
 */
const paletteLabelToken = (palette: string, step: string): Token => {
  if (palette !== "neutral") {
    return `colors.${palette}.s${step.slice(1)}.fg` as Token;
  }
  return stepNumber(step) < 60 ? "colors.black" : "colors.white";
};

/** A pole's alpha scale covers its backdrop from `a70` (50%) up. */
const poleLabelToken = (pole: "black" | "white", step: string): Token => {
  const covers = stepNumber(step) >= 70;
  return covers === (pole === "black") ? "colors.white" : "colors.black";
};

const swatchStyles = css({
  width: "[32px]",
  height: "[32px]",
  borderRadius: "md",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "[7px]",
  fontWeight: "medium",
});

const swatchGapStyles = css({
  width: "[32px]",
  height: "[32px]",
});

const labelStyles = css({
  textStyle: "sm",
  fontWeight: "semibold",
  textTransform: "capitalize",
  minWidth: "[80px]",
  textAlign: "right",
  pr: "3",
});

const headerStyles = css({
  fontSize: "[7px]",
  fontWeight: "medium",
  width: "[32px]",
  textAlign: "center",
  color: "fg.body",
});

const aliasStyles = css({
  textStyle: "xxs",
  fontWeight: "medium",
  color: "fg.muted",
  pl: "3",
  whiteSpace: "nowrap",
});

const ColorSwatch = ({
  colorName,
  step,
  labelToken,
}: {
  colorName: string;
  step: string;
  labelToken: Token;
}) => {
  const tokenPath = `colors.${colorName}.${step}` as Token;
  const isAlpha = step.startsWith("a");

  return (
    <div
      className={swatchStyles}
      style={{
        backgroundColor: token(tokenPath),
        color: token(labelToken),
        boxShadow: isAlpha
          ? "inset 0 0 0 1px rgba(0,0,0,0.1)"
          : "inset 0 0 0 1px rgba(0,0,0,0.05)",
      }}
    >
      {step}
    </div>
  );
};

/** Lays a palette's steps out under `columns`, leaving a gap where it has none. */
const ColorRow = ({
  name,
  steps,
  columns,
}: {
  name: string;
  steps: readonly string[];
  columns: readonly string[];
}) => {
  const alias = STATUS_ALIASES[name];
  return (
    <HStack gap="1" css={{ alignItems: "center" }}>
      <span className={labelStyles}>{name}</span>
      {columns.map((step) =>
        steps.includes(step) ? (
          <ColorSwatch
            key={step}
            colorName={name}
            step={step}
            labelToken={paletteLabelToken(name, step)}
          />
        ) : (
          <span key={step} className={swatchGapStyles} />
        ),
      )}
      {alias ? (
        <span className={aliasStyles}>= {alias}</span>
      ) : (
        <span className={aliasStyles} />
      )}
    </HStack>
  );
};

const StepHeaders = ({ steps }: { steps: readonly string[] }) => (
  <HStack gap="1" css={{ alignItems: "center" }}>
    <span className={labelStyles} />
    {steps.map((step) => (
      <span key={step} className={headerStyles}>
        {step}
      </span>
    ))}
    <span className={aliasStyles}>status alias</span>
  </HStack>
);

const PaletteRows = ({
  neutralSteps,
  accentSteps,
}: {
  neutralSteps: readonly string[];
  accentSteps: readonly string[];
}) => (
  <VStack gap="1" css={{ alignItems: "flex-start" }}>
    <StepHeaders steps={neutralSteps} />
    {COLOR_PALETTES.map((name) => (
      <ColorRow
        key={name}
        name={name}
        steps={name === "neutral" ? neutralSteps : accentSteps}
        columns={neutralSteps}
      />
    ))}
  </VStack>
);

export const ColorPalettesDemo = () => (
  <VStack gap="8" css={{ alignItems: "flex-start", p: "6" }}>
    <VStack gap="2" css={{ alignItems: "flex-start" }}>
      <h1 className={css({ textStyle: "2xl", fontWeight: "semibold" })}>
        Color Palettes
      </h1>
      <p
        className={css({
          textStyle: "sm",
          color: "fg.body",
          maxWidth: "[700px]",
        })}
      >
        Every palette has a solid scale (s*) and an alpha scale (a*). Neutral
        runs from 05 to 90 and the seven accent palettes from 20 to 70. The
        scales are mode-relative: a low step sits near the page surface and a
        high step near the ink, so s20 is a light tint in light mode and a dark
        one in dark mode. An alpha step renders as the solid step of the same
        number when laid over the page surface, white in light mode and black in
        dark mode. Each solid step of an accent palette also has an fg token for
        text on it, which the swatch labels below use. Palettes marked with a
        status alias on the right can also be referenced as{" "}
        <code className={css({ fontFamily: "mono", textStyle: "xs" })}>
          status.*.s30
        </code>{" "}
        etc.
      </p>
    </VStack>

    <VStack gap="4" css={{ alignItems: "flex-start" }}>
      <h2 className={css({ textStyle: "lg", fontWeight: "semibold" })}>
        Solid Scales
      </h2>
      <PaletteRows
        neutralSteps={neutralSolidSteps}
        accentSteps={accentSolidSteps}
      />
    </VStack>

    <VStack gap="4" css={{ alignItems: "flex-start" }}>
      <h2 className={css({ textStyle: "lg", fontWeight: "semibold" })}>
        Alpha Scales
      </h2>
      <TransparencyBackground>
        <PaletteRows
          neutralSteps={neutralAlphaSteps}
          accentSteps={accentAlphaSteps}
        />
      </TransparencyBackground>
    </VStack>

    <VStack gap="4" css={{ alignItems: "flex-start" }}>
      <h2 className={css({ textStyle: "lg", fontWeight: "semibold" })}>
        Black &amp; White (invert in dark mode)
      </h2>
      <VStack gap="4" css={{ alignItems: "flex-start" }}>
        <VStack gap="2" css={{ alignItems: "flex-start" }}>
          <h3 className={css({ textStyle: "base", fontWeight: "medium" })}>
            Black
          </h3>
          <Box css={{ p: "4", borderRadius: "md", bg: "white" }}>
            <HStack gap="1">
              {poleAlphaSteps.map((step) => (
                <ColorSwatch
                  key={step}
                  colorName="black"
                  step={step}
                  labelToken={poleLabelToken("black", step)}
                />
              ))}
            </HStack>
          </Box>
        </VStack>
        <VStack gap="2" css={{ alignItems: "flex-start" }}>
          <h3 className={css({ textStyle: "base", fontWeight: "medium" })}>
            White
          </h3>
          <Box css={{ p: "4", borderRadius: "md", bg: "black" }}>
            <HStack gap="1">
              {poleAlphaSteps.map((step) => (
                <ColorSwatch
                  key={step}
                  colorName="white"
                  step={step}
                  labelToken={poleLabelToken("white", step)}
                />
              ))}
            </HStack>
          </Box>
        </VStack>
      </VStack>
    </VStack>
  </VStack>
);
