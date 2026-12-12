// Types of the reference reader and writer of the `.kpin` list format 1.x (revision 2026-11, spec 1.1).

/** The one answer a reader gives for a file. */
export type AnswerName = "ready" | "not_a_list" | "needs_newer_app" | "other_app" | "too_big" | "empty";

/** A file that is a list: what was read out of it. */
export interface Ready {
  answer: "ready";
  list: List;
}
/** A list for another Koona app, named by its `app`. */
export interface OtherApp {
  answer: "other_app";
  app: string;
  /** Why, in a few words, for a person. Not part of the format: do not match on it. */
  why: string;
}
/** Any other refusal. */
export interface Refused {
  answer: "not_a_list" | "needs_newer_app" | "too_big" | "empty";
  /** Why, in a few words, for a person. Not part of the format: do not match on it. */
  why: string;
}
export type Answer = Ready | OtherApp | Refused;

export interface AuthorLink {
  label: string | null;
  url: string;
}

export interface Author {
  name: string | null;
  url: string | null;
  bio: string | null;
  links: AuthorLink[];
}

export interface Origin {
  title: string | null;
  url: string;
}

export interface SectionDetail {
  name: string;
  description: string | null;
  icon: string | null;
}

/** What a reader reads out of a list, as the conformance suite's `list` names it. */
export interface List {
  /** The list's title, cleaned and cut to 120 characters. */
  title: string;
  /** `"MAJOR.MINOR"` as the file writes it. */
  version: string;
  /** The file's MINOR is newer than 1.1: unknown fields were counted and skipped. */
  newer: boolean;
  /** How many sections have a name. */
  sections: number;
  section_details: SectionDetail[];
  meta: Meta;
  counts: Counts;
  /** In the file's order: each entry of `sections` in order, then the top-level items. */
  links: Link[];
  feeds: Feed[];
  /** Every item and detail skipped, and why, in the file's order. Not tested by the suite. */
  skipped: Skip[];
}

export interface Meta {
  description: string | null;
  /** `null` when all author fields are absent or invalid. */
  author: Author | null;
  authors: Author[];
  license: string | null;
  language: string | null;
  updated: string | null;
  homepage: string | null;
  origin: Origin | null;
  self_url: string | null;
  id: string | null;
  icon: string | null;
  generator: string | null;
}

export interface Counts {
  links: number;
  feeds: number;
  /** Links and feeds whose page came earlier in the file, in one count. */
  repeated: number;
  not_web: number;
  invalid: number;
  /** Items of an unknown type, or not objects. */
  skipped_items: number;
  /** Unknown fields, counted only in a newer MINOR. */
  skipped_details: number;
}

export interface Link {
  /** As kept: as written, or the parsed form (see the spec's Addresses). */
  url: string;
  title: string | null;
  description: string | null;
  note: string | null;
  site_name: string | null;
  /** Lowercased and cleaned, at most 20, with the tags of its repeats. */
  tags: string[];
  /** The names of the sections it is in, its first one first. */
  sections: string[];
}

export interface Feed {
  /** In its parsed form. */
  url: string;
  title: string | null;
  site: string | null;
  description: string | null;
  tags: string[];
  section: string | null;
}

export interface Skip {
  /** Where in the file: `items[3]`, `sections[0].items[1]`, `author`, or `""` for the list itself. */
  at: string;
  reason: "repeated" | "not_web" | "invalid" | "unknown_type" | "not_an_object" | "unknown_field";
  /** The address, for a link or feed skipped for it. */
  url?: string;
  /** The unknown item's `type`, when it is a string. */
  type?: string;
  /** The unknown field's name. */
  field?: string;
}

export interface WriteAuthorLinkInput {
  label?: string | null;
  url: string;
}

export interface WriteAuthorInput {
  name?: string | null;
  url?: string | null;
  bio?: string | null;
  links?: WriteAuthorLinkInput[] | null;
}

export interface WriteOriginInput {
  title?: string | null;
  url: string;
}

export interface WriteLinkInput {
  type?: "link";
  url: string;
  title?: string | null;
  description?: string | null;
  note?: string | null;
  site_name?: string | null;
  tags?: string[] | null;
}

export interface WriteFeedInput {
  type: "feed";
  url: string;
  site?: string | null;
  title?: string | null;
  description?: string | null;
  tags?: string[] | null;
}

export interface WriteSectionInput {
  name?: string | null;
  description?: string | null;
  icon?: string | null;
  items: (WriteLinkInput | WriteFeedInput)[];
}

export interface WriteListInput {
  title: string;
  id?: string | null;
  description?: string | null;
  icon?: string | null;
  author?: WriteAuthorInput | null;
  authors?: WriteAuthorInput[] | null;
  license?: string | null;
  language?: string | null;
  updated?: string | null;
  homepage?: string | null;
  origin?: WriteOriginInput | null;
  self_url?: string | null;
  generator?: string | null;
  sections?: WriteSectionInput[] | null;
  items?: (WriteLinkInput | WriteFeedInput)[] | null;
}

export interface WriteOptions {
  /** `"auto"` (default) writes `"1.0"` unless any 1.1 field is used; `"1.0"` strips 1.1 fields; `"1.1"` forces `"1.1"`. */
  version?: "auto" | "1.0" | "1.1";
  /** Default `true`. Set `false` for compact single-line JSON. */
  pretty?: boolean;
  /** Include `$schema` in the written envelope. Default `false`. */
  includeSchema?: boolean;
  /** Override `generator` in the written envelope. */
  generator?: string;
}

export interface WriteWarning {
  at: string;
  reason: string;
  url?: string;
}

export interface KpinAuthorLink {
  label?: string;
  url: string;
}

export interface KpinAuthor {
  name?: string;
  url?: string;
  bio?: string;
  links?: KpinAuthorLink[];
}

export interface KpinOrigin {
  title?: string;
  url: string;
}

export interface KpinLink {
  type: "link";
  url: string;
  title?: string;
  description?: string;
  note?: string;
  site_name?: string;
  tags?: string[];
}

export interface KpinFeed {
  type: "feed";
  url: string;
  site?: string;
  title?: string;
  description?: string;
  tags?: string[];
}

export interface KpinSection {
  name: string;
  description?: string;
  icon?: string;
  items: (KpinLink | KpinFeed)[];
}

export interface KpinDocument {
  $schema?: string;
  format: "koona";
  app: "pin";
  kind: "list";
  version: "1.0" | "1.1";
  generator?: string;
  id?: string;
  title: string;
  description?: string;
  icon?: string;
  author?: KpinAuthor;
  authors?: KpinAuthor[];
  license?: string;
  language?: string;
  updated?: string;
  homepage?: string;
  origin?: KpinOrigin;
  self_url?: string;
  sections?: KpinSection[];
  items?: (KpinLink | KpinFeed)[];
}

export interface BuiltDocument {
  document: KpinDocument;
  json: string;
  version: "1.0" | "1.1";
  usesV11: boolean;
  warnings: WriteWarning[];
}

export type KpinWriteErrorCode = "invalid_title" | "empty" | "too_big" | "too_many_sections" | "too_many_items";

export class KpinWriteError extends Error {
  readonly code: KpinWriteErrorCode;
  constructor(code: KpinWriteErrorCode, message: string);
}

/** Reads a `.kpin` file: its text, or its bytes as they came (bytes that are not UTF-8 are not a list). */
export function read(input: string | Uint8Array | ArrayBuffer | SharedArrayBuffer | ArrayBufferView): Answer;
/** Validates, cleans, deduplicates and builds a canonical `.kpin` JSON object and string. */
export function buildDocument(input: WriteListInput | List, options?: WriteOptions): BuiltDocument;
/** Serializes a list or parsed {@link List} into canonical `.kpin` JSON. */
export function write(input: WriteListInput | List, options?: WriteOptions): string;
/** Converts any human title (Latin or Cyrillic) into a valid `.kpin` `id` slug, or `null`. */
export function slugify(raw: string): string | null;

/** A one-line field cleaned and cut to `max` characters; `null` when nothing is left. */
export function line(raw: string, max: number): string | null;
/** A description cleaned, its line breaks kept, and cut to `max` characters (2,000 by default); `null` when nothing is left. */
export function description(raw: string, max?: number): string | null;
/** A tag: lowercased, one line, at most 64 characters; `null` when nothing is left. */
export function tag(raw: string): string | null;
/** Validates a single Unicode emoji grapheme cluster (`icon` in 1.1); `null` if invalid or more than 16 code points. */
export function emojiIcon(raw: unknown): string | null;
/** Normalizes text for writers (Unicode NFC, tabs to spaces, CR/CRLF to LF). */
export function cleanForWrite(raw: string): string;
/** The text without the invisible characters that are not seen. */
export function withoutInvisible(raw: string): string;
/** Whether one character (a code point) is on the spec's list of invisible characters. */
export function isInvisible(c: string): boolean;
/** Whether a joiner (U+200D) or non-joiner (U+200C) stays between `before` and `after`. */
export function joinerStays(joiner: string, before: string | undefined, after: string | undefined): boolean;
/** Unicode White_Space trimmed off both ends. */
export function trimWhiteSpace(text: string): string;

export type Taken = { url: string } | { skip: "invalid" | "not_web" };
export function linkUrl(raw: string): Taken;
export function feedUrl(raw: string): Taken;
export function webAddress(raw: unknown): string | null;
export function selfUrl(raw: unknown): string | null;
export function publicHost(hostname: string): boolean;
export function repeatKey(raw: string): string | null;
export function oneClick(link: string): string | null;

export const MAX_BYTES: number;
export const MAX_DEPTH: number;
export const MAX_ITEMS: number;
export const MAX_SECTIONS: number;
export const TAGS_PER_ITEM: number;
export const TAGS_PER_LINK: number;
export const AUTHOR_LINKS_MAX: number;
export const MAX_AUTHORS: number;
export const READER_MAJOR: number;
export const READER_MINOR: number;
export const TITLE_LEN: number;
export const ITEM_TITLE_LEN: number;
export const DESCRIPTION_LEN: number;
export const BIO_LEN: number;
export const AUTHOR_LINK_LABEL_LEN: number;
export const SITE_NAME_LEN: number;
export const ICON_MAX_CP: number;
export const TAG_LEN: number;
export const LICENSE_LEN: number;
export const GENERATOR_LEN: number;
export const URL_BYTES: number;
export const LINK_BYTES: number;
export const JOINING_SCRIPTS: readonly string[];
export const REVISION: string;
export const SPEC: string;
