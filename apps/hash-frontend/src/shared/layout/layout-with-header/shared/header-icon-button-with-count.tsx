import { Box, svgIconClasses, useMediaQuery } from "@mui/material";
import { AnimatePresence, motion } from "framer-motion";

import { HeaderIconButton } from "./header-icon-button";

import type { FunctionComponent, ReactNode } from "react";

const expand = "260ms cubic-bezier(0.22, 1, 0.36, 1)";
const collapse = "220ms cubic-bezier(0.4, 0, 0.2, 1) 60ms";

const enterDigit = { y: 7, scale: 0.7, opacity: 0, filter: "blur(1px)" };
const exitDigit = {
  y: -7,
  scale: 0.7,
  opacity: 0,
  filter: "blur(1px)",
  transition: { duration: 0.155 },
};

export const HeaderIconButtonWithCount: FunctionComponent<{
  count?: number;
  icon: ReactNode;
}> = ({ count = 0, icon }) => {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const visible = count > 0;
  const digits = visible ? String(count) : "";
  const resize = visible ? expand : collapse;

  return (
    <HeaderIconButton
      sx={({ palette, transitions }) => ({
        "&&": {
          width: "auto",
          height: 32,
          px: visible ? "12px" : "7px",
          borderRadius: "16px",
          transition: [
            transitions.create(["background", "border-color", "box-shadow"]),
            ...(!reducedMotion
              ? [`padding-left ${resize}`, `padding-right ${resize}`]
              : []),
          ].join(", "),
          [`> .${svgIconClasses.root}`]: {
            color: visible ? palette.blue[70] : palette.blue[100],
          },
          "&:hover": {
            [`> .${svgIconClasses.root}`]: { color: palette.blue[60] },
            ".count": { color: palette.blue[90] },
            ".dot": { backgroundColor: palette.blue[60] },
          },
          "&:active": {
            [`> .${svgIconClasses.root}, .count`]: {
              color: palette.common.white,
            },
          },
          "&:focus-visible:after": { borderRadius: "16px" },
        },
      })}
    >
      {icon}
      <Box
        component="span"
        className="count"
        aria-hidden
        sx={({ palette, typography }) => ({
          position: "relative",
          fontFamily: typography.fontFamily,
          height: 16,
          width: `${digits.length}ch`,
          ml: visible ? 0.75 : 0,
          fontSize: 14,
          fontWeight: 600,
          fontVariantNumeric: "tabular-nums",
          lineHeight: "16px",
          color: palette.blue[100],
          transition: reducedMotion
            ? "none"
            : `width ${resize}, margin-left ${resize}`,
        })}
      >
        {reducedMotion ? (
          digits
        ) : (
          <AnimatePresence initial={false}>
            {Array.from(digits, (digit, index) => {
              // Key by place so changing 12 to 11 leaves the tens digit still.
              const place = digits.length - index - 1;
              return (
                <motion.span
                  key={`${place}-${digit}`}
                  style={{
                    position: "absolute",
                    top: 0,
                    right: `${place}ch`,
                    width: "1ch",
                  }}
                  initial={enterDigit}
                  animate={{
                    y: [7, 0, -1, 0.25, 0],
                    scale: [0.7, 1, 1.04, 0.99, 1],
                    opacity: 1,
                    filter: "blur(0px)",
                  }}
                  exit={exitDigit}
                  transition={{
                    delay: 0.05 + index * 0.04,
                    duration: 0.6,
                    times: [0, 0.28, 0.4, 0.65, 1],
                    opacity: { duration: 0.15, delay: 0.05 + index * 0.04 },
                    filter: { duration: 0.18, delay: 0.05 + index * 0.04 },
                  }}
                >
                  {digit}
                </motion.span>
              );
            })}
          </AnimatePresence>
        )}
      </Box>
      <Box
        component={motion.span}
        className="dot"
        aria-hidden
        initial={false}
        animate={
          visible
            ? { x: 0, y: 0, scale: 1, opacity: 1, filter: "blur(0px)" }
            : { x: -4, y: 6, scale: 0, opacity: 0, filter: "blur(2px)" }
        }
        transition={
          reducedMotion
            ? { duration: 0 }
            : visible
              ? {
                  duration: 0.5,
                  ease: [0.34, 1.36, 0.64, 1],
                  x: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
                  y: { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
                  opacity: { duration: 0.4 },
                }
              : { duration: 0.18, ease: [0.4, 0, 0.2, 1] }
        }
        sx={({ palette }) => ({
          position: "absolute",
          backgroundColor: palette.blue[70],
          width: 8,
          height: 8,
          borderRadius: "50%",
          top: 0,
          right: 0,
          pointerEvents: "none",
        })}
      />
    </HeaderIconButton>
  );
};
