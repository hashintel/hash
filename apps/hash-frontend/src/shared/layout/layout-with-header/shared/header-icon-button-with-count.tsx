import { Tooltip, Box, svgIconClasses, useMediaQuery } from "@mui/material";
import { motion } from "framer-motion";

import { AnimatedDigits } from "../../../animated-digits";
import { Link } from "../../../ui/link";
import { HeaderIconButton } from "./header-icon-button";

import type { FunctionComponent, ReactNode } from "react";

const expand = "260ms cubic-bezier(0.22, 1, 0.36, 1)";
const collapse = "220ms cubic-bezier(0.4, 0, 0.2, 1) 60ms";

export const HeaderIconButtonWithCount: FunctionComponent<{
  href: string;
  "aria-label": string;
  tooltip: string;
  count?: number;
  icon: ReactNode;
}> = ({ count = 0, icon, href, "aria-label": label, tooltip }) => {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  const visible = count > 0;
  const digits = visible ? String(count) : "";
  const resize = visible ? expand : collapse;

  return (
    <Tooltip title={tooltip} placement="bottom" describeChild>
      <HeaderIconButton
        href={href}
        aria-label={label}
        LinkComponent={Link}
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
          <AnimatedDigits digits={digits} reducedMotion={reducedMotion} />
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
    </Tooltip>
  );
};
