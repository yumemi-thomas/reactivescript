// Links this package under its own name (node_modules/@rx-ports/...), which the
// test adapter, the native consumer and the server test import. npm ci removes
// the link, so every test entry runs this first. Usage: node test/link.mjs
import assert from "node:assert/strict";
import { existsSync, mkdirSync, realpathSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const self = join(root, "node_modules/@rx-ports/tanstack-solid-router");
mkdirSync(dirname(self), { recursive: true });
if (!existsSync(self)) symlinkSync("../..", self, "junction");
assert.equal(realpathSync(self), realpathSync(root));
