/**
 * Reads how large an image is from the start of its file, without decoding
 * it: a few kilobytes of file can decode to a gigabyte of pixels.
 */
export type ImageSize = { width: number; height: number };

/** The eight bytes of a PNG, then the length and the name of its first chunk. */
const pngStart = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44,
  0x52,
];

const startsWith = (view: DataView, start: readonly number[]): boolean =>
  view.byteLength >= start.length &&
  start.every((byte, index) => view.getUint8(index) === byte);

const readPngSize = (view: DataView): ImageSize | null =>
  view.byteLength >= pngStart.length + 8
    ? {
        width: view.getUint32(pngStart.length),
        height: view.getUint32(pngStart.length + 4),
      }
    : null;

/** Whether the segment of `marker` is the one that states a JPEG's size. */
const statesSize = (marker: number): boolean =>
  marker >= 0xc0 &&
  marker <= 0xcf &&
  // Tables, and a marker no decoder reads.
  marker !== 0xc4 &&
  marker !== 0xc8 &&
  marker !== 0xcc;

/** Whether `marker` is one that stands alone, with no segment after it. */
const standsAlone = (marker: number): boolean =>
  marker <= 0x01 || (marker >= 0xd0 && marker <= 0xd9);

const readJpegSize = (view: DataView): ImageSize | null => {
  let offset = 2;
  while (offset + 4 <= view.byteLength) {
    if (view.getUint8(offset) !== 0xff) {
      return null;
    }
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      // Any number of these bytes may stand before a marker.
      offset += 1;
      continue;
    }
    if (standsAlone(marker)) {
      return null;
    }
    if (statesSize(marker)) {
      return offset + 9 <= view.byteLength
        ? {
            width: view.getUint16(offset + 7),
            height: view.getUint16(offset + 5),
          }
        : null;
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
};

/** The size of a PNG or a JPEG, or `null` for anything else. */
export const readImageSize = (bytes: Uint8Array): ImageSize | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (startsWith(view, pngStart)) {
    return readPngSize(view);
  }
  if (startsWith(view, [0xff, 0xd8])) {
    return readJpegSize(view);
  }
  return null;
};
