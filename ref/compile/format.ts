// 11 CP-4b (2026-12-02): the format of a compiled module. Since the runtime study's step 1 a compiled module imports the
// helpers it calls by name from @reactivescript/runtime and is handed only the app (`module(__app)`); one compiled
// before called every helper on what it was handed (`__rt.source(…)`), which no runtime hands out now. Each module's
// factory is stamped (`module.__rxFormat = 2`, both emitters), and a factory without the stamp — a package built by an
// older version — is refused where an app instantiates it, saying what to do, instead of failing on its first helper.
// Format 3 (2026-12-02): a module that reads its prelude asks for it (`rt$prelude(__app)`); the app no longer holds one
// made in advance (`__app.B`), which a format-2 module reads.
export const FORMAT = 3;
// A factory a JavaScript host writes itself (`library(rt => ({ ...__rx(rt), … }))`, bench/tasks/rx-package) carries no
// stamp and is taken as it always was: what is refused is a factory the compiler made before — one named as it names
// them (`module`, `__rxModule` for a page) or one whose text reaches the runtime through what it is handed (`__rt.`).
export function compiledAs(f: unknown): void {
  if (typeof f !== "function" || (f as { __rxFormat?: unknown }).__rxFormat === FORMAT) return;
  if (f.name !== "module" && f.name !== "__rxModule" && !/\b__rt\.\w/.test(Function.prototype.toString.call(f))) return;
  const name = typeof f === "function" ? (f as { __rxName?: string }).__rxName : undefined;
  throw new Error(`${name ?? "an .rx module"}: compiled by an older version of ReactiveScript (its format is ${(f as { __rxFormat?: unknown }).__rxFormat ?? 1}, this runtime's ${FORMAT}): a module imports its helpers by name and asks the app for its prelude (\`rt$prelude(__app)\`), where an older one called the runtime through what it was handed (\`__rt.source(…)\`, format 1) or read a prelude the app no longer makes (\`__app.B\`, format 2): build it again with this version (11 CP-4b)`);
}
