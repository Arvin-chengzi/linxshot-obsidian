import { Unzlib } from 'fflate';

/** Rows of a PNG's pixels, as RGBA (not premultiplied, as ImageData takes them). */
export interface PngStrip { top: number; width: number; height: number; pixels: Uint8ClampedArray<ArrayBuffer> }

/** Compressed bytes given to the decoder at a time, so only a few strips wait at once even
 * when the whole picture is one IDAT chunk. */
const SLICE = 64 * 1024;

/** Reads a PNG a strip of `rows` rows at a time and passes each strip to `each`, so a picture
 * too large to decode at once (a long capture on a phone) can be cut into pieces. Only 8-bit
 * RGB and RGBA without interlacing, which is what browsers write; false for anything else.
 * `each` returning false stops reading there (true is returned). */
export async function pngStrips(bytes: Uint8Array, rows: number, each: (strip: PngStrip) => Promise<boolean | void> | boolean | void): Promise<boolean> {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((byte, index) => bytes[index] !== byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  let width = 0, height = 0, channels = 0;
  let stride = 0;
  let line = new Uint8Array(0), previous = new Uint8Array(0);
  let filled = 0, y = 0;
  let strip: PngStrip | undefined;
  let stripRow = 0;
  const ready: PngStrip[] = [];
  let failed = false;

  const finishRow = () => {
    unfilter(line[0], line.subarray(1), previous.subarray(1), channels);
    strip ??= newStrip(y, width, Math.min(rows, height - y));
    const pixels = strip.pixels;
    let at = stripRow * width * 4;
    const data = line.subarray(1);
    if (channels === 4) pixels.set(data, at);
    else for (let index = 0; index < data.length; index += 3, at += 4) {
      pixels[at] = data[index]; pixels[at + 1] = data[index + 1]; pixels[at + 2] = data[index + 2]; pixels[at + 3] = 255;
    }
    [line, previous] = [previous, line];
    filled = 0;
    y++;
    if (++stripRow === strip.height) { ready.push(strip); strip = undefined; stripRow = 0; }
  };

  const inflate = new Unzlib(chunk => {
    for (let index = 0; index < chunk.length && !failed;) {
      if (y >= height) { failed = true; break; }
      const take = Math.min(line.length - filled, chunk.length - index);
      line.set(chunk.subarray(index, index + take), filled);
      filled += take;
      index += take;
      if (filled === line.length) {
        if (line[0] > 4) { failed = true; break; }
        finishRow();
      }
    }
  });

  let stopped = false;
  const flush = async () => {
    while (ready.length && !stopped) if ((await each(ready.shift()!)) === false) stopped = true;
  };

  for (let offset = 8; offset + 8 <= bytes.length;) {
    const length = view.getUint32(offset);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    const data = bytes.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;
    if (type === 'IHDR') {
      width = view.getUint32(data.byteOffset - bytes.byteOffset);
      height = view.getUint32(data.byteOffset - bytes.byteOffset + 4);
      const [depth, color, , , interlace] = data.subarray(8, 13);
      if (depth !== 8 || (color !== 6 && color !== 2) || interlace !== 0 || !width || !height) return false;
      channels = color === 6 ? 4 : 3;
      stride = width * channels;
      line = new Uint8Array(stride + 1);
      previous = new Uint8Array(stride + 1);
    } else if (type === 'IDAT') {
      if (!stride) return false;
      for (let start = 0; start < data.length; start += SLICE) {
        try { inflate.push(data.subarray(start, start + SLICE)); } catch { return false; }
        if (failed) return false;
        await flush();
        if (stopped) return true;
      }
    } else if (type === 'IEND') break;
  }
  if (!stride) return false;
  try { inflate.push(new Uint8Array(0), true); } catch { return false; }
  if (failed) return false;
  await flush();
  return stopped || y === height;
}

/** Pictures with more pixels than this are too large for a phone to decode whole: more than
 * that is drawn in pieces, and boxes of them are cut out by reading only their rows. */
export const LARGE_IMAGE = 16_000_000;

export function isLargePng(image: { type: string; width: number; height: number }): boolean {
  return image.type === 'image/png' && image.width * image.height > LARGE_IMAGE;
}

/** A box of a PNG (image pixels) as a PNG of its own, reading only the rows down to the box's
 * bottom, a few at a time, so the whole picture is never decoded at once. Null when the
 * picture is not a PNG this reads. `makeCanvas` is the host's own way of making a canvas. */
export async function cropPng(makeCanvas: () => HTMLCanvasElement, image: Blob, box: { x: number; y: number; width: number; height: number }): Promise<Blob | null> {
  const canvas = makeCanvas();
  canvas.width = box.width;
  canvas.height = box.height;
  try {
    const context = canvas.getContext('2d');
    if (!context) return null;
    const bottom = box.y + box.height;
    const done = await pngStrips(new Uint8Array(await image.arrayBuffer()), 256, strip => {
      const from = Math.max(box.y, strip.top), to = Math.min(bottom, strip.top + strip.height);
      if (from < to) {
        context.putImageData(new ImageData(strip.pixels, strip.width, strip.height), -box.x, strip.top - box.y, box.x, from - strip.top, box.width, to - from);
      }
      return strip.top + strip.height < bottom;
    });
    if (!done) return null;
    return await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'));
  } finally {
    canvas.width = canvas.height = 0;
  }
}

function newStrip(top: number, width: number, height: number): PngStrip {
  return { top, width, height, pixels: new Uint8ClampedArray(width * height * 4) };
}

/** Undoes a row's PNG filter in place; `above` is the row above, already unfiltered. */
function unfilter(type: number, row: Uint8Array, above: Uint8Array, step: number) {
  const length = row.length;
  switch (type) {
    case 1: for (let index = step; index < length; index++) row[index] += row[index - step]; break;
    case 2: for (let index = 0; index < length; index++) row[index] += above[index]; break;
    case 3:
      for (let index = 0; index < length; index++) row[index] += ((index >= step ? row[index - step] : 0) + above[index]) >> 1;
      break;
    case 4:
      for (let index = 0; index < length; index++) {
        const left = index >= step ? row[index - step] : 0;
        const up = above[index];
        const corner = index >= step ? above[index - step] : 0;
        const guess = left + up - corner;
        const toLeft = Math.abs(guess - left), toUp = Math.abs(guess - up), toCorner = Math.abs(guess - corner);
        row[index] += toLeft <= toUp && toLeft <= toCorner ? left : toUp <= toCorner ? up : corner;
      }
      break;
  }
}
