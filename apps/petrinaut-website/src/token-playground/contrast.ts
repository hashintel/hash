/**
 * Contrast between two opaque sRGB colors, by the WCAG 2 ratio and by APCA
 * (the perceptual method proposed for WCAG 3, version 0.0.98G-4g constants).
 */

type Rgb = [red: number, green: number, blue: number];

const parseHex = (hex: string): Rgb => [
  Number.parseInt(hex.slice(1, 3), 16),
  Number.parseInt(hex.slice(3, 5), 16),
  Number.parseInt(hex.slice(5, 7), 16),
];

const wcagLuminance = ([red, green, blue]: Rgb): number => {
  const linear = (channel: number): number => {
    const unit = channel / 255;
    return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
};

/** The WCAG 2 contrast ratio, from 1 to 21. The order of colors is ignored. */
export const wcagRatio = (first: string, second: string): number => {
  const firstLuminance = wcagLuminance(parseHex(first));
  const secondLuminance = wcagLuminance(parseHex(second));
  return (
    (Math.max(firstLuminance, secondLuminance) + 0.05) /
    (Math.min(firstLuminance, secondLuminance) + 0.05)
  );
};

const apcaLuminance = ([red, green, blue]: Rgb): number => {
  const luminance =
    0.2126729 * (red / 255) ** 2.4 +
    0.7151522 * (green / 255) ** 2.4 +
    0.072175 * (blue / 255) ** 2.4;
  return luminance < 0.022
    ? luminance + (0.022 - luminance) ** 1.414
    : luminance;
};

/**
 * The APCA lightness contrast (Lc) of text on a background, as a magnitude
 * from 0 to about 108. Unlike the WCAG ratio it depends on which color is the
 * text.
 */
export const apcaContrast = (text: string, background: string): number => {
  const textLuminance = apcaLuminance(parseHex(text));
  const backgroundLuminance = apcaLuminance(parseHex(background));
  if (Math.abs(backgroundLuminance - textLuminance) < 0.0005) {
    return 0;
  }
  const raw =
    backgroundLuminance > textLuminance
      ? (backgroundLuminance ** 0.56 - textLuminance ** 0.57) * 1.14
      : (backgroundLuminance ** 0.65 - textLuminance ** 0.62) * 1.14;
  return Math.abs(raw) < 0.1 ? 0 : (Math.abs(raw) - 0.027) * 100;
};
