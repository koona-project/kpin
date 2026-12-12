// URL fragment pack codec (`#pack=1.<base64url>`) for serverless sharing of small `.kpin` lists.
// Uses deflate-raw compression + unpadded base64url, with a streaming decompression size limit
// to protect against zip bombs in both browsers and Node 18+.
import { read, MAX_BYTES } from "./read.js";
import { write } from "./write.js";

export const PACK_VERSION = 1;
export const PACK_PREFIX = "1.";
/** Recommended budget for URL fragment sharing across browsers, messengers and OS handlers. */
export const MAX_PACK_URL_CHARS = 3800;
/** Default decompressed byte ceiling when decoding from a URL fragment (256 KB). */
export const MAX_PACK_URL_UNCOMPRESSED = 256 * 1024;
/** Absolute maximum decompressed payload allowed for file/explicit limits (2 MB). */
export const MAX_PACK_FILE_UNCOMPRESSED = MAX_BYTES;

const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8", { fatal: true });

export class KpinPackError extends Error {
  /**
   * @param {"invalid_pack" | "unsupported_version" | "pack_too_large" | "decompress_limit" | "invalid_utf8"} code
   * @param {string} message
   */
  constructor(code, message) {
    super(message);
    this.name = "KpinPackError";
    this.code = code;
  }
}

function toBase64Url(bytes) {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(str) {
  let padded = str.replace(/-/g, "+").replace(/_/g, "/");
  const mod = padded.length % 4;
  if (mod === 1) throw new KpinPackError("invalid_pack", "invalid base64url length");
  if (mod === 2) padded += "==";
  else if (mod === 3) padded += "=";
  try {
    const bin = atob(padded);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    throw new KpinPackError("invalid_pack", "invalid base64url encoding");
  }
}

function supportsWebDeflateRaw() {
  if (typeof CompressionStream !== "function" || typeof DecompressionStream !== "function") return false;
  try {
    new CompressionStream("deflate-raw");
    new DecompressionStream("deflate-raw");
    return true;
  } catch {
    return false;
  }
}

async function deflateRaw(bytes) {
  if (supportsWebDeflateRaw()) {
    const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("deflate-raw"));
    const buf = await new Response(stream).arrayBuffer();
    return new Uint8Array(buf);
  }
  const zlib = await import("node:zlib");
  return new Promise((resolve, reject) => {
    zlib.deflateRaw(bytes, { level: 9 }, (err, out) => {
      if (err) reject(err);
      else resolve(new Uint8Array(out.buffer, out.byteOffset, out.byteLength));
    });
  });
}

async function inflateRawWithLimit(compressed, maxBytes) {
  if (supportsWebDeflateRaw()) {
    const ds = new DecompressionStream("deflate-raw");
    const writer = ds.writable.getWriter();
    const reader = ds.readable.getReader();
    let writeErr = null;
    const writeDone = writer
      .write(compressed)
      .then(() => writer.close())
      .catch((err) => {
        writeErr = err;
      });

    const chunks = [];
    let total = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => {});
          await writer.abort().catch(() => {});
          await writeDone;
          throw new KpinPackError("decompress_limit", `decompressed payload exceeds ${maxBytes} bytes`);
        }
        chunks.push(value);
      }
      await writeDone;
      if (writeErr) throw writeErr;
    } catch (error) {
      await reader.cancel().catch(() => {});
      await writer.abort().catch(() => {});
      await writeDone;
      if (error instanceof KpinPackError) throw error;
      throw new KpinPackError("invalid_pack", "corrupt deflate stream");
    }

    const out = new Uint8Array(total);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.byteLength;
    }
    return out;
  }

  const zlib = await import("node:zlib");
  return new Promise((resolve, reject) => {
    const inflater = zlib.createInflateRaw();
    const chunks = [];
    let total = 0;
    let settled = false;
    const fail = (err) => {
      if (settled) return;
      settled = true;
      inflater.destroy();
      reject(err);
    };
    inflater.on("data", (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        fail(new KpinPackError("decompress_limit", `decompressed payload exceeds ${maxBytes} bytes`));
        return;
      }
      chunks.push(chunk);
    });
    inflater.on("error", () => fail(new KpinPackError("invalid_pack", "corrupt deflate stream")));
    inflater.on("end", () => {
      if (settled) return;
      settled = true;
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      resolve(out);
    });
    inflater.end(compressed);
  });
}

function normalizeJsonInput(input, writeOptions) {
  const isBytes =
    input instanceof Uint8Array ||
    ArrayBuffer.isView(input) ||
    input instanceof ArrayBuffer ||
    Object.prototype.toString.call(input) === "[object SharedArrayBuffer]";
  if (typeof input === "string" || isBytes) {
    if (typeof input !== "string") {
      // Ensure SharedArrayBuffer-backed inputs are safely copied before any view decoding checks.
      const view =
        input instanceof Uint8Array
          ? input
          : ArrayBuffer.isView(input)
            ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
            : new Uint8Array(input);
      if (Object.prototype.toString.call(view.buffer) === "[object SharedArrayBuffer]") {
        input = view.slice();
      }
    }
    const check = read(input);
    if (check.answer !== "ready") {
      throw new KpinPackError("invalid_pack", check.why);
    }
    return write(check.list, { ...writeOptions, pretty: false });
  }
  return write(input, { ...writeOptions, pretty: false });
}

/**
 * Compresses and encodes a `.kpin` list as a versioned `#pack` string (`"1.<base64url>"`).
 * Throws {@link KpinPackError} with code `"pack_too_large"` when `options.maxChars` is exceeded.
 * @param {string | Uint8Array | ArrayBuffer | ArrayBufferView | import("./index.js").WriteListInput | import("./index.js").List} input
 * @param {import("./pack.js").EncodePackOptions} [options]
 * @returns {Promise<string>}
 */
export async function encodePack(input, options = {}) {
  const json = normalizeJsonInput(input, options.writeOptions);
  const rawBytes = textEncoder.encode(json);
  if (rawBytes.length > MAX_PACK_FILE_UNCOMPRESSED) {
    throw new KpinPackError("pack_too_large", `list exceeds ${MAX_PACK_FILE_UNCOMPRESSED} bytes`);
  }
  const compressed = await deflateRaw(rawBytes);
  const encoded = PACK_PREFIX + toBase64Url(compressed);
  if (options.maxChars !== undefined && options.maxChars !== null && encoded.length > options.maxChars) {
    throw new KpinPackError("pack_too_large", `encoded pack is ${encoded.length} chars, limit is ${options.maxChars}`);
  }
  return encoded;
}

/**
 * Decodes a `#pack` string (`"1.<base64url>"`, optionally prefixed by `#pack=` or `pack=`)
 * back into verified UTF-8 JSON text with streaming zip-bomb protection.
 * @param {string} encoded
 * @param {import("./pack.js").DecodePackOptions} [options]
 * @returns {Promise<string>}
 */
export async function decodePack(encoded, options = {}) {
  if (typeof encoded !== "string") {
    throw new KpinPackError("invalid_pack", "pack value must be a string");
  }
  let clean = encoded.trim();
  if (clean.startsWith("#pack=")) clean = clean.slice(6);
  else if (clean.startsWith("pack=")) clean = clean.slice(5);

  const dot = clean.indexOf(".");
  if (dot <= 0) throw new KpinPackError("invalid_pack", "missing pack version prefix");
  const ver = clean.slice(0, dot + 1);
  if (ver !== PACK_PREFIX) {
    if (/^\d+\.$/.test(ver)) throw new KpinPackError("unsupported_version", `unsupported pack version ${ver.slice(0, -1)}`);
    throw new KpinPackError("invalid_pack", "invalid pack version prefix");
  }

  const body = clean.slice(dot + 1);
  if (body === "" || !BASE64URL_RE.test(body)) {
    throw new KpinPackError("invalid_pack", "invalid base64url payload");
  }
  if (body.length > Math.ceil((MAX_PACK_FILE_UNCOMPRESSED * 4) / 3)) {
    throw new KpinPackError("decompress_limit", "compressed pack exceeds limit");
  }

  const compressed = fromBase64Url(body);
  if (compressed.length > MAX_PACK_FILE_UNCOMPRESSED) {
    throw new KpinPackError("decompress_limit", "compressed pack exceeds limit");
  }

  const requestedMax = options.maxBytes ?? MAX_PACK_URL_UNCOMPRESSED;
  if (!Number.isFinite(requestedMax) || requestedMax <= 0) {
    throw new KpinPackError("invalid_pack", "maxBytes must be positive");
  }
  const ceiling = Math.min(requestedMax, MAX_PACK_FILE_UNCOMPRESSED);
  const decompressed = await inflateRawWithLimit(compressed, ceiling);

  try {
    return textDecoder.decode(decompressed);
  } catch {
    throw new KpinPackError("invalid_utf8", "decompressed bytes are not valid UTF-8");
  }
}

/**
 * Decodes a `#pack` string and parses it through {@link read}.
 * @param {string} encoded
 * @param {import("./pack.js").DecodePackOptions} [options]
 * @returns {Promise<import("./index.js").Answer>}
 */
export async function readPack(encoded, options = {}) {
  const json = await decodePack(encoded, options);
  return read(json);
}
