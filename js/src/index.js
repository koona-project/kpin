// The reference reader, writer and validator of the `.kpin` list format 1.x, reader rules of revision 2026-11.
export {
  read,
  MAX_DEPTH,
  MAX_BYTES,
  MAX_ITEMS,
  MAX_SECTIONS,
  TAGS_PER_ITEM,
  TAGS_PER_LINK,
  AUTHOR_LINKS_MAX,
  MAX_AUTHORS,
  READER_MAJOR,
  READER_MINOR,
} from "./read.js";
export {
  line,
  description,
  tag,
  withoutInvisible,
  isInvisible,
  joinerStays,
  trimWhiteSpace,
  emojiIcon,
  cleanForWrite,
  JOINING_SCRIPTS,
  TITLE_LEN,
  ITEM_TITLE_LEN,
  DESCRIPTION_LEN,
  BIO_LEN,
  AUTHOR_LINK_LABEL_LEN,
  SITE_NAME_LEN,
  ICON_MAX_CP,
  TAG_LEN,
  LICENSE_LEN,
  GENERATOR_LEN,
} from "./text.js";
export { linkUrl, feedUrl, webAddress, selfUrl, publicHost, repeatKey, URL_BYTES } from "./address.js";
export { oneClick, LINK_BYTES } from "./one-click.js";
export { write, buildDocument, slugify, KpinWriteError } from "./write.js";

/** The revision of the reader rules this reader follows. */
export const REVISION = "2026-11";
/** The version of the format whose fields this implementation knows. */
export const SPEC = "1.1";
