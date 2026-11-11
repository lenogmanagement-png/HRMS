/** Small synthetic raster fixtures; never real user signatures. */
import { deflateSync } from "node:zlib";
const crc = (bytes) => {
  let n = 0xffffffff;
  for (const byte of bytes) {
    n ^= byte;
    for (let k = 0; k < 8; k++) n = (n >>> 1) ^ (n & 1 ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
};
export function syntheticUserSignature(seed = 1) {
  const width = 48,
    height = 16,
    header = Buffer.alloc(13);
  header.writeUInt32BE(width);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  const chunk = (type, data) => {
    const t = Buffer.from(type),
      size = Buffer.alloc(4),
      end = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    end.writeUInt32BE(crc(Buffer.concat([t, data])));
    return Buffer.concat([size, t, data, end]);
  };
  const pixels = Buffer.alloc((1 + width * 4) * height);
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const offset = y * (1 + width * 4) + 1 + x * 4;
      pixels[offset] = (seed * 31) % 128;
      pixels[offset + 1] = (seed * 17) % 128;
      pixels[offset + 2] = 20;
      pixels[offset + 3] =
        y === ((x + seed) % 10) + 2 || (y === 12 && x > 4 && x < 43) ? 255 : 0;
    }
  const png = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return "data:image/png;base64," + png.toString("base64");
}
