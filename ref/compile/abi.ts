// CP-4f (2026-12-16): what compiled modules and the runtime they load with agree on: the members of `__rt` a module calls
// and what they mean. One number, raised when a module compiled before the change would misbehave on a runtime from after
// it, or the other way round. It is not the signature's version (`rx-signature`, MO-3: what a `.d.rx` says to a compiler).
// compiler/test/runtime-abi.mjs also checks compiler/src/packages.rs `RUNTIME_ABI`.
//   1: SC-2d's `keep`; the prelude is `__rt.b` (`__rt.B` before this number existed)
//   2: completion of launched work, scoped registrations and once-only releases
//   3: `Shown` (RG-1c); `acquire` finds its owner when it runs (EF-5)
//   4: checked scalar conversions and numeric operations in the prelude, local and localRecord for calculations
//   5: `Shown` takes `is`, the test of `{if x != null { … }}` (RG-1c)
//   6: `holds`, the answers a body asked for and has not awaited yet (AC-1o)
export const ABI = 6;

/** The check each compiled module opens with, whatever runtime it finds: `path` is the module's file. */
export const abiCheck = (path: string): string => { const name = path.split("/").pop(); return `if (__rt.abi !== ${ABI}) throw Error(${JSON.stringify(`[reactivescript] ${name} was compiled for runtime ABI ${ABI}, and the @reactivescript/runtime it loaded has `)} + (__rt.abi ?? "none: it is older") + ${JSON.stringify(`. Install one version of @reactivescript/compiler and @reactivescript/runtime, then rebuild; a package's own dist is rebuilt by its author (rxc build --lib) or updated.`)});`; };
/** What a module compiled before the number existed asks the runtime for, first of all: its prelude, `__rt.B`. */
export const refuseOlder = (app: object): void => { Object.defineProperty(app, "B", { get() { throw Error(`[reactivescript] a module compiled by an older @reactivescript/compiler was loaded by a runtime with ABI ${ABI}: what it was compiled to is not what this runtime does. Rebuild it with the installed compiler, and clear the bundler's cache; a package's own dist is rebuilt by its author (rxc build --lib) or updated. The stack names the module.`); } }); };
