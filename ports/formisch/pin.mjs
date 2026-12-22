// The pinned Formisch source: open-circle/formisch at the commit npm records as
// @formisch/solid 1.3.0's gitHead. The archive is downloaded into .cache and its
// SHA-256 checked; `source()` answers the extracted tree.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const pin = "b294051f719ed8e31b42e267f53e2c40583e1dd3";
const sha256 = "4bf6a8514786f98fad5f427d619fc8cf59b80bde9b0372dd716a6c925cbc3c34";
export const here = fileURLToPath(new URL(".", import.meta.url));
// The published @formisch/solid 1.3.0: its `dist/v2` declarations are the core's and the methods' own (tsdown's output
// of packages/core and packages/methods for Solid 2), used as the types of the kept JS.
const tarball = "https://registry.npmjs.org/@formisch/solid/-/solid-1.3.0.tgz";
const tarballSha = "3a5e9bf380a26dae3d2ca5e872b96e38abd474172ad186dbf1fcfa34c1562d19";

export function source() {
  const cache = join(here, ".cache");
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, "formisch.tar.gz");
  if (!existsSync(archive)) execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive,
    `https://codeload.github.com/open-circle/formisch/tar.gz/${pin}`]);
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), sha256, "archive digest");
  const top = join(cache, `formisch-${pin}`);
  if (!existsSync(join(top, "frameworks/solid-2/package.json"))) {
    execFileSync("tar", ["-xzf", archive, "-C", cache, `formisch-${pin}/LICENSE.md`, `formisch-${pin}/frameworks/solid-2`,
      `formisch-${pin}/packages/core`, `formisch-${pin}/packages/methods`, `formisch-${pin}/frameworks/solid/package.json`]);
  }
  // @formisch/solid 1.3.0 publishes frameworks/solid-2 as its `./v2` entry (frameworks/solid's package.json)
  assert.equal(JSON.parse(readFileSync(join(top, "frameworks/solid/package.json"))).version, "1.3.0");
  return top;
}

export function published() {
  const cache = join(here, ".cache");
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, "solid-1.3.0.tgz");
  if (!existsSync(archive)) execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive, tarball]);
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), tarballSha, "tarball digest");
  const dir = join(cache, "npm");
  if (!existsSync(join(dir, "dist/v2/internals.d.ts"))) { mkdirSync(dir, { recursive: true }); execFileSync("tar", ["-xzf", archive, "-C", dir, "--strip-components=1"]); }
  assert.equal(JSON.parse(readFileSync(join(dir, "package.json"))).version, "1.3.0");
  return dir;
}
