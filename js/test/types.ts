// The types of the package, checked by `tsc -p test`: what a TypeScript user writes compiles.
import {
  read,
  write,
  buildDocument,
  slugify,
  line,
  tag,
  emojiIcon,
  cleanForWrite,
  linkUrl,
  selfUrl,
  repeatKey,
  oneClick,
  SPEC,
  type Answer,
  type List,
  type Taken,
  type Author,
  type BuiltDocument,
} from "@koona/kpin";
import { encodePack, decodePack, readPack, MAX_PACK_URL_CHARS } from "@koona/kpin/pack";
import { toMarkdown, toBookmarksHtml, fromBookmarksHtml, toOpml, fromOpml } from "@koona/kpin/convert";

const answer: Answer = read(new Uint8Array());
if (answer.answer === "ready") {
  const list: List = answer.list;
  const first: string | undefined = list.links[0]?.url;
  const note: string | null | undefined = list.links[0]?.note;
  const author: Author | null = list.meta.author;
  const counted: number = list.counts.repeated + list.counts.skipped_details;
  const where: string[] = list.skipped.map((s) => `${s.at}: ${s.reason}`);
  void [first, note, author, counted, where];
} else if (answer.answer === "other_app") {
  const app: string = answer.app;
  void app;
} else {
  const why: string = answer.why;
  void why;
}

const built: BuiltDocument = buildDocument({
  title: "Types check",
  id: slugify("Types check"),
  icon: emojiIcon("\uD83D\uDCD0"),
  self_url: selfUrl("https://addme.dev/p/types.kpin"),
  items: [{ type: "link", url: "https://example.org/", note: cleanForWrite("hello") }],
});
const outJson: string = write(built.document);

const taken: Taken = linkUrl(" https://example.com/ ");
const url: string | null = "url" in taken ? taken.url : null;
const cleaned: (string | null)[] = [line("a", 10), tag("A"), repeatKey("https://a.example/"), oneClick("koonapin://import"), url, SPEC];

async function checkSubpaths() {
  const packed: string = await encodePack(outJson, { maxChars: MAX_PACK_URL_CHARS });
  const shared = new SharedArrayBuffer(8);
  const packedFromShared: Promise<string> = encodePack(shared);
  const raw: string = await decodePack(packed);
  const ans: Answer = await readPack(packed);
  const md: string = toMarkdown(raw);
  const sharedMd: string = toMarkdown(shared);
  const html: string = toBookmarksHtml(raw);
  const fromHtml = fromBookmarksHtml(html);
  const opml: string = toOpml(fromHtml);
  const fromOpmlInput = fromOpml(opml);
  const docTitle: string = built.document.title;
  const firstSecName: string | undefined = built.document.sections?.[0]?.name;
  void [ans, md, sharedMd, fromOpmlInput, cleaned, packedFromShared, docTitle, firstSecName];
}
void checkSubpaths;
