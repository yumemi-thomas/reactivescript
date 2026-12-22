// The ports resolve `@reactivescript/runtime` to a copy that `ports/setup.mjs` makes (a symlink would pick up the
// runtime's private development dependencies). A runtime rebuilt after that copy leaves the ports testing the old
// one, silently: the 2026-12-13 copy had no `__rt.hole`, so the SV-7c development check never ran in port tests.
// Importing this module first fails a runner whose copy differs from runtime/ by content, and says how to refresh it.
// `RX_PORTS_REFRESH=1` refreshes the copy instead (do not use it while another process reads the copy).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = fileURLToPath(new URL("../", import.meta.url));
const source = path.join(repo, "runtime");
const copy = path.join(repo, "ports/node_modules/@reactivescript/runtime");
export const files = ["package.json", "dist", "rx-lib.d.ts"];

function digest(base) {
  const hash = createHash("sha256");
  const walk = rel => {
    const full = path.join(base, rel);
    if (!existsSync(full)) { hash.update("missing " + rel + "\n"); return; }
    if (statSync(full).isDirectory()) {
      for (const name of readdirSync(full).sort()) walk(path.join(rel, name));
      return;
    }
    hash.update(rel + "\n").update(readFileSync(full)).update("\n");
  };
  for (const rel of files) walk(rel);
  return hash.digest("hex");
}

export function runtimeFresh() {
  if (digest(source) === digest(copy)) return true;
  if (process.env.RX_PORTS_REFRESH === "1") {
    execFileSync(process.execPath, [path.join(repo, "ports/setup.mjs")], { stdio: "inherit" });
    if (digest(source) === digest(copy)) return true;
  }
  throw new Error("ports/node_modules/@reactivescript/runtime differs from runtime/ (rebuilt since ports/setup.mjs " +
    "copied it): run `node ports/setup.mjs`, or set RX_PORTS_REFRESH=1");
}
runtimeFresh();
