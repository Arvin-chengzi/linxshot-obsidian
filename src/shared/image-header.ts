/** Image checks that read only the first bytes of a file, so nothing is decoded before the
 * type and size are known. No DOM or extension APIs: the .lxshot reader shares this file. */

export type HeaderImageType = 'image/png' | 'image/jpeg' | 'image/webp';
export interface HeaderImageSize { width: number; height: number }

const ascii = (bytes: Uint8Array, start: number, end: number) => String.fromCharCode(...bytes.slice(start, end));

export function imageSignatureMatches(bytes: Uint8Array, type: string): boolean {
  return type === 'image/png'
    ? bytes.length >= 24 && [137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)
    : type === 'image/jpeg'
      ? bytes.length >= 4 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255
      : type === 'image/webp' && bytes.length >= 16 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP';
}

/** Pixel size written in the file header, or null when the header is missing, unreadable or
 * of another type. JPEG needs every segment before the frame header, so pass enough bytes. */
export function imageHeaderSize(bytes: Uint8Array, type: string): HeaderImageSize | null {
  if (!imageSignatureMatches(bytes, type)) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let width = 0, height = 0;
  try {
    if (type === 'image/png') {
      if (ascii(bytes, 12, 16) !== 'IHDR') return null;
      width = view.getUint32(16);
      height = view.getUint32(20);
    } else if (type === 'image/jpeg') {
      let offset = 2;
      while (offset < bytes.length - 8) {
        if (bytes[offset++] !== 255) return null;
        while (bytes[offset] === 255) offset++;
        const marker = bytes[offset++];
        if (marker === 217 || marker === 218) break;
        const length = view.getUint16(offset);
        if (length < 2 || offset + length > bytes.length) return null;
        if ([192, 193, 194, 195, 197, 198, 199, 201, 202, 203, 205, 206, 207].includes(marker)) {
          height = view.getUint16(offset + 3);
          width = view.getUint16(offset + 5);
          break;
        }
        offset += length;
      }
    } else {
      const kind = ascii(bytes, 12, 16);
      if (kind === 'VP8X') {
        // Animated WebP is not a screenshot.
        if (bytes[20] & 2) return null;
        width = 1 + bytes[24] + (bytes[25] << 8) + (bytes[26] << 16);
        height = 1 + bytes[27] + (bytes[28] << 8) + (bytes[29] << 16);
      } else if (kind === 'VP8L' && bytes[20] === 47) {
        width = 1 + bytes[21] + ((bytes[22] & 63) << 8);
        height = 1 + (bytes[22] >> 6) + (bytes[23] << 2) + ((bytes[24] & 15) << 10);
      } else if (kind === 'VP8 ' && bytes[23] === 157 && bytes[24] === 1 && bytes[25] === 42) {
        width = view.getUint16(26, true) & 16383;
        height = view.getUint16(28, true) & 16383;
      }
    }
  } catch {
    return null;
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
