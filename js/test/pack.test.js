// The package as npm would publish it: packed, unpacked outside the checkout, and run. Its
// schema-1.json and LICENSE.md are the root's (copied in by prepack), and its own CLI and subpath
// exports (@koona/kpin, @koona/kpin/pack, @koona/kpin/convert) work cleanly outside the workspace.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, existsSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const js = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../", import.meta.url));

test("the packed package carries the root's schema and licence, its CLI and subpaths work", async () => {
  const nodeModules = join(root, "node_modules");
  mkdirSync(nodeModules, { recursive: true });
  const dir = mkdtempSync(join(realpathSync(nodeModules), ".kpin-pack-"));
  try {
    const npm = process.env.npm_execpath;
    const options = { cwd: js, encoding: "utf8" };
    const pack = npm?.endsWith(".js")
      ? spawnSync(process.execPath, [npm, "pack", "--pack-destination", dir], options)
      : spawnSync(`npm pack --pack-destination "${dir}"`, { ...options, shell: true });
    assert.equal(pack.status, 0, pack.stderr);
    const [filename, ...others] = readdirSync(dir).filter((name) => name.endsWith(".tgz"));
    assert.ok(filename && others.length === 0, `one tarball in ${dir}`);
    const untar = spawnSync("tar", ["-xzf", filename], { cwd: dir, encoding: "utf8" });
    assert.equal(untar.status, 0, untar.stderr);
    const unpacked = join(dir, "package");
    for (const name of ["schema-1.json", "LICENSE.md"]) {
      assert.ok(readFileSync(join(unpacked, name)).equals(readFileSync(join(root, name))), `${name} in the package is the root's`);
      assert.equal(existsSync(join(js, name)), false, `postpack leaves no ${name} in js/`);
    }
    const validateRun = spawnSync(process.execPath, [join(unpacked, "bin", "kpin.js"), "validate", "--schema", join(root, "examples", "curated-1.1.kpin")], { encoding: "utf8" });
    assert.equal(validateRun.status, 0, validateRun.stdout + validateRun.stderr);
    assert.match(validateRun.stdout, /schema: valid/);

    const convertRun = spawnSync(process.execPath, [join(unpacked, "bin", "kpin.js"), "convert", join(root, "examples", "minimal.kpin"), "--to", "md"], { encoding: "utf8" });
    assert.equal(convertRun.status, 0, convertRun.stdout + convertRun.stderr);
    assert.match(convertRun.stdout, /^# Three pages to read/m);

    const core = await import(pathToFileURL(join(unpacked, "src", "index.js")).href);
    const packMod = await import(pathToFileURL(join(unpacked, "src", "pack.js")).href);
    const convMod = await import(pathToFileURL(join(unpacked, "src", "convert.js")).href);
    const json = core.write({
      title: "Packed test",
      id: core.slugify("\u0422\u0435\u0441\u0442"),
      items: [{ type: "link", url: "https://example.org/", note: "Packed note" }],
    });
    const packed = await packMod.encodePack(json);
    const unpackedAns = await packMod.readPack(packed);
    assert.equal(unpackedAns.answer, "ready");
    assert.equal(unpackedAns.list.links[0].note, "Packed note");
    assert.match(convMod.toMarkdown(json), /Packed note/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
