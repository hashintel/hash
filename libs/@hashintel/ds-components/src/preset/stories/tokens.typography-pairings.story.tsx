import { css, cx } from "@hashintel/ds-helpers/css";
import { VStack } from "@hashintel/ds-helpers/jsx";

import type { TextStyle } from "./_types";

type TitleWeight = "medium" | "semibold";

export type TitleWeightChoice = "default" | TitleWeight;

type Gap = "1" | "2" | "2.5";

type Pairing = {
  title: TextStyle;
  description: TextStyle;
  /** Replaces the default gap where it leaves the pair too tight */
  gap?: Gap;
};

const neighbouringPairings: readonly Pairing[] = [
  { title: "xs", description: "xxs", gap: "1" },
  { title: "sm", description: "xs" },
  { title: "base", description: "sm" },
  { title: "lg", description: "base" },
  { title: "xl", description: "lg" },
  { title: "2xl", description: "xl" },
  { title: "3xl", description: "2xl", gap: "2" },
  { title: "4xl", description: "3xl", gap: "2.5" },
];

const skipLevelPairings: readonly Pairing[] = [
  { title: "sm", description: "xxs" },
  { title: "base", description: "xs" },
  { title: "lg", description: "sm" },
  { title: "xl", description: "base" },
  { title: "2xl", description: "lg" },
  { title: "3xl", description: "xl" },
  { title: "4xl", description: "2xl", gap: "2" },
];

const titleWeightStyles: Record<TitleWeight, string> = {
  medium: css({ fontWeight: "medium" }),
  semibold: css({ fontWeight: "semibold" }),
};

const sectionTitleStyles = css({
  textStyle: "lg",
  fontWeight: "semibold",
  borderBottom: "1px solid {colors.bd.subtle}",
  pb: "2",
  mb: "2",
  width: "[100%]",
});

const rowStyles = css({
  display: "grid",
  gridTemplateColumns: "[140px minmax(0, 1fr)]",
  columnGap: "6",
  alignItems: "baseline",
});

const captionStyles = css({
  display: "flex",
  flexDirection: "column",
  textStyle: "xs",
  fontFamily: "mono",
  color: "fg.muted",
});

const titleStyles = css({
  margin: "0",
  color: "fg.heading",
});

const descriptionStyles = css({
  margin: "0",
  maxWidth: "[46ch]",
  color: "fg.muted",
});

// A quarter of the description's size, kept on the 2px grid
const defaultGapStyles = css({ marginTop: "[round(0.25em, 2px)]" });

const gapStyles: Record<Gap, string> = {
  "1": css({ marginTop: "1" }),
  "2": css({ marginTop: "2" }),
  "2.5": css({ marginTop: "2.5" }),
};

const PairingExample = ({
  pairing,
  weight,
}: {
  pairing: Pairing;
  weight: TitleWeight;
}) => {
  return (
    <div className={rowStyles}>
      <div className={captionStyles}>
        <span>
          {pairing.title} + {pairing.description}
        </span>
        <span>{weight}</span>
      </div>
      <div>
        <h3
          className={cx(
            css({ textStyle: pairing.title }),
            titleStyles,
            titleWeightStyles[weight],
          )}
        >
          Share this workspace
        </h3>
        <p
          className={cx(
            css({ textStyle: pairing.description }),
            descriptionStyles,
            pairing.gap ? gapStyles[pairing.gap] : defaultGapStyles,
          )}
        >
          Anyone with the link can view its entities and types. Editing still
          needs an invitation from an owner.
        </p>
      </div>
    </div>
  );
};

const PairingSection = ({
  heading,
  pairings,
  weight,
}: {
  heading: string;
  pairings: readonly Pairing[];
  weight: TitleWeight;
}) => (
  <VStack gap="6" css={{ alignItems: "stretch", width: "[100%]" }}>
    <h2 className={sectionTitleStyles}>{heading}</h2>
    {pairings.map((pairing) => (
      <PairingExample
        key={`${pairing.title}-${pairing.description}`}
        pairing={pairing}
        weight={weight}
      />
    ))}
  </VStack>
);

export const TypographyPairingsDemo = ({
  titleWeight,
}: {
  titleWeight: TitleWeightChoice;
}) => (
  <VStack gap="10" css={{ alignItems: "flex-start", p: "6" }}>
    <h1 className={css({ textStyle: "2xl", fontWeight: "semibold" })}>
      Typography Pairings
    </h1>
    <PairingSection
      heading="Neighbouring sizes"
      pairings={neighbouringPairings}
      weight={titleWeight === "default" ? "semibold" : titleWeight}
    />
    <PairingSection
      heading="Skip-level sizes"
      pairings={skipLevelPairings}
      weight={titleWeight === "default" ? "medium" : titleWeight}
    />
  </VStack>
);
