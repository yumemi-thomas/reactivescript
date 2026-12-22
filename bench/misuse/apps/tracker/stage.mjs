// Staging for the tracker app (a copy of ports/tracker's sources, vendored in src/ on 2026-12-14): the native ports are
// installed as ports/tracker/test.mjs installs them (package.json and dist copied; router, query and formisch with their
// own node_modules linked), the three tracker packages are built in the stage with the snapshot compiler's library build
// (`rxc build --lib`), and a package is rebuilt when a case edits its source (before the case runs).
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as h from "../../lib/harness.mjs";

export const ports = path.join(h.repo, "ports");
export const PORTS = ["tanstack-solid-router", "tanstack-solid-query", "formisch", "solid-primitives"];
const PACKAGES = ["domain", "ui", "features"];
const DEPENDS = { domain: [], ui: ["domain"], features: ["domain", "ui"] };

/** The ports' versions as built (their dist's hash), recorded with the results. */
export function portHashes() {
  const res = {};
  for (const p of PORTS) {
    const hash = createHash("sha256");
    const walk = d => { for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else hash.update(e.name).update(readFileSync(f)); } };
    walk(path.join(ports, p, "dist"));
    res["@rx-ports/" + p] = hash.digest("hex").slice(0, 12);
  }
  return res;
}

export function install(dir) {
  const nm = h.ownModules(dir);
  // the tracker's own pins: the router port's @tanstack (history) and the formisch port's valibot
  for (const n of ["@tanstack", "valibot"]) rmSync(path.join(nm, n), { force: true, recursive: true });
  symlinkSync(path.join(ports, "tanstack-solid-router/node_modules/@tanstack"), path.join(nm, "@tanstack"), "dir");
  symlinkSync(path.join(ports, "formisch/node_modules/valibot"), path.join(nm, "valibot"), "dir");
  rmSync(path.join(nm, "@rx-ports"), { force: true, recursive: true });
  for (const p of PORTS) {
    const to = path.join(nm, "@rx-ports", p);
    mkdirSync(to, { recursive: true });
    for (const f of ["package.json", "dist"]) cpSync(path.join(ports, p, f), path.join(to, f), { recursive: true });
    if (p !== "solid-primitives") symlinkSync(path.join(ports, p, "node_modules"), path.join(to, "node_modules"), "dir");
  }
  mkdirSync(path.join(nm, "@tracker"), { recursive: true });
  for (const p of PACKAGES) symlinkSync(path.join(dir, "packages", p), path.join(nm, "@tracker", p), "dir");
}

const srcHash = (dir, p) => {
  const hash = createHash("sha256");
  const walk = d => { if (!existsSync(d)) return; for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) { const f = path.join(d, e.name); if (e.isDirectory()) walk(f); else hash.update(e.name).update(readFileSync(f)); } };
  walk(path.join(dir, "packages", p, "src")); walk(path.join(dir, "packages", p, "rx-types"));
  return hash.digest("hex");
};

/** Builds the packages whose sources changed since their last build (and those that depend on them). Answers
 *  `{ built: [names], error }`. */
export function build(dir) {
  const stamp = path.join(dir, ".built.json");
  const was = existsSync(stamp) ? JSON.parse(readFileSync(stamp, "utf8")) : {};
  const now = Object.fromEntries(PACKAGES.map(p => [p, srcHash(dir, p)]));
  const dirty = new Set(PACKAGES.filter(p => was[p] !== now[p]));
  for (const p of PACKAGES) if (DEPENDS[p].some(d => dirty.has(d))) dirty.add(p);
  const built = [];
  for (const p of PACKAGES) {
    if (!dirty.has(p)) continue;
    const r = spawnSync(h.rxc, ["build", "--lib", path.join(dir, "packages", p)], { encoding: "utf8", maxBuffer: 1 << 26, cwd: dir });
    if (r.status !== 0) { delete was[p]; writeFileSync(stamp, JSON.stringify(was)); return { built, error: `${p}: ` + (r.stderr || r.stdout).slice(0, 1500) }; }
    built.push(p); was[p] = now[p];
  }
  writeFileSync(stamp, JSON.stringify(was));
  return { built, error: null };
}
