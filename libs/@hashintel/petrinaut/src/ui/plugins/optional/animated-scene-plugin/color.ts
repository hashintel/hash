/* eslint-disable no-param-reassign -- Reading CSS colours through the canvas fill style. */
import { Color } from "three";

const colors = new Map<string, Color>();
const alphas = new WeakMap<Color, number>();
const maxCachedColors = 4096;
const unreadableColor = new Color(0x9ca3af);
let colorReader: CanvasRenderingContext2D | null = null;

/** CSS alpha kept alongside the shared RGB colour; ordinary Three colours are opaque. */
export const colorAlpha = (color: Color): number => alphas.get(color) ?? 1;

/**
 * `css` as a canvas reads it, or `null` when it is no colour. A canvas
 * keeps the colour it had when it is given one it cannot read, so a colour
 * is read over two different ones.
 */
const readFillStyle = (
  context: CanvasRenderingContext2D,
  css: string,
): string | null => {
  const over = (previous: string): string => {
    context.fillStyle = previous;
    context.fillStyle = css;
    return context.fillStyle;
  };
  const read = over("#000000");
  return read === over("#ffffff") ? read : null;
};

/**
 * Reads a CSS colour as the browser does, through a canvas, so every form
 * CSS accepts means here what it means in an SVG picture. The colour is
 * shared by everything that reads the same string: copy it to change it.
 */
export const colorOf = (css: string): Color => {
  const cached = colors.get(css);
  if (cached) {
    return cached;
  }
  colorReader ??= document.createElement("canvas").getContext("2d");
  let color = unreadableColor;
  let alpha = 1;
  const read = colorReader ? readFillStyle(colorReader, css) : null;
  if (read !== null) {
    const channels = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/u.exec(
      read,
    );
    if (channels) {
      color = new Color().setRGB(
        Number(channels[1]) / 255,
        Number(channels[2]) / 255,
        Number(channels[3]) / 255,
        "srgb",
      );
      alpha = Number(channels[4] ?? 1);
    } else if (/^#[0-9a-f]{6}(?:[0-9a-f]{2})?$/iu.test(read)) {
      color = new Color(read.slice(0, 7));
      alpha = read.length === 9 ? parseInt(read.slice(7), 16) / 255 : 1;
    } else if (colorReader) {
      // Canvas can return a CSS function such as color(display-p3 …) verbatim.
      // Let it convert that colour to sRGB once, before caching it.
      colorReader.clearRect(0, 0, 1, 1);
      colorReader.fillRect(0, 0, 1, 1);
      const [red = 0, green = 0, blue = 0, opacity = 0] =
        colorReader.getImageData(0, 0, 1, 1).data;
      color = new Color().setRGB(red / 255, green / 255, blue / 255, "srgb");
      alpha = opacity / 255;
    }
  }
  if (colors.size >= maxCachedColors) {
    colors.clear();
  }
  alphas.set(color, alpha);
  colors.set(css, color);
  return color;
};
