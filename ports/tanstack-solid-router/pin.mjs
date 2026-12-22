// The pinned TanStack Router source: the commit the tag `@tanstack/solid-router@2.0.0-rc.12` points at
// (TanStack/router, tagged 2026-11-23). The archive is downloaded into .cache and its SHA-256 checked;
// `source()` answers the extracted tree.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

export const pin = "6625031e4a7bd0995710805feda7765b7bf0a403";
const sha256 = "c8f89072797e43507730b1507d2cdcf2bc20c5f1cb2602cbfbf9ef406e34ed4b";
export const here = fileURLToPath(new URL(".", import.meta.url));

export function source() {
  const cache = join(here, ".cache");
  mkdirSync(cache, { recursive: true });
  const archive = join(cache, "router.tar.gz");
  if (!existsSync(archive)) execFileSync("curl", ["-fsSL", "--retry", "3", "-o", archive, `https://codeload.github.com/TanStack/router/tar.gz/${pin}`]);
  assert.equal(createHash("sha256").update(readFileSync(archive)).digest("hex"), sha256, "archive digest");
  const top = join(cache, `router-${pin}`);
  if (!existsSync(join(top, "packages/router-core/src/ssr/ssr-match-id.ts"))) {
    execFileSync("tar", ["-xzf", archive, "-C", cache, `router-${pin}/LICENSE`, `router-${pin}/tsconfig.json`, `router-${pin}/packages/solid-router`,
      `router-${pin}/packages/router-core/package.json`, `router-${pin}/packages/history/package.json`, `router-${pin}/pnpm-lock.yaml`,
      // three tests import this pure helper from the core's source (`../../router-core/src/ssr/ssr-match-id`)
      `router-${pin}/packages/router-core/src/ssr/ssr-match-id.ts`]);
  }
  const version = p => JSON.parse(readFileSync(join(top, p, "package.json"))).version;
  assert.equal(version("packages/solid-router"), "2.0.0-rc.12");
  // The workspace's core and history are the versions installed from npm here.
  assert.equal(version("packages/router-core"), JSON.parse(readFileSync(join(here, "node_modules/@tanstack/router-core/package.json"))).version);
  assert.equal(version("packages/history"), JSON.parse(readFileSync(join(here, "node_modules/@tanstack/history/package.json"))).version);
  return top;
}
