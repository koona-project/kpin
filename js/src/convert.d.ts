// Types for `@koona/kpin/convert` (Markdown, Netscape Bookmarks HTML, OPML 2.0).
import type { List, WriteListInput } from "./index.js";

export type ConvertInput = string | Uint8Array | ArrayBuffer | SharedArrayBuffer | ArrayBufferView | WriteListInput | List;

export interface MarkdownOptions {
  includeMetadata?: boolean;
}

export interface BookmarksHtmlExportOptions {
  includeFeeds?: boolean;
}

export interface BookmarksHtmlImportOptions {
  title?: string;
}

export interface OpmlExportOptions {
  includeLinks?: boolean;
}

export interface OpmlImportOptions {
  title?: string;
  feedsOnly?: boolean;
}

export function toMarkdown(input: ConvertInput, options?: MarkdownOptions): string;
export function toBookmarksHtml(input: ConvertInput, options?: BookmarksHtmlExportOptions): string;
export function fromBookmarksHtml(html: string, options?: BookmarksHtmlImportOptions): WriteListInput;
export function toOpml(input: ConvertInput, options?: OpmlExportOptions): string;
export function fromOpml(xml: string, options?: OpmlImportOptions): WriteListInput;
