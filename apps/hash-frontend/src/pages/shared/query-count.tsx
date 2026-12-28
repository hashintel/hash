import { Box, keyframes, useMediaQuery, useTheme } from "@mui/material";
import { useState } from "react";

import { LoadingSpinner } from "@hashintel/design-system";
import { formatNumber } from "@local/hash-isomorphic-utils/format-number";

import { AnimatedDigits } from "../../shared/animated-digits";

import type { FunctionComponent } from "react";

type QueryCountProps = {
  compact?: boolean;
  count: number | null | undefined;
  loading: boolean;
  noun: { singular: string; plural: string };
};

const pulse = keyframes({
  "0%, 65%, 100%": { opacity: 0.35, transform: "translateY(0)" },
  "32%": { opacity: 1, transform: "translateY(-1px)" },
});

const CountChip = ({
  label,
  digits,
  loading,
}: {
  label: string;
  digits: string;
  loading: boolean;
}) => {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  // Queries can clear their previous result before the next count arrives.
  const [places, setPlaces] = useState(digits.length);
  if (!loading && places !== digits.length) {
    setPlaces(digits.length);
  }

  return (
    <Box
      role="status"
      aria-label={label}
      title={label}
      sx={{
        display: "flex",
        position: "relative",
        alignSelf: "center",
        alignItems: "center",
        justifyContent: "center",
        color: "gray.80",
        fontSize: 12,
        fontWeight: 500,
        px: 1,
        minWidth: "calc(2ch + 16px)",
        borderRadius: "10px",
        bgcolor: "gray.20",
        fontVariantNumeric: "tabular-nums",
        lineHeight: "20px",
      }}
    >
      <Box
        component="span"
        aria-hidden
        style={{ width: `${places}ch` }}
        sx={{
          position: "relative",
          height: 20,
          textAlign: "center",
          transition: reducedMotion ? "none" : "width 220ms ease-out",
        }}
      >
        {loading ? (
          <Box
            component="span"
            sx={{
              position: "absolute",
              inset: 0,
              display: "flex",
              justifyContent: "center",
              alignItems: "center",
              gap: "2px",
            }}
          >
            {[0, 1, 2].map((dot) => (
              <Box
                component="span"
                key={dot}
                sx={{
                  width: 3,
                  height: 3,
                  flexShrink: 0,
                  borderRadius: "50%",
                  bgcolor: "currentColor",
                  animation: reducedMotion
                    ? "none"
                    : `${pulse} 850ms ${dot * 110}ms ease-in-out infinite both`,
                }}
              />
            ))}
          </Box>
        ) : (
          <AnimatedDigits
            digits={digits}
            reducedMotion={reducedMotion}
            animateOnMount
          />
        )}
      </Box>
    </Box>
  );
};

export const QueryCount: FunctionComponent<QueryCountProps> = ({
  compact = false,
  count,
  loading,
  noun,
}) => {
  const theme = useTheme();

  if (!loading && count == null) {
    return null;
  }

  const number = count == null ? "" : formatNumber(count);
  const label = loading
    ? "Loading"
    : `${number} ${count === 1 ? noun.singular : noun.plural}`;

  if (compact) {
    return <CountChip label={label} digits={number} loading={loading} />;
  }

  return (
    <Box
      role="status"
      aria-label={label}
      sx={{
        display: "flex",
        alignItems: "center",
        alignSelf: "center",
        gap: 0.75,
        color: "gray.70",
        fontSize: 13,
        fontWeight: 500,
      }}
    >
      {loading && <LoadingSpinner size={14} color={theme.palette.blue[70]} />}
      {label}
    </Box>
  );
};
