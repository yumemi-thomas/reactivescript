// Every program cut short, and with a character taken out, as an editor sees it while it is written: the compiler answers
// (an error, or a verdict) and never dies or hangs. `node ref/cuts.ts <rxc> <requests.json> [programs]`; the requests are
// `ref/crate.ts --requests`'s. Prints the first inputs that kill it and exits 1.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";

const [bin, file, n = "300"] = process.argv.slice(2);
if (!bin || !file) { console.error("usage: node ref/cuts.ts <rxc> <requests.json> [programs]"); process.exit(2); }
type Req = { id: string; entry: string; files: Record<string, string> };
const all: Req[] = JSON.parse(readFileSync(file, "utf8")).requests ?? JSON.parse(readFileSync(file, "utf8"));
const picked = all.filter((_, i) => i % Math.max(1, Math.floor(all.length / +n)) === 0);
/** The places to cut: after each token-like step, at most 40 spread over the file. */
const places = (t: string) => { const at = [...t.matchAll(/[\w$]+|["'`({\[<]|\S/g)].map(m => m.index + m[0].length); const step = Math.max(1, Math.floor(at.length / 40)); return at.filter((_, i) => i % step === 0); };
const cuts: Req[] = [];
for (const r of picked) for (const [name, text] of Object.entries(r.files)) if (name.endsWith(".rx") && typeof text === "string")
  for (const at of places(text)) cuts.push({ ...r, id: `${r.id} | ${name} cut at ${at}`, files: { ...r.files, [name]: text.slice(0, at) } }, { ...r, id: `${r.id} | ${name} without its ${at}th character`, files: { ...r.files, [name]: text.slice(0, at - 1) + text.slice(at) } });
const dies = (rs: Req[]) => { const p = spawnSync(bin, ["conform"], { input: JSON.stringify(rs), encoding: "utf8", maxBuffer: 1 << 30, timeout: 60_000, killSignal: "SIGKILL" }); if (p.error) throw p.error; return p.status !== 0 || p.stderr?.includes("panicked at") ? (p.signal ?? "") + " " + (p.stderr ?? "").split("\n").filter(l => l && !l.startsWith("note:")).slice(0, 2).join(" ") : ""; };
const bad: string[] = [];
const find = (rs: Req[]) => { const why = dies(rs); if (!why || bad.length >= 10) return; if (rs.length === 1) { bad.push(`${rs[0].id}: ${why}`); return; } const mid = rs.length >> 1; find(rs.slice(0, mid)); find(rs.slice(mid)); };
for (let i = 0; i < cuts.length; i += 500) find(cuts.slice(i, i + 500));
for (const b of bad) console.log(b);
console.log(`${cuts.length} cut programs from ${picked.length}: ${bad.length ? `the compiler dies on ${bad.length}${bad.length >= 10 ? " or more" : ""}` : "the compiler answers each"}`);
process.exit(bad.length ? 1 : 0);
