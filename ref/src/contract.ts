// MO-9: what an importer of a native package depends on, export by export. The crate's `packages::ContractRows`:
// an export's signature row, the `.d.ts` statements that declare it, and the rows those name, followed through the
// package's own declaration files. Keys: an entry export's name, else `<file relative to the entry>#<name>`.
import { createHash } from "node:crypto";
import { signatureRows } from "./signature.ts";
import { joinPath } from "./modules.ts";
import { parseDeclarations } from "./parse.ts";

/** The contract rows' version, `rows` in `.rx.json`: 2 holds the TypeScript declarations; 3 (2026-12-17) a target's
 *  `declarations`, the rows of each installed JS module's declaration it was checked against. */
export const CONTRACT_ROWS = 3;

type TsFile = { decls: Map<string, string[]>; exported: Set<string>; stars: string[] };
const ident = (c: string) => /[\p{L}\p{N}_$]/u.test(c);

/** Top-level statements: a `;` outside brackets, or a line end after a closing `}`. Comments dropped, white space collapsed. */
function statements(src: string): string[] {
  const cs = [...src], out: string[] = []; let cur = "", depth = 0, i = 0;
  const end = () => { const t = cur.split(/\s+/u).filter(Boolean).join(" "); if (t && t !== ";") out.push(t); cur = ""; };
  while (i < cs.length) {
    const c = cs[i];
    if (c === "/" && cs[i + 1] === "/") { while (i < cs.length && cs[i] !== "\n") i++; continue; }
    if (c === "/" && cs[i + 1] === "*") { i += 2; while (i < cs.length && !(cs[i] === "*" && cs[i + 1] === "/")) i++; i += 2; cur += " "; continue; }
    if (c === '"' || c === "'" || c === "`") {
      cur += c; i++;
      while (i < cs.length && cs[i] !== c) { if (cs[i] === "\\" && i + 1 < cs.length) { cur += cs[i]; i++; } cur += cs[i]; i++; }
      if (i < cs.length) cur += c;
      i++; continue;
    }
    if ("{([".includes(c)) depth++; else if ("})]".includes(c)) depth--;
    if (depth <= 0 && c === ";") { cur += c; end(); }
    else if (depth <= 0 && c === "\n" && cur.trimEnd().endsWith("}")) end();
    else cur += c;
    i++;
  }
  end();
  return out;
}
/** A statement as its row holds it: white space only where two words would otherwise run together, strings as written. */
function squeeze(s: string): string {
  const cs = [...s]; let out = "", i = 0, quote: string | undefined;
  while (i < cs.length) {
    const c = cs[i];
    if (quote !== undefined) {
      out += c;
      if (c === "\\" && i + 1 < cs.length) { out += cs[i + 1]; i += 2; continue; }
      if (c === quote) quote = undefined;
    } else if (/\s/u.test(c)) {
      let j = i; while (j < cs.length && /\s/u.test(cs[j])) j++;
      if (out && ident(out[out.length - 1]) && j < cs.length && ident(cs[j])) out += " ";
      i = j - 1;
    } else {
      if (c === '"' || c === "'" || c === "`") quote = c;
      out += c;
    }
    i++;
  }
  return out;
}
function quoted(s: string): string | undefined {
  s = s.trim().replace(/;+$/, "").trim();
  const q = s[0];
  return (q === '"' || q === "'") && s.length > 1 && s.endsWith(q) ? s.slice(1, -1) : undefined;
}
function nameList(s: string): [string, string][] {
  return s.split(",").flatMap(x => {
    x = x.trim(); if (x.startsWith("type ")) x = x.slice(5).trim();
    if (!x) return [];
    const k = x.indexOf(" as ");
    return [k < 0 ? [x, x] : [x.slice(0, k).trim(), x.slice(k + 4).trim()]];
  });
}
function parseTs(src: string): TsFile {
  const f: TsFile = { decls: new Map(), exported: new Set(), stars: [] };
  const add = (name: string, text: string, exported: boolean) => {
    if (name.startsWith("__rx")) return;
    if (exported) f.exported.add(name);
    f.decls.set(name, [...f.decls.get(name) ?? [], text]);
  };
  for (const st of statements(src)) {
    if (st.startsWith("import ")) {
      let rest = st.slice(7); if (rest.startsWith("type ")) rest = rest.slice(5);
      const k = rest.lastIndexOf(" from "); if (k < 0) continue;
      const what = rest.slice(0, k), spec = quoted(rest.slice(k + 6)); if (spec === undefined) continue;
      const a = what.indexOf("{"), b = what.lastIndexOf("}");
      const [head, list] = a >= 0 && b >= 0 && a < b ? [what.slice(0, a), what.slice(a + 1, b)] : [what, ""];
      for (const [x, y] of nameList(list)) add(y, `@import ${spec}#${x}`, false);
      for (const part of head.split(",").map(p => p.trim()).filter(Boolean)) {
        if (part.startsWith("* as ")) add(part.slice(5).trim(), `@import ${spec}#*`, false); else add(part, `@import ${spec}#default`, false);
      }
      continue;
    }
    const exported = st.startsWith("export ");
    const rest = exported ? st.slice(7) : st;
    if (exported) {
      const r = rest.startsWith("type ") && rest.slice(5).startsWith("{") ? rest.slice(5) : rest;
      if (r.startsWith("{")) {
        const close = r.indexOf("}"); if (close < 0) continue;
        const tail = r.slice(close + 1).trim(), spec = tail.startsWith("from ") ? quoted(tail.slice(5)) : undefined;
        for (const [x, y] of nameList(r.slice(1, close))) add(y, spec !== undefined ? `@export ${spec}#${x}` : `@export ${x}`, true);
        continue;
      }
      if (rest.startsWith("* ")) {
        const r2 = rest.slice(2), k = r2.lastIndexOf("from "); if (k < 0) continue;
        const spec = quoted(r2.slice(k + 5)); if (spec === undefined) continue;
        const what = r2.slice(0, k).trim();
        if (what.startsWith("as ")) add(what.slice(3).trim(), `@export ${spec}#*`, true); else f.stars.push(spec);
        continue;
      }
      if (rest.startsWith("default ") || rest.startsWith("= ")) continue;
    }
    const words = rest.split(" "); let i = 0;
    while (["declare", "abstract", "async"].includes(words[i])) i++;
    let kw = words[i++] ?? "";
    if (kw === "const" && words[i] === "enum") kw = words[i++];
    if (!["type", "interface", "function", "const", "let", "var", "class", "enum", "namespace", "module"].includes(kw)) continue;
    const w = words[i] ?? ""; let n = ""; for (const c of w) { if (!ident(c)) break; n += c; }
    if (n) add(n, squeeze(st), exported);
  }
  return f;
}
const words = (t: string) => t.split(/[^\p{L}\p{N}_$]+/u).filter(Boolean);
const digest = (t: string) => createHash("sha256").update(t).digest("hex");

export class ContractRows {
  private sig: Map<string, string>; private entry: string; private files = new Map<string, TsFile | undefined>();
  private read: (p: string) => string | undefined;
  constructor(file: string, signature: string, read: (p: string) => string | undefined) {
    this.read = read; this.sig = signatureRows(signature); this.entry = (file.endsWith(".d.rx") ? file.slice(0, -5) : file) + ".d.ts";
  }
  private file(p: string): TsFile | undefined {
    if (!this.files.has(p)) { const s = this.read(p); this.files.set(p, s === undefined ? undefined : parseTs(s)); }
    return this.files.get(p);
  }
  private resolve(from: string, spec: string): string | undefined {
    if (!spec.startsWith("./") && !spec.startsWith("../")) return undefined;
    const base = joinPath(from, spec);
    const x = [".d.ts", ".js", ".mjs", ".cjs", ".jsx", ".ts", ".rx"].find(x => base.endsWith(x));
    const stem = x ? base.slice(0, -x.length) : base;
    return [stem + ".d.ts", stem + "/index.d.ts"].find(c => this.read(c) !== undefined);
  }
  private dir() { const k = this.entry.lastIndexOf("/"); return k < 0 ? "" : this.entry.slice(0, k); }
  private key(file: string, name: string): string {
    if (file === this.entry && (this.sig.has(name) || this.file(file)?.exported.has(name))) return name;
    const a = this.dir().split("/"), b = file.split("/");
    let common = 0; while (common < a.length && common < b.length && a[common] === b[common]) common++;
    const rel = [...a.slice(common).map(() => ".."), ...b.slice(common)].join("/");
    return (file === this.entry ? "" : rel) + "#" + name;
  }
  private pieces(file: string, name: string, seen: Set<string>): [string, string][] {
    if (seen.has(file)) return []; seen.add(file);
    const f = this.file(file); if (!f) return [];
    const d = f.decls.get(name); if (d) return d.map(s => [file, s]);
    const out: [string, string][] = [];
    for (const spec of f.stars) {
      const next = this.resolve(file, spec);
      if (next !== undefined) out.push(...this.pieces(next, name, seen)); else out.push([file, `@export * from ${spec}`]);
    }
    return out;
  }
  /** A key's text and the keys it names. */
  row(key: string): [string, string[]] | undefined {
    let file = this.entry, name = key, sig: string | undefined;
    if (key.includes("#")) { const rel = key.slice(0, key.indexOf("#")); name = key.slice(key.indexOf("#") + 1); if (rel) file = joinPath(this.dir() + "/_", rel); }
    else sig = this.sig.get(key);
    const pieces = this.pieces(file, name, new Set());
    if (sig === undefined && !pieces.length) return undefined;
    let text = sig ?? "";
    const next = sig === undefined ? [] : words(sig).filter(w => this.sig.has(w));
    if (pieces.length) {
      text += "ts\n";
      for (const [from, st] of pieces) {
        text += st + "\n";
        const f = this.file(from);
        const link = st.startsWith("@import ") ? st.slice(8) : st.startsWith("@export ") ? st.slice(8) : undefined;
        if (link !== undefined) {
          const k = link.lastIndexOf("#");
          if (k >= 0 && !link.startsWith("* from ")) {
            const spec = link.slice(0, k), a = link.slice(k + 1), target = this.resolve(from, spec);
            if (target !== undefined && a !== "*" && a !== "default") next.push(this.key(target, a));
            continue;
          }
        }
        for (const w of words(st)) if (w !== name && f?.decls.has(w)) next.push(this.key(from, w));
      }
    }
    return [text, next];
  }
  digest(key: string): string | undefined { const r = this.row(key); return r && digest(r[0]); }
}

/** MO-9, contract rows 3 (2026-12-17): a JS module's declaration as a package was checked against, row by row — each
 *  export's text up to the next row (comments dropped, white space collapsed), closed over the declared names it
 *  mentions. The crate's `packages::DeclarationRows`. The JS behind it stays trusted; its claims are what is compared.
 *  Throws (a ParseError) when the text is no declaration file. */
export class DeclarationRows {
  private rows = new Map<string, string>();
  constructor(text: string) {
    const decls = parseDeclarations(text);
    const lines = text.split("\n"); if (lines.at(-1) === "") lines.pop();
    for (let i = 0; i < lines.length; i++) if (lines[i].endsWith("\r")) lines[i] = lines[i].slice(0, -1);
    decls.forEach((d, i) => {
      const from = Math.min(Math.max(d.line - 1, 0), lines.length);
      const to = Math.min(Math.max(i + 1 < decls.length ? decls[i + 1].line - 1 : lines.length, from), lines.length);
      const row = statements(lines.slice(from, to).join("\n")).map(squeeze).join("\n");
      const had = this.rows.get(d.name);
      this.rows.set(d.name, had ? had + "\n" + row : row);
    });
  }
  /** The rows a package checked against this declaration depends on, by name, closed over the rows they name. */
  used(names: Iterable<string>): Record<string, string> {
    const todo = [...names], out: Record<string, string> = {};
    while (todo.length) {
      const name = todo.pop()!;
      if (Object.hasOwn(out, name)) continue;
      const text = this.rows.get(name); if (text === undefined) continue;
      out[name] = digest(text);
      for (const w of words(text)) if (w !== name && this.rows.has(w) && !Object.hasOwn(out, w)) todo.push(w);
    }
    return out;
  }
  digest(name: string): string | undefined { const t = this.rows.get(name); return t === undefined ? undefined : digest(t); }
}
