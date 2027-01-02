/**
 * The size of an image, read from the start of the file.
 *
 * A few bytes can unpack to a picture of any size, so this must find the same
 * size as the browser's decoder, or none. It knows the two formats every glTF
 * reader must support.
 */

export type ImageSize = { width: number; height: number };

const pngSize = (view: DataView): ImageSize | null =>
  view.byteLength >= 24 &&
  view.getUint32(0) === 0x89504e47 &&
  view.getUint32(4) === 0x0d0a1a0a &&
  view.getUint32(12) === 0x49484452
    ? { width: view.getUint32(16), height: view.getUint32(20) }
    : null;

/** Walks the segments, because a thumbnail inside one has a size of its own. */
const jpegSize = (view: DataView): ImageSize | null => {
  if (view.byteLength < 2 || view.getUint16(0) !== 0xffd8) {
    return null;
  }
  let offset = 2;
  while (offset + 9 <= view.byteLength && view.getUint8(offset) === 0xff) {
    const marker = view.getUint8(offset + 1);
    if (marker === 0xff) {
      offset += 1; // Padding before a marker.
      continue;
    }
    if (marker < 0xc0 || (marker >= 0xd0 && marker <= 0xda)) {
      return null; // The picture starts, or ends, before its size.
    }
    const isFrame =
      marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isFrame) {
      return {
        width: view.getUint16(offset + 7),
        height: view.getUint16(offset + 5),
      };
    }
    offset += 2 + view.getUint16(offset + 2);
  }
  return null;
};

export const readImageSize = (bytes: Uint8Array): ImageSize | null => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const size = pngSize(view) ?? jpegSize(view);
  return size && size.width > 0 && size.height > 0 ? size : null;
};
