// The appliers of a printed spelling (compiler/test/pasted.mjs's, 2026-12-03; shared since 2026-12-04 with
// compiler/test/corpus.mjs, the property over the declaration corpus): each takes a message (`m.code`, `m.msg`, `m.file`,
// `m.line`) and a project's folder, and applies the spelling the message prints — the text in its backticks, in the file
// it names — or throws where the message prints none of that kind. Nothing here writes a spelling of its own.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

/** The message's spellings: the text in each pair of backticks, in order. */
export const ticks = msg => [...msg.matchAll(/`([^`]+)`/g)].map(m => m[1]);
export function appliers({ repo, ws }) {
  const read = (d, f) => readFileSync(path.join(d, f), "utf8");
  const write = (d, f, s) => { mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); writeFileSync(path.join(d, f), s); };
  const append = (d, f, line) => write(d, f, (existsSync(path.join(d, f)) ? read(d, f) : "") + line + "\n");
  const lines = (d, f = "main.rx") => read(d, f).split("\n");
  const setLines = (d, xs, f = "main.rx") => write(d, f, xs.join("\n"));
  const declareJs = path.join(repo, "tooling/rx-language-server/bin/declare.js");
  /** The file a message names for a spelling: the last `in <file>.d.rx` (a row's), or the one after `written in`. */
  const named = (msg, re) => { const all = [...msg.matchAll(re)].map(m => m[1].replace(/[,.;:)]+$/, "")); if (!all.length) throw new Error(`no file named (${re})`); return all.at(-1); };
  const ROWFILE = /\b(?:written )?in ((?:\.\/|rx-types\/)[^\s`,;()]+?\.d\.rx)\b/g;
  const tick = (msg, re, what) => { const t = ticks(msg).find(x => re.test(x)); if (!t) throw new Error(`no ${what} in its backticks`); return t; };
  const APPLY = {
    /** `import pure { a as b } from "m"` / `import pure X from "m"`: in place of the name in the import that names it */
    import(m, d) {
      const t = tick(m.msg, /^import pure /, "`import pure …`"), from = /from ("[^"]+")$/.exec(t)[1], def = /^import pure ([\w$]+) from /.exec(t)?.[1];
      const spec = def ? undefined : /^import pure \{ (.+) \} from /.exec(t)[1], alias = def ?? spec.split(" as ").pop();
      const f = m.file, xs = lines(d, f), at = xs.findIndex(l => !l.startsWith("import pure") && l.startsWith("import ") && l.endsWith(` from ${from}`) && new RegExp(`(^import |[{,]\\s*)(?:[\\w$]+ as )?${alias}\\b`).test(l));
      if (at < 0) throw new Error(`no import of ${alias} from ${from}`);
      // (a default beside named exports, `import dayjs, { Dayjs } from "dayjs"`: the default goes pure, the named stay)
      if (def) { const named = /^import\s+[\w$]+\s*,\s*(\{[^}]*\})\s*from /.exec(xs[at])?.[1]; xs.splice(at, 1, t, ...(named ? [`import ${named} from ${from}`] : [])); }
      else {
        const names = /\{(.*)\}/.exec(xs[at])[1].split(",").map(x => x.trim()).filter(x => x && x.split(" as ").pop() !== alias);
        const pure = xs.findIndex(l => l.startsWith("import pure {") && l.endsWith(` from ${from}`));
        if (pure >= 0) xs[pure] = xs[pure].replace(/\s*\}/, `, ${spec} }`);
        if (names.length) xs[at] = `import { ${names.join(", ")} } from ${from}`; else xs.splice(at, 1);
        if (pure < 0) xs.splice(Math.max(0, at), 0, t);
      }
      setLines(d, xs, f);
    },
    /** `extend …` in rx-types/<spec>.d.rx: a row added over the draft */
    extend(m, d) { append(d, named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), tick(m.msg, /^extend (?!.*\binstantiates$)/, "`extend …` row")); },
    "extend-instantiates"(m, d) { append(d, named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), tick(m.msg, /^extend .*\binstantiates$/, "`extend … instantiates` row")); },
    /** a word put in the `extend` row the project's declaration has already (`extend pure fn f`, `… instantiates`) */
    "extend-word"(m, d) {
      const f = named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), inst = ticks(m.msg).find(x => /^extend .*\(…\) instantiates$/.test(x)), pure = ticks(m.msg).find(x => /^extend pure (?:fn|class) [\w$.]+$/.test(x));
      const t = inst ?? pure; if (!t) throw new Error("no word for the `extend` row in its backticks");
      const [, kind, name] = /^extend (?:pure )?(fn|class) ([\w$.]+)/.exec(t), xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")}\\b`).test(l));
      if (k < 0) throw new Error(`${f} has no \`extend ${kind} ${name}\` row`);
      xs[k] = inst ? `${xs[k]} instantiates` : xs[k].replace(/^extend /, "extend pure "); setLines(d, xs, f);
    },
    /** `(cb: handler)` after `extend fn name`, in the project's `extend` row: its parameters' words, written there */
    /** re-check 15 (C2): "replace its `extend` row in rx-types/<f>.d.rx with `<row>`" — the export's one row, merged */
    "extend-replace"(m, d) {
      const x = /replace its `extend` row in (rx-types\/[^\s`]+?\.d\.rx) with `([^`]+)`/.exec(m.msg); if (!x) throw new Error("no `replace its extend row … with` printed");
      const [, f, row] = x, [, kind, name] = /^extend (?:(?:pure|reads|server) )*(fn|class|component) ([\w$.]+)/.exec(row) ?? [];
      if (!kind) throw new Error(`not an extend row: ${row}`);
      const xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^extend (?:(?:pure|reads|server) )*${kind} ${name.replace(/[.$]/g, "\\$&")}(?![\\w$.])`).test(l));
      if (k < 0) throw new Error(`${f} has no \`extend ${kind} ${name}\` row`);
      xs[k] = row; setLines(d, xs, f);
    },
    "extend-params"(m, d) {
      const p = tick(m.msg, /^\(.*\)$/, "`(… : handler)`"), [, kind, name] = /\(…\)` after `extend (fn|class) ([\w$.]+)`|`\(.*\)` after `extend (fn|class) ([\w$.]+)`/.exec(m.msg)?.slice(2) ?? [];
      const f = named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), xs = lines(d, f);
      if (!kind) throw new Error("no `after extend …` row named");
      const k = xs.findIndex(l => new RegExp(`^extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")}(?![\\w$(])`).test(l));
      if (k < 0) throw new Error(`${f} has no \`extend ${kind} ${name}\` row without parameters`);
      xs[k] = xs[k].replace(new RegExp(`^(extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")})`), `$1${p}`); setLines(d, xs, f);
    },
    /** `export class C(…) … instantiates` (R9-1): the row in <file>, ended with the word */
    "row-instantiates"(m, d) {
      const t = tick(m.msg, /^export (?:(?:server|client) )?(?:fn|class) [\w$.]+\(…\) … instantiates$/, "`export … (…) … instantiates`"), [, side = "", kind, name] = /^export ((?:server|client) )?(fn|class) ([\w$.]+)/.exec(t), f = named(m.msg, ROWFILE);
      const xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^export ${side}(?:pure |reads )?${kind} ${name.replace(/[.$]/g, "\\$&")}\\b`).test(l));
      if (k < 0) throw new Error(`${f} has no row \`export ${kind} ${name}\``);
      xs[k] = `${xs[k]} instantiates`; setLines(d, xs, f);
    },
    /** R9-3: the helper that makes the closure a closure answers — its module, its rows, its import — bound for each value a
     *  closure of that shape reads (`() => { let t = x; return () => { x := t } }`), and its name written where the closure is */
    helper(m, d) {
      const js = tick(m.msg, /^export const [\w$]+ = /, "helper"), name = /^export const ([\w$]+)/.exec(js)[1];
      const row = tick(m.msg, new RegExp(`^export pure fn ${name}<`), "helper's row"), dts = tick(m.msg, new RegExp(`^export declare const ${name}:`), "helper's .d.ts"), imp = tick(m.msg, new RegExp(`^import \\{ ${name} \\}`), "helper's import"), bind = tick(m.msg, new RegExp(`^[\\w$]+ = ${name}\\(x, `), "the binding");
      const base = /from "(\.\/[^"]+)\.js"$/.exec(imp)[1];
      write(d, `${base}.js`, js + "\n"); write(d, `${base}.d.rx`, row + "\n"); write(d, `${base}.d.ts`, dts + "\n");
      let src = read(d, m.file), k = 0; const binds = [];
      // (the statement that holds the first closure: the bindings go before it, at its indentation)
      const first = src.search(/\(\) => \{ let ([\w$]+) = ([\w$]+); return \(\) => \{ \2 := \1 \} \}/); if (first < 0) throw new Error("no closure of the shape the message names");
      let stmt = src.slice(0, first).split("\n").length - 1; const ls0 = src.split("\n"); while (stmt > 0 && /^(\s*)/.exec(ls0[stmt])[1].length > 2) stmt--;
      src = src.replace(/\(\) => \{ let ([\w$]+) = ([\w$]+); return \(\) => \{ \2 := \1 \} \}/g, (_, t, x) => { const u = `${bind.split(" = ")[0]}${k++ || ""}`; binds.push(bind.replace(/^[\w$]+/, u).replaceAll("x", x)); return u; });
      if (!binds.length) throw new Error("no closure of the shape the message names");
      const xs = src.split("\n"), pad = /^(\s*)/.exec(xs[stmt])[1], last = xs.map(l => /^import /.test(l)).lastIndexOf(true);
      xs.splice(stmt, 0, ...binds.map(b => `${pad}${b}`)); xs.splice(last + 1, 0, imp);
      write(d, m.file, xs.join("\n"));
    },
    /** `export pure fn name` written in <file>: the row's own word changed where it is */
    row(m, d) {
      const t = tick(m.msg, /^export (?:(?:server|client) )?pure (?:fn|class) [\w$.]+$/, "`export pure fn …`"), [, side = "", kind, name] = /^export ((?:server|client) )?pure (fn|class) ([\w$.]+)$/.exec(t), f = named(m.msg, ROWFILE);
      const src = read(d, f), re = new RegExp(`^export ${side}(${kind}) ${name.replace(/[.$]/g, "\\$&")}\\b`, "m");
      if (!re.test(src)) throw new Error(`${f} has no row \`export ${side}${kind} ${name}\``);
      write(d, f, src.replace(re, `export ${side}pure $1 ${name}`));
    },
    /** `npx rx-declare <module> --out <file>`, as printed; where it cannot draft, what it says is the next message */
    command(m, d, st) {
      const [, spec, out] = /^npx rx-declare (\S+) --out (\S+)$/.exec(tick(m.msg, /^npx rx-declare /, "`npx rx-declare …` command"));
      const r = spawnSync(process.execPath, [declareJs, spec, "--out", out], { cwd: d, encoding: "utf8" });
      st.declared = { status: r.status, stderr: r.stderr, out };
    },
    /** what rx-declare said where it could not draft: the rows it prints, written by hand in the file it names */
    hand(m, d, st) {
      const said = st.declared?.stderr ?? ""; if (!st.declared || st.declared.status === 0) throw new Error("rx-declare drafted: no rows to write by hand");
      const f = named(said, /write (\S+?\.d\.rx) by hand/g), rows = ticks(said).filter(x => /^export (?:fn|class) [\w$]+\(/.test(x));
      if (!rows.length) throw new Error(`rx-declare printed no rows: ${said}`);
      write(d, f, rows.join("\n") + "\n");
      return "keep";   // (the step is the command's: no message of the program's is pasted)
    },
    /** `name: handler T` (a parameter, a field, an index signature `[key: string]`) in the row, in <file>: the word put there */
    member(m, d) {
      // (2026-12-04: "write `handler` after `onIdle?:` in the record of options, in f's row, in <file>" — the place, as the
      // row writes it: inside that parameter of that row, whatever the row's layout)
      const place = /write `handler` after `([^`]+)` in (?:the record of ([\w$]+), in )?([\w$.]+)'s row/.exec(m.msg);
      if (place) {
        const [, head, pn, fn] = place, f = named(m.msg, ROWFILE), src = read(d, f), esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const row = new RegExp(`^export (?:pure |reads )?(?:server |client )?(?:fn|class|component) ${esc(fn)}\\b`, "m").exec(src); if (!row) throw new Error(`${f} has no row of ${fn}`);
        let i = row.index + row[0].length, depth = 0;
        for (; i < src.length; i++) { const c = src[i]; if (c === "<") depth++; else if (c === ">" && src[i - 1] !== "=") depth--; else if (c === "(" && depth === 0) break; }
        let j = i + 1; for (let k = 1; j < src.length && k; j++) { const c = src[j]; if ("([{".includes(c)) k++; else if (")]}".includes(c)) k--; if (!k) break; }
        // the parameter that holds it: from its name (`ref opts`, `__0?`) to the next comma at its depth
        let lo = i + 1, hi = j;
        if (pn) {
          const at = new RegExp(`(^|[\\s(,])(?:ref |draft )?(?:\\.\\.\\.)?${esc(pn)}\\??\\s*:`).exec(src.slice(i + 1, j)); if (!at) throw new Error(`${fn}'s row has no parameter ${pn}`);
          lo = i + 1 + at.index; let k = 0; for (hi = lo; hi < j; hi++) { const c = src[hi]; if ("([{<".includes(c)) k++; else if (")]}".includes(c) || (c === ">" && src[hi - 1] !== "=")) k--; else if (c === "," && k === 0 && hi > lo + at[0].length) break; }
        }
        const re = new RegExp(`(^|[\\s{;,(])(${esc(head)})\\s*`), hit = re.exec(src.slice(lo, hi)); if (!hit) throw new Error(`${fn}'s row has no \`${head}\` there`);
        const ins = lo + hit.index + hit[0].length;
        write(d, f, `${src.slice(0, ins)}${/\s$/.test(hit[0]) ? "" : " "}handler ${src.slice(ins)}`.replace(/handler  +/, "handler "));
        return;
      }
      const t = tick(m.msg, /^(?:\[[^\]]*\]|[\w$]+\??): handler /, "`… : handler …`"), f = named(m.msg, ROWFILE), was = t.replace(/: handler /, ": ");
      const src = read(d, f); if (!src.includes(was)) throw new Error(`${f} has no \`${was}\``);
      write(d, f, src.replace(was, t));
    },
    /** `callback: handler (…) => …`, before `...args` in the row, in <file>: a parameter written at its place */
    before(m, d) {
      const t = tick(m.msg, /(?:^|, )callback: handler /, "`callback: handler …`"), at = /before `([^`]+)` in /.exec(m.msg)?.[1], f = named(m.msg, ROWFILE);
      const fn = /before `[^`]+` in ([\w$.]+)'s row/.exec(m.msg)?.[1]; if (!at || !fn) throw new Error("no `before …` place in a row");
      const xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^export (?:pure |reads )?(?:fn|class) ${fn.replace(/[.$]/g, "\\$&")}[<(]`).test(l) && l.includes(`${at}:`));
      if (k < 0) throw new Error(`${f} has no row of ${fn} with ${at}`);
      xs[k] = xs[k].replace(`${at}:`, `${t}, ${at}:`); setLines(d, xs, f);
    },
    /** the factory a `new` the language does not make is written in: the module, its row, the import, the call */
    /** 10 SV-7f (2026-12-02): the platform's name from std — the import it prints, after the module's last import */
    std(m, d) {
      const imp = tick(m.msg, /^import \{ [\w$]+ \} from "@reactivescript\/std\/platform"$/, "std's import");
      const xs = lines(d, m.file), last = xs.map(l => /^import /.test(l)).lastIndexOf(true); xs.splice(last + 1, 0, imp); setLines(d, xs, m.file);
    },
    factory(m, d) {
      const js = tick(m.msg, /^export const [\w$]+ = /, "factory"), mk = /^export const ([\w$]+)/.exec(js)[1];
      const row = tick(m.msg, new RegExp(`^export fn ${mk}\\(`), "factory's row"), imp = tick(m.msg, new RegExp(`^import \\{ ${mk} \\}`), "factory's import");
      const jsFile = named(m.msg, /in (\.\/[^\s`,;()]+?\.js)\b/g), rowFile = named(m.msg, ROWFILE), [, cls] = /^new ([\w$.]+)\(…\)/.exec(m.msg);
      append(d, jsFile, js); append(d, rowFile, row);
      const xs = lines(d, m.file), last = xs.map(l => /^import /.test(l)).lastIndexOf(true); xs.splice(last + 1, 0, imp);
      setLines(d, xs.map(l => l.replaceAll(`new ${cls}(`, `${mk}(`)), m.file);
    },
    /** ST-1, R10-1 (2026-12-05): a property set JavaScript's way — the helper's module and its `.d.ts` (each in the file the
     *  message names), its import, and the write the message is about (`video.volume := …`, on its line) replaced by the
     *  call it prints */
    setter(m, d) {
      const js = tick(m.msg, /^export const set[\w$]* = \(/, "setter"), fn = /^export const ([\w$]+)/.exec(js)[1];
      const dts = tick(m.msg, new RegExp(`^export declare function ${fn}\\(`), "setter's .d.ts"), imp = tick(m.msg, new RegExp(`^import \\{ ${fn} \\} from `), "setter's import"), call = tick(m.msg, new RegExp(`^${fn}\\(`), "the call");
      const jsFile = named(m.msg, /in (\.\/[^\s`,;()]+?\.js)\b/g), dtsFile = named(m.msg, /in (\.\/[^\s`,;()]+?\.d\.ts)\b/g);
      if (!existsSync(path.join(d, jsFile)) || !read(d, jsFile).includes(`export const ${fn} =`)) append(d, jsFile, js);
      if (!existsSync(path.join(d, dtsFile)) || !read(d, dtsFile).includes(`function ${fn}(`)) append(d, dtsFile, dts);
      // (the write is the message's head, `a.b := …:`, or — a local's, an effect's input's — the helper's own path, `o.volume`,
      // on the first argument of its call)
      const jpath = /\) => \{ o((?:\.[\w$]+)+) = v \}/.exec(js)?.[1], first = /^[\w$]+\(([\w$]+)/.exec(call)?.[1];
      replaceWrite(m, d, call, jpath && first ? `${first}${jpath}` : undefined);
      const xs = lines(d, m.file);
      if (!xs.some(l => l === imp)) { const last = xs.map(l => /^import /.test(l)).lastIndexOf(true); xs.splice(last + 1, 0, imp); setLines(d, xs, m.file); }
    },
    /** ST-1, R10-1: the write the message is about replaced by the whole write it prints (`user := { ...user, name: v }`) */
    whole(m, d) {
      const name = /^([\w$]+)[.[]/.exec(m.msg)?.[1]; if (!name) throw new Error("no write named");
      replaceWrite(m, d, tick(m.msg, new RegExp(`^${name.replace(/\$/g, "\\$")} := `), "whole write"));
    },
    /** 06 ST-2d (Simplify S1): "write `new` in place of `old` (line n)" — the first `old` from line n on, as a whole
     *  expression (not inside a longer name), replaced by `new` */
    copy(m, d) {
      const x = /write `([^`]+)` in place of `([^`]+)` \(line (\d+)\)/.exec(m.msg); if (!x) throw new Error("no `… in place of …` printed");
      const [, by, was, ln] = x, src = read(d, m.file), from = src.split("\n").slice(0, Number(ln) - 1).join("\n").length + (Number(ln) > 1 ? 1 : 0);
      const word = c => c !== undefined && /[\w$.]/.test(c);
      let at = src.indexOf(was, from); while (at >= 0 && (word(src[at - 1]) || word(src[at + was.length]) && /[\w$]$/.test(was))) at = src.indexOf(was, at + 1);
      if (at < 0) throw new Error(`no \`${was}\` from line ${ln}`);
      write(d, m.file, src.slice(0, at) + by + src.slice(at + was.length));
    },
    /** INSTANTIATION_NOT_BOUND (re-check 10's B): `x = f(…)` — the call, bound to the name the spelling gives where the
     *  component is made (before the statement it is in), and read by that name where it was */
    bind(m, d) {
      const t = tick(m.msg, /^[\w$]+ = (new )?[\w$.]+\(…\)$/, "`x = f(…)`"), [, name, nw = "", fn] = /^([\w$]+) = (new )?([\w$.]+)\(…\)$/.exec(t);
      const xs = lines(d, m.file), l = xs[m.line - 1] ?? "", at = l.indexOf(`${nw}${fn}(`);
      if (at < 0) throw new Error(`line ${m.line} has no \`${nw}${fn}(\``);
      const end = callEnd(l, at + nw.length + fn.length);
      const call = l.slice(at, end), pad = /^(\s*)/.exec(l)[1];
      xs[m.line - 1] = l.slice(0, at) + name + l.slice(end);
      xs.splice(m.line - 1, 0, `${pad}${name} = ${call}`);
      setLines(d, xs, m.file);
    },
    /** SNAPSHOT_ARGUMENT (re-check 10's B): "pass peek(…)" — the argument that reads the value it names, given its snapshot */
    peek(m, d) {
      if (!/pass peek\(…\)/.test(m.msg)) throw new Error("no `peek(…)` to pass");
      const [, fn, reads] = /^([\w$.]+)\(…\): the argument for value parameter [\w$]+ reads ([\w$]+)/.exec(m.msg) ?? [];
      if (!fn) throw new Error("no argument named");
      const xs = lines(d, m.file), l = xs[m.line - 1] ?? "", at = l.search(new RegExp(`(new )?${fn.replace(/[.$]/g, "\\$&")}\\(`));
      if (at < 0) throw new Error(`line ${m.line} has no call of ${fn}`);
      const open = l.indexOf("(", at), end = callEnd(l, open);
      const args = splitArgs(l.slice(open + 1, end - 1)), k = args.findIndex(a => new RegExp(`(^|[^\\w$.])${reads}(?![\\w$])`).test(a.text));
      if (k < 0) throw new Error(`no argument of ${fn} reads ${reads}`);
      const a = args[k], from = open + 1 + a.start, to = open + 1 + a.end;
      xs[m.line - 1] = `${l.slice(0, from)}peek(${l.slice(from, to)})${l.slice(to)}`;
      setLines(d, xs, m.file);
    },
  };
  /** Where a call that opens at `open` (its `(`, or the name before it) ends: after its `)`. */
  function callEnd(l, from) {
    let i = l.indexOf("(", from), depth = 0, q = null;
    for (; i < l.length; i++) { const c = l[i]; if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; } if (c === '"' || c === "'" || c === "`") q = c; else if ("([{".includes(c)) depth++; else if (")]}".includes(c)) { depth--; if (!depth) return i + 1; } }
    throw new Error("the call does not end on its line");
  }
  /** The arguments of a call's text (inside its parentheses), each with where it is. */
  function splitArgs(text) {
    const out = []; let depth = 0, q = null, start = 0;
    for (let i = 0; i <= text.length; i++) { const c = text[i]; if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; } if (c === '"' || c === "'" || c === "`") q = c; else if (c && "([{".includes(c)) depth++; else if (c && ")]}".includes(c)) depth--; else if ((c === "," && !depth) || i === text.length) { const raw = text.slice(start, i), lead = raw.length - raw.trimStart().length; out.push({ text: raw.trim(), start: start + lead, end: start + lead + raw.trim().length }); start = i + 1; } }
    return out;
  }
  /** The write a message begins with (`a.b := …:`), on the message's line: the statement, up to where its value ends
   *  (`;`, a closing brace or the line's end at its own depth), replaced by `by`. */
  function replaceWrite(m, d, by, at0) {
    const head = /^((?:[\w$]+)(?:\.[\w$]+|\[[^\]]*\])+) := …:/.exec(m.msg)?.[1] ?? at0; if (!head) throw new Error("no path write named");
    const xs = lines(d, m.file), l = xs[m.line - 1] ?? "", at = l.indexOf(`${head} := `);
    if (at < 0) throw new Error(`line ${m.line} has no \`${head} := \``);
    let i = at + head.length + 4, depth = 0, q = null;
    for (; i < l.length; i++) {
      const c = l[i];
      if (q) { if (c === "\\") i++; else if (c === q) q = null; continue; }
      if (c === '"' || c === "'" || c === "`") q = c;
      else if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (!depth) break; depth--; }
      else if (c === ";" && !depth) break;
    }
    xs[m.line - 1] = l.slice(0, at) + by + l.slice(i).replace(/^(?=\})/, " ");
    setLines(d, xs, m.file);
  }

  return { APPLY, read, write, append, lines, setLines, named, tick };
}
