/**
 * Width and height of an uploaded image, read from its header bytes (JPEG, PNG, GIF, WebP, AVIF).
 * Dimensions are as shown: a JPEG whose EXIF orientation turns it sideways has them swapped, as browsers
 * and the image optimizer rotate it. Anything unreadable is null.
 */
export interface ImageDimensions { width: number; height: number }

export function imageDimensions(bytes: Uint8Array): ImageDimensions | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (offset: number, text: string) => offset + text.length <= bytes.length && [...text].every((char, index) => bytes[offset + index] === char.charCodeAt(0));
  const valid = (width: number, height: number) => width > 0 && height > 0 ? { width, height } : null;
  try {
    if (bytes[0] === 0x89 && ascii(1, "PNG")) return valid(view.getUint32(16), view.getUint32(20));
    if (ascii(0, "GIF8")) return valid(view.getUint16(6, true), view.getUint16(8, true));
    if (ascii(0, "RIFF") && ascii(8, "WEBP")) {
      if (ascii(12, "VP8X")) return valid(1 + (view.getUint32(24, true) & 0xffffff), 1 + (view.getUint32(27, true) & 0xffffff));
      if (ascii(12, "VP8L")) { const bits = view.getUint32(21, true); return valid(1 + (bits & 0x3fff), 1 + ((bits >> 14) & 0x3fff)); }
      if (ascii(12, "VP8 ")) return valid(view.getUint16(26, true) & 0x3fff, view.getUint16(28, true) & 0x3fff);
      return null;
    }
    if (bytes[0] === 0xff && bytes[1] === 0xd8) return jpeg(bytes, view);
    if (ascii(4, "ftyp")) {
      // AVIF: the first image spatial extent ('ispe') box: 4 bytes of version/flags, then width and height.
      for (let offset = 8; offset + 16 <= bytes.length; offset++) {
        if (ascii(offset, "ispe")) return valid(view.getUint32(offset + 8), view.getUint32(offset + 12));
      }
    }
  } catch {
    return null;
  }
  return null;
}

function jpeg(bytes: Uint8Array, view: DataView): ImageDimensions | null {
  let sideways = false;
  let offset = 2;
  while (offset + 9 < bytes.length) {
    if (bytes[offset] !== 0xff) return null;
    const marker = bytes[offset + 1];
    if (marker === 0xff) { offset++; continue; }
    const length = view.getUint16(offset + 2);
    if (marker === 0xe1) sideways = exifSideways(bytes, view, offset + 4, length - 2);
    // Start-of-frame markers (not DHT 0xC4, JPG 0xC8 or DAC 0xCC) carry height then width.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      const height = view.getUint16(offset + 5), width = view.getUint16(offset + 7);
      if (!width || !height) return null;
      return sideways ? { width: height, height: width } : { width, height };
    }
    offset += 2 + length;
  }
  return null;
}

/** EXIF orientations 5–8 rotate the picture a quarter turn. */
function exifSideways(bytes: Uint8Array, view: DataView, start: number, length: number): boolean {
  const end = Math.min(bytes.length, start + length);
  if (start + 14 > end || String.fromCharCode(...bytes.subarray(start, start + 4)) !== "Exif") return false;
  const tiff = start + 6;
  const little = bytes[tiff] === 0x49;
  const ifd = tiff + view.getUint32(tiff + 4, little);
  if (ifd + 2 > end) return false;
  const count = view.getUint16(ifd, little);
  for (let index = 0; index < count; index++) {
    const entry = ifd + 2 + index * 12;
    if (entry + 12 > end) return false;
    if (view.getUint16(entry, little) === 0x0112) return view.getUint16(entry + 8, little) >= 5;
  }
  return false;
}
