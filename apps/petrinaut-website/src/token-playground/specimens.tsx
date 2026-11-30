/**
 * A sheet of the design system's own components in every color, for judging
 * a palette where the app's screens show little color. It sits in its own
 * token root, so it follows the playground's overrides.
 */

import { Banner, Button, Chip, type ChipColor } from "@hashintel/ds-components";

import { hueNames } from "./recipe";

const chipColors: ChipColor[] = [
  "grey",
  "red",
  "orange",
  "yellow",
  "green",
  "blue",
  "purple",
  "pink",
];

const chipVariants = ["defined", "soft", "outline", "ghost"] as const;

const buttonTones = ["neutral", "brand", "error"] as const;
const buttonVariants = ["solid", "subtle", "ghost", "link"] as const;

const bannerTones = [
  "neutral",
  "brand",
  "error",
  "warning",
  "success",
] as const;
const bannerVariants = ["solid", "soft", "outline"] as const;

export const Specimens = () => (
  <div className="petrinaut-root tp-specimens">
    <h2 className="tp-specimens-title">Chips</h2>
    {chipVariants.map((variant) => (
      <div key={variant} className="tp-specimens-row">
        {chipColors.map((color) => (
          <Chip key={color} color={color} variant={variant}>
            {color}
          </Chip>
        ))}
      </div>
    ))}

    <h2 className="tp-specimens-title">Chips, Figma pairing</h2>
    <div className="tp-specimens-row">
      {hueNames.map((hueName) => (
        <span
          key={hueName}
          className="tp-figma-chip"
          style={{
            backgroundColor: `var(--colors-${hueName}-s30)`,
            color: `var(--colors-${hueName}-s105)`,
          }}
        >
          {hueName}
        </span>
      ))}
    </div>

    <h2 className="tp-specimens-title">Buttons</h2>
    {buttonVariants.map((variant) => (
      <div key={variant} className="tp-specimens-row">
        {buttonTones.map((tone) => (
          <Button key={tone} tone={tone} variant={variant} size="sm">
            {tone}
          </Button>
        ))}
      </div>
    ))}

    <h2 className="tp-specimens-title">Banners</h2>
    {bannerVariants.map((variant) => (
      <div key={variant} className="tp-specimens-stack">
        {bannerTones.map((tone) => (
          <Banner key={tone} tone={tone} variant={variant} icon>
            <Banner.Title>
              {tone}, {variant}
            </Banner.Title>
          </Banner>
        ))}
      </div>
    ))}
  </div>
);
