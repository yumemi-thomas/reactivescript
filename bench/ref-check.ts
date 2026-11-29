// The reference checker's answer for one program, as JSON: `{ diagnostics: [{ file, line, code, rule, message }], advice }`
// or `{ error }`. What bench/run.mjs compares with `rxc check --json`.
// Usage: node --experimental-strip-types bench/ref-check.ts [--spa] [--host] entry.rx     (--host: the entry is a module a
// JS host imports with ?rx-lib, checked as the whole program, CP-4d)
import { resolve } from "node:path";
import { readDisk } from "../ref/disk.ts";
import { loadModules, loadModulesPastBroken, importing } from "../ref/src/modules.ts";
import { checkModules } from "../ref/src/check.ts";

export function answer(entry: string, spa: boolean, host: boolean) {
  try {
    const checked = checkModules(loadModules(entry, readDisk), spa, host, host ? [entry] : []) as { diags: { file?: string; line: number; code: string; rule: string; msg: string }[]; advice?: { file?: string; line: number; code: string; rule: string; msg: string }[] };
    const row = (d: { file?: string; line: number; code: string; rule: string; msg: string }) => ({ file: d.file ?? entry, line: d.line, code: d.code, rule: d.rule, message: d.msg });
    return { diagnostics: checked.diags.map(row), advice: (checked.advice ?? []).map(row) };
  } catch (e) {
    // CP-8f, MO-6g: a module the entry imports does not parse — each such module's parse error, then what the checker says
    // of the modules that import none of them, as `rxc check` and the crate's builds report it (the load stopped at the first)
    const past = (() => { try { return (e as { file?: string }).file && (e as { file?: string }).file !== entry ? loadModulesPastBroken(entry, readDisk) : undefined; } catch { return undefined; } })();
    if (!past?.broken.length) return { error: (e as Error).message, code: (e as { code?: string }).code ?? "PARSE" };
    const files = past.broken.map(b => (b as { file?: string }).file!), tainted = importing(past.set, files);
    const checked = checkModules(past.set, spa, host, host ? [entry] : []) as { diags: { file?: string; line: number; code: string; rule: string; msg: string }[] };
    const parse = past.broken.map(b => ({ file: (b as { file?: string }).file!, line: Number(/line (\d+):/.exec(b.message)?.[1] ?? 0), code: (b as { code?: string }).code ?? "PARSE", rule: "", message: b.message }));
    const own = checked.diags.filter(d => !tainted.has(d.file ?? entry)).map(d => ({ file: d.file ?? entry, line: d.line, code: d.code, rule: d.rule, message: d.msg }));
    return { diagnostics: [...parse, ...own], advice: [] };
  }
}
if (process.argv[1] === import.meta.filename) {
  const args = process.argv.slice(2);
  console.log(JSON.stringify(answer(resolve(args.find(a => !a.startsWith("--"))!), args.includes("--spa"), args.includes("--host"))));
}
