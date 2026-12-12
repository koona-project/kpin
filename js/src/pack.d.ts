// Types for `@koona/kpin/pack` (serverless `#pack=` codec).
import type { Answer, List, WriteListInput, WriteOptions } from "./index.js";

export const PACK_VERSION: number;
export const PACK_PREFIX: string;
export const MAX_PACK_URL_CHARS: number;
export const MAX_PACK_URL_UNCOMPRESSED: number;
export const MAX_PACK_FILE_UNCOMPRESSED: number;

export type KpinPackErrorCode =
  | "invalid_pack"
  | "unsupported_version"
  | "pack_too_large"
  | "decompress_limit"
  | "invalid_utf8";

export class KpinPackError extends Error {
  readonly code: KpinPackErrorCode;
  constructor(code: KpinPackErrorCode, message: string);
}

export interface EncodePackOptions {
  /** Reject with `"pack_too_large"` when encoded pack exceeds this character budget (e.g. `MAX_PACK_URL_CHARS`). */
  maxChars?: number | null;
  writeOptions?: Omit<WriteOptions, "pretty">;
}

export interface DecodePackOptions {
  /** Streaming decompressed output limit in bytes (default `262144`, max `2097152`). */
  maxBytes?: number;
}

export function encodePack(
  input: string | Uint8Array | ArrayBuffer | SharedArrayBuffer | ArrayBufferView | WriteListInput | List,
  options?: EncodePackOptions,
): Promise<string>;

export function decodePack(encoded: string, options?: DecodePackOptions): Promise<string>;
export function readPack(encoded: string, options?: DecodePackOptions): Promise<Answer>;
