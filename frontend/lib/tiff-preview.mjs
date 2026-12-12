const MAX_TIFF_DIMENSION = 4096;
const MAX_TIFF_PIXELS = 4_194_304;
const TYPE_BYTES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8 };

function readTyped(view, offset, type, le) {
  if (type === 1) return view.getUint8(offset);
  if (type === 3) return view.getUint16(offset, le);
  if (type === 4) return view.getUint32(offset, le);
  return 0;
}

function readTagValues(view, entryOffset, le) {
  const type = view.getUint16(entryOffset + 2, le);
  const count = view.getUint32(entryOffset + 4, le);
  const unit = TYPE_BYTES[type];
  if (!unit || count === 0 || count > 65536) return null;
  const totalBytes = count * unit;
  const dataOffset = totalBytes <= 4 ? entryOffset + 8 : view.getUint32(entryOffset + 8, le);
  if (dataOffset + totalBytes > view.byteLength) return null;
  const values = [];
  for (let i = 0; i < count; i++) {
    values.push(readTyped(view, dataOffset + i * unit, type, le));
  }
  return values;
}

function unpackPackBits(src, expectedLength) {
  const out = new Uint8Array(expectedLength);
  let i = 0, o = 0;
  while (i < src.length && o < expectedLength) {
    const n = (src[i++] << 24) >> 24; // signed int8
    if (n >= 0) {
      const count = n + 1;
      if (i + count > src.length || o + count > expectedLength) return null;
      out.set(src.subarray(i, i + count), o);
      i += count;
      o += count;
    } else if (n !== -128) {
      const count = 1 - n;
      if (i >= src.length || o + count > expectedLength) return null;
      out.fill(src[i++], o, o + count);
      o += count;
    }
  }
  return o === expectedLength ? out : null;
}

/**
 * Decode a single-page baseline uncompressed or PackBits TIFF into RGBA bytes.
 * Returns null for unsupported compressions, multi-frame TIFFs, or invalid files.
 */
export function decodeTiffRgba(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  if (bytes.byteLength < 8) return null;
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  const be = bytes[0] === 0x4d && bytes[1] === 0x4d;
  if (!le && !be) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (view.getUint16(2, le) !== 42) return null;
  const ifdOffset = view.getUint32(4, le);
  if (ifdOffset < 8 || ifdOffset + 2 > bytes.byteLength) return null;
  const tagCount = view.getUint16(ifdOffset, le);
  const nextIfdOffset = ifdOffset + 2 + tagCount * 12;
  if (nextIfdOffset + 4 > bytes.byteLength) return null;
  if (view.getUint32(nextIfdOffset, le) !== 0) return null; // Multi-frame TIFFs are unsupported.

  const tags = new Map();
  for (let i = 0; i < tagCount; i++) {
    const entryOffset = ifdOffset + 2 + i * 12;
    const tag = view.getUint16(entryOffset, le);
    const values = readTagValues(view, entryOffset, le);
    if (values) tags.set(tag, values);
  }

  if (tags.has(322) || tags.has(323)) return null; // Tiled TIFFs unsupported in baseline preview.
  const width = tags.get(256)?.[0];
  const height = tags.get(257)?.[0];
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)
      || width < 1 || height < 1 || width > MAX_TIFF_DIMENSION || height > MAX_TIFF_DIMENSION
      || width * height > MAX_TIFF_PIXELS) {
    return null;
  }

  const compression = tags.get(259)?.[0] ?? 1;
  if (compression !== 1 && compression !== 32773) return null;
  const photometric = tags.get(262)?.[0];
  const samples = tags.get(277)?.[0] ?? 1;
  if (![1, 3, 4].includes(samples)) return null;
  if (samples === 1 && photometric !== 0 && photometric !== 1) return null;
  if ((samples === 3 || samples === 4) && photometric !== 2) return null;

  const bitsTag = tags.get(258) ?? [8];
  const bits = bitsTag[0];
  if ((bits !== 8 && bits !== 16) || (bitsTag.length > 1 && bitsTag.some((b) => b !== bits))) {
    return null;
  }
  const sampleFormat = tags.get(339) ?? [1];
  if (sampleFormat.some((fmt) => fmt !== 1)) return null;

  const planar = tags.get(284)?.[0] ?? 1;
  if (planar !== 1 && planar !== 2) return null;
  const stripOffsets = tags.get(273);
  if (!stripOffsets?.length) return null;
  const rowsPerStrip = Math.max(1, tags.get(278)?.[0] ?? height);
  const stripByteCounts = tags.get(279);

  const stripsPerPlane = Math.ceil(height / rowsPerStrip);
  const expectedStrips = planar === 2 ? stripsPerPlane * samples : stripsPerPlane;
  if (stripOffsets.length !== expectedStrips) return null;
  if (stripByteCounts && stripByteCounts.length !== expectedStrips) return null;

  const bytesPerSample = bits / 8;
  const planeCount = planar === 2 ? samples : 1;
  const channelsPerStrip = planar === 2 ? 1 : samples;
  const rawChannels = new Uint8Array(width * height * samples * bytesPerSample);
  let dest = 0;
  for (let planeIdx = 0; planeIdx < planeCount; planeIdx++) {
    for (let strip = 0; strip < stripsPerPlane; strip++) {
      const idx = planeIdx * stripsPerPlane + strip;
      const rows = Math.min(rowsPerStrip, height - strip * rowsPerStrip);
      const expectedBytes = rows * width * channelsPerStrip * bytesPerSample;
      const off = stripOffsets[idx];
      const count = stripByteCounts ? stripByteCounts[idx] : expectedBytes;
      if (off + count > bytes.byteLength) return null;
      const slice = bytes.subarray(off, off + count);
      const decoded = compression === 32773 ? unpackPackBits(slice, expectedBytes) : slice;
      if (!decoded || decoded.length < expectedBytes) return null;
      rawChannels.set(decoded.subarray(0, expectedBytes), dest);
      dest += expectedBytes;
    }
  }

  const pixelCount = width * height;
  const rgba = new Uint8ClampedArray(pixelCount * 4);
  const dv = new DataView(rawChannels.buffer, rawChannels.byteOffset, rawChannels.byteLength);
  let peak16 = 0;
  if (bits === 16) {
    for (let i = 0; i < pixelCount * samples; i++) {
      const v = dv.getUint16(i * 2, le);
      if (v > peak16) peak16 = v;
    }
  }
  const scale16 = peak16 > 255 ? 255 / peak16 : 1;
  const readVal = (idx) => bits === 8
    ? rawChannels[idx]
    : Math.round(dv.getUint16(idx * 2, le) * scale16);

  for (let p = 0; p < pixelCount; p++) {
    const out = p * 4;
    if (samples === 1) {
      const v = readVal(p);
      const gray = photometric === 0 ? 255 - v : v;
      rgba[out] = rgba[out + 1] = rgba[out + 2] = gray;
      rgba[out + 3] = 255;
    } else if (planar === 1) {
      const base = p * samples;
      rgba[out] = readVal(base);
      rgba[out + 1] = readVal(base + 1);
      rgba[out + 2] = readVal(base + 2);
      rgba[out + 3] = samples === 4 ? readVal(base + 3) : 255;
    } else {
      rgba[out] = readVal(p);
      rgba[out + 1] = readVal(pixelCount + p);
      rgba[out + 2] = readVal(pixelCount * 2 + p);
      rgba[out + 3] = samples === 4 ? readVal(pixelCount * 3 + p) : 255;
    }
  }

  return { width, height, rgba };
}

export async function decodeTiffFile(file) {
  if (!file || typeof document === "undefined") return "";
  try {
    const decoded = decodeTiffRgba(await file.arrayBuffer());
    if (!decoded) return "";
    const canvas = document.createElement("canvas");
    canvas.width = decoded.width;
    canvas.height = decoded.height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return "";
    ctx.putImageData(new ImageData(decoded.rgba, decoded.width, decoded.height), 0, 0);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
    return blob ? URL.createObjectURL(blob) : "";
  } catch {
    return "";
  }
}
