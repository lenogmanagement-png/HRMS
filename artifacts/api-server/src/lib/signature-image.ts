/** Accept only small raster signatures. SVG/HTML and external URLs are excluded. */
export function validSignatureImage(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 350000) return false;
  const match = /^data:image\/(png|jpeg);base64,([A-Za-z0-9+/]+={0,2})$/.exec(
    value,
  );
  if (!match) return false;
  const bytes = Buffer.from(match[2], "base64");
  if (bytes.length > 256 * 1024 || bytes.toString("base64") !== match[2])
    return false;
  if (match[1] === "png") {
    if (
      bytes.length < 45 ||
      !bytes
        .subarray(0, 8)
        .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    )
      return false;
    let offset = 8,
      hasData = false;
    while (offset + 12 <= bytes.length) {
      const size = bytes.readUInt32BE(offset);
      if (size > bytes.length - offset - 12) return false;
      const type = bytes.toString("ascii", offset + 4, offset + 8);
      if (
        offset === 8 &&
        (type !== "IHDR" ||
          size !== 13 ||
          !bytes.readUInt32BE(16) ||
          !bytes.readUInt32BE(20))
      )
        return false;
      // jsPDF checks PNG CRCs too; reject damaged uploads before they break export.
      let crc = 0xffffffff;
      for (const byte of bytes.subarray(offset + 4, offset + 8 + size)) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++)
          crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
      }
      if ((crc ^ 0xffffffff) >>> 0 !== bytes.readUInt32BE(offset + 8 + size))
        return false;
      if (type === "IDAT") hasData = true;
      offset += size + 12;
      if (type === "IEND")
        return hasData && size === 0 && offset === bytes.length;
    }
    return false;
  }
  return (
    bytes.length >= 4 &&
    bytes[0] === 255 &&
    bytes[1] === 216 &&
    bytes[2] === 255 &&
    bytes.at(-2) === 255 &&
    bytes.at(-1) === 217
  );
}
