// 11 CP-4b (2026-12-02): the format of a compiled module. Since the runtime study's step 1 a compiled module imports the
// helpers it calls by name from @reactivescript/runtime and is handed only the app (`module(__app)`); one compiled
// before called every helper on what it was handed (`__rt.source(…)`), which no runtime hands out now. Each module's
// factory is stamped (`module.__rxFormat = 2`, both emitters), and a factory without the stamp — a package built by an
// older version — is refused where an app instantiates it, saying what to do, instead of failing on its first helper.
export const FORMAT = 2;
// A factory a JavaScript host writes itself (`library(rt => ({ ...__rx(rt), … }))`, bench/tasks/rx-package) carries no
// stamp and is taken as it always was: what is refused is a factory the compiler made before — one named as it names
// them (`module`, `__rxModule` for a page) or one whose text reaches the runtime through what it is handed (`__rt.`).
export function compiledAs(f: unknown): void {
  if (typeof f !== "function" || (f as { __rxFormat?: unknown }).__rxFormat === FORMAT) return;
  if (f.name !== "module" && f.name !== "__rxModule" && !/\b__rt\.\w/.test(Function.prototype.toString.call(f))) return;
  const name = typeof f === "function" ? (f as { __rxName?: string }).__rxName : undefined;
  throw new Error(`${name ?? "an .rx module"}: compiled by an older version of ReactiveScript, whose modules call the runtime through what they are handed (\`__rt.source(…)\`); this runtime hands out the app alone, and a module imports its helpers by name: build it again with this version (11 CP-4b)`);
}
