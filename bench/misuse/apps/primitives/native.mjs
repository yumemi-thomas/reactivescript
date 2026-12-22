// Change only package specifiers, including both sides of edits to import lines.
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as h from "../../lib/harness.mjs";

const native = s => s.replaceAll("@solid-primitives/", "@rx-ports/solid-primitives/");

export function nativePrimitives(app, spec) {
  if (app.id !== "primitives") throw Error("native mode requires --apps primitives");
  for (const c of [...spec.controls, ...spec.cases]) c.edits = c.edits.map(([f, a, b]) => [f, native(a), native(b)]);
  app.title = "Solid Primitives (native @rx-ports/solid-primitives/*)";
  app.boundaries = Object.fromEntries(Object.entries(app.boundaries).map(([name, kind]) =>
    [native(name), kind === "js-package" ? "native" : kind]));
  app.stage = dir => {
    const nm = h.ownModules(dir);
    const main = path.join(dir, "main.rx");
    writeFileSync(main, native(readFileSync(main, "utf8")));
    rmSync(path.join(dir, "rx-types"), { recursive: true });
    const ports = path.join(h.repo, "ports");
    const temp = mkdtempSync(path.join(h.out, "build-"));
    const pkg = path.join(temp, "solid-primitives");
    const installed = path.join(nm, "@rx-ports", "solid-primitives");
    mkdirSync(pkg);
    symlinkSync(path.join(ports, "node_modules"), path.join(temp, "node_modules"));
    symlinkSync(path.join(ports, "solid-primitives/node_modules"), path.join(pkg, "node_modules"));
    for (const f of ["package.json", "src"]) cpSync(path.join(ports, "solid-primitives", f), path.join(pkg, f), { recursive: true });
    execFileSync(h.rxc, ["build", "--lib", pkg], { stdio: "inherit" });
    mkdirSync(installed, { recursive: true });
    for (const f of ["package.json", "dist"]) cpSync(path.join(pkg, f), path.join(installed, f), { recursive: true });
  };
}
