import { css } from "@hashintel/ds-helpers/css";
import { Box, VStack } from "@hashintel/ds-helpers/jsx";
import { token } from "@hashintel/ds-helpers/tokens";

import figmaGray from "./figma-gray-reference.json";

import type { SolidStep } from "./_types";
import type { Token } from "@hashintel/ds-helpers/tokens";

type FigmaStep = keyof typeof figmaGray.gray;

const FIGMA_STEPS: readonly FigmaStep[] = [
  "00",
  "10",
  "20",
  "30",
  "35",
  "40",
  "50",
  "60",
  "70",
  "80",
  "90",
  "95",
];

const neutralSteps: readonly SolidStep[] = [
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

/**
 * Best-guess mapping from each figma gray step to the neutral step nearest it
 * in light-mode lightness. Edit these values to move a figma chip under a
 * different neutral chip.
 */
const figmaToNeutralStep: Record<FigmaStep, SolidStep | undefined> = {
  "00": "s15",
  "10": "s20",
  "20": "s30",
  "30": "s40",
  "35": "s40",
  "40": "s50",
  "50": "s70",
  "60": "s80",
  "70": "s80",
  "80": "s90",
  "90": "s90",
  "95": "s90",
};

const COLS = neutralSteps.length;
const GRID_TEMPLATE = `100px repeat(${COLS}, 40px)`;
const GRID_GAP = 4;

const swatchStyles = css({
  width: "[40px]",
  height: "[40px]",
  borderRadius: "sm",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: "[8px]",
  fontWeight: "medium",
  flexShrink: "0",
});

const labelStyles = css({
  textStyle: "xs",
  fontWeight: "semibold",
  minWidth: "[100px]",
  textAlign: "right",
  pr: "3",
  fontFamily: "mono",
  flexShrink: "0",
});

const headerStyles = css({
  fontSize: "[8px]",
  fontWeight: "medium",
  width: "[40px]",
  textAlign: "center",
  color: "colorPalette.fg.body",
  fontFamily: "mono",
  flexShrink: "0",
});

const swatchLabel = css({
  color: "white",
  textShadow: "[0_1px_2px_rgba(0,0,0,0.5)]",
  mixBlendMode: "difference",
});

const FigmaSwatch = ({ step, isDark }: { step: string; isDark: boolean }) => {
  const entry = figmaGray.gray[step as keyof typeof figmaGray.gray];

  if (!entry) {
    return null;
  }

  const color = isDark ? entry._dark : entry._light;

  return (
    <div
      className={swatchStyles}
      style={{
        backgroundColor: color,
        boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.08)",
      }}
    >
      <span className={swatchLabel}>{step}</span>
    </div>
  );
};

const NeutralSwatch = ({ step }: { step: string }) => {
  const tokenPath = `colors.neutral.${step}` as Token;
  const bgColor = token(tokenPath);

  return (
    <div
      className={swatchStyles}
      style={{
        backgroundColor: bgColor,
        boxShadow: "inset 0 0 0 1px rgba(0,0,0,0.08)",
      }}
    >
      <span className={swatchLabel}>{step}</span>
    </div>
  );
};

export const ColorMappingsDemo = ({ isDark }: { isDark: boolean }) => {
  return (
    <VStack gap="6" css={{ alignItems: "flex-start", p: "6" }}>
      <VStack gap="1" css={{ alignItems: "flex-start" }}>
        <h1
          className={css({
            textStyle: "2xl",
            fontWeight: "semibold",
          })}
        >
          Figma Gray → Neutral Comparison
        </h1>
        <p
          className={css({
            textStyle: "sm",
            color: "colorPalette.fg.body",
            maxWidth: "[700px]",
          })}
        >
          The neutral scale is shown on top. Below it, legacy Figma gray chips
          are positioned under their mapped neutral step. Edit
          figmaToNeutralStep in the story source to adjust the alignment.
        </p>
      </VStack>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: GRID_TEMPLATE,
          gap: GRID_GAP,
          alignItems: "center",
        }}
      >
        {/* Row 1: Headers */}
        <span className={labelStyles} />
        {neutralSteps.map((step) => (
          <span key={step} className={headerStyles}>
            {step}
          </span>
        ))}

        {/* Row 2: Neutral */}
        <span className={labelStyles}>neutral</span>
        {neutralSteps.map((step) => (
          <NeutralSwatch key={step} step={step} />
        ))}

        {/* Row 3: Figma gray, stacked in mapped columns */}
        <span className={labelStyles} style={{ alignSelf: "start" }}>
          figma gray
        </span>
        {neutralSteps.map((neutralStep) => (
          <div
            key={neutralStep}
            style={{
              display: "flex",
              flexDirection: "column",
              gap: GRID_GAP,
              alignSelf: "start",
            }}
          >
            {FIGMA_STEPS.filter(
              (figmaStep) => figmaToNeutralStep[figmaStep] === neutralStep,
            ).map((figmaStep) => (
              <FigmaSwatch key={figmaStep} step={figmaStep} isDark={isDark} />
            ))}
          </div>
        ))}
      </div>

      {/* Mapping table */}
      <Box css={{ mt: "4" }}>
        <h2
          className={css({
            textStyle: "lg",
            fontWeight: "semibold",
            mb: "3",
          })}
        >
          Mapping Table
        </h2>
        <p
          className={css({
            textStyle: "sm",
            color: "colorPalette.fg.body",
            mb: "3",
            maxWidth: "[500px]",
          })}
        >
          Edit{" "}
          <code className={css({ fontFamily: "mono", textStyle: "xs" })}>
            figmaToNeutralStep
          </code>{" "}
          in{" "}
          <code className={css({ fontFamily: "mono", textStyle: "xs" })}>
            tokens.color-migration.story.tsx
          </code>{" "}
          to adjust these mappings.
        </p>
        <table
          className={css({
            fontFamily: "mono",
            textStyle: "sm",
            borderCollapse: "collapse",
          })}
        >
          <thead>
            <tr>
              <th
                className={css({
                  textAlign: "left",
                  pr: "6",
                  pb: "2",
                  fontWeight: "semibold",
                  borderBottomWidth: "[1px]",
                  borderColor: "colorPalette.bd.subtle",
                })}
              >
                figma gray
              </th>
              <th
                className={css({
                  textAlign: "left",
                  pb: "2",
                  fontWeight: "semibold",
                  borderBottomWidth: "[1px]",
                  borderColor: "colorPalette.bd.subtle",
                })}
              >
                → neutral
              </th>
            </tr>
          </thead>
          <tbody>
            {FIGMA_STEPS.map((step) => (
              <tr key={step}>
                <td
                  className={css({
                    pr: "6",
                    py: "1",
                    borderBottomWidth: "[1px]",
                    borderColor: "colorPalette.bd.subtle",
                  })}
                >
                  {step}
                </td>
                <td
                  className={css({
                    py: "1",
                    borderBottomWidth: "[1px]",
                    borderColor: "colorPalette.bd.subtle",
                  })}
                >
                  {figmaToNeutralStep[step]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Box>
    </VStack>
  );
};
