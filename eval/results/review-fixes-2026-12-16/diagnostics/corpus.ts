import { pathToFileURL } from "node:url"; import { resolve } from "node:path"; import { readFileSync } from "node:fs";
const [tool, root] = process.argv.slice(2);
const u = (p: string) => import(pathToFileURL(tool + p).href);
const { loadModules } = await u("/ref/src/modules.ts"); const { checkModules } = await u("/ref/src/check.ts"); const { readDisk } = await u("/ref/disk.ts");
const seen = new Set<string>(); let n = 0;
for (const f of readFileSync(0, "utf8").trim().split("\n")) { try { const set = loadModules(resolve(root, f), readDisk, false); const { diags, advice } = checkModules(set, false, false, []); n++;
  for (const [k, l] of [["E", diags], ["A", advice]] as const) for (const d of l) { const s = `${k} ${(d.file ?? f).replace(root + "/", "")}:${d.line} ${d.code} ${d.msg.slice(0, 110)}`; if (!seen.has(s)) { seen.add(s); console.log(s); } } } catch (e) { console.log(`X ${f} ${(e as Error).message.slice(0, 80)}`); } }
console.error(n);
