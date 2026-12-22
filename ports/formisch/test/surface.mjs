// The export surface: every name the published @formisch/solid 1.3.0 `./v2` entry exports (dist/v2/index.d.ts), with the same
// value/type kinds, is exported by the built package's dist/index.d.ts, and
// nothing else is, apart from `default`: the module factory the JS file
// default-exports (G9), which must be there and be a value.
// Needs the extracted tarball (pin.mjs, published()).
import { join } from "node:path";
import { exportKinds } from "../../../ref/type-program.mjs";

const exportsOf = exportKinds;

export function compareSurface(here) {
  const upstream = exportsOf(join(here, ".cache/npm/dist/v2/index.d.ts"));
  const port = exportsOf(join(here, "dist/index.d.ts"));
  const factory = port.get("default");
  port.delete("default");
  const problems = [
    ...(factory === "value" ? [] : [`default: the module factory ABI, expected a value, got ${factory ?? "nothing"}`]),
    ...[...upstream].filter(([name]) => !port.has(name)).map(([name, kind]) => `missing ${kind} ${name}`),
    ...[...upstream].filter(([name, kind]) => port.has(name) && port.get(name) !== kind)
      .map(([name, kind]) => `${name}: upstream ${kind}, port ${port.get(name)}`),
    ...[...port].filter(([name]) => !upstream.has(name)).map(([name]) => `extra ${name}`),
  ];
  return { count: upstream.size, problems };
}
