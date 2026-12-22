// Build the tracker's packages in dependency order (domain, ui, features) with the compiler's library build, against
// the ports as an app installs them: ports/tracker/node_modules holds links to the built ports and to the tracker's
// own packages. Run after building the ports (`node build.mjs` in tanstack-solid-router, `npm run build` in the others).
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const here = fileURLToPath(new URL(".", import.meta.url));
const ports = join(here, "..");
const modules = join(here, "node_modules");
rmSync(modules, { recursive: true, force: true });
const link = (from, name) => { mkdirSync(join(modules, name, ".."), { recursive: true }); symlinkSync(from, join(modules, name), "dir"); };
for (const port of ["tanstack-solid-router", "tanstack-solid-query", "formisch"]) link(join(ports, port), "@rx-ports/" + port);
link(join(ports, "formisch/node_modules/valibot"), "valibot");
for (const name of ["domain", "ui", "features"]) link(join(here, "packages", name), "@tracker/" + name);
const build = join(here, "../../compiler/build-lib.mjs");
for (const name of ["domain", "ui", "features"]) {
  execFileSync(process.execPath, [build, join(here, "packages", name)], { stdio: "inherit" });
}
