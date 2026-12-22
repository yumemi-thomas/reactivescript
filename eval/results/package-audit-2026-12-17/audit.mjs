import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { loadModules } from "../../../ref/src/modules.ts";
import { checkModules } from "../../../ref/src/check.ts";
import { readDisk } from "../../../ref/disk.ts";
const root = process.cwd(),
  bin = root + "/compiler/target/release/rxc",
  dir = import.meta.dirname;
const w = fs.mkdtempSync(root + "/ports/.audit-"),
  nm = w + "/node_modules/";
console.log(w);
const read = (f) => fs.readFileSync(f, "utf8"),
  write = (f, s) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, s);
  };
const copy = (a, b) => fs.cpSync(a, b, { recursive: true });
function run(...args) {
  const r = spawnSync(bin, args, {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
    timeout: 60000,
  });
  if (r.error || (r.status && !r.stdout.startsWith("{")))
    throw Error([r.error, r.stderr, r.stdout].join(" ").slice(0, 1500));
  return r.stdout;
}
const ports = [
  ["kobalte", "Image, ImageFallback"],
  ["ui-sdk", "Accordion, AccordionItem, AccordionHeader"],
  ["formisch", "createForm, Form"],
  ["tanstack-solid-query", "useQueryClient, QueryClientProvider"],
  ["tanstack-solid-router", "useRouter, RouterContextProvider"],
  ["solid-primitives", "makeTimer", "timer"],
  ["tracker/packages/ui", "Pager"],
];
function install(src, name) {
  for (const f of ["package.json", "dist"])
    copy(src + "/" + f, nm + name + "/" + f);
}
function build(name, src, code, dependencies = {}) {
  const d = w + "/build/" + name;
  if (src) {
    for (const f of ["package.json", "src"]) copy(src + "/" + f, d + "/" + f);
  } else {
    write(
      d + "/package.json",
      JSON.stringify({
        name,
        type: "module",
        version: "1.0.0",
        files: ["dist"],
        dependencies,
        peerDependencies: { "@solidjs/web": "*" },
        exports: {
          ".": {
            reactivescript: "./dist/index.d.rx",
            types: "./dist/index.d.ts",
            browser: "./dist/browser/index.js",
            node: "./dist/server/index.js",
            default: "./dist/browser/index.js",
          },
        },
      }),
    );
    write(d + "/src/index.rx", code);
  }
  run("build", "--lib", d);
  install(d, name);
  return d;
}
build("@tracker/domain", "ports/tracker/packages/domain");
let barrel = "",
  deps = {};
for (const p of ports) {
  let [port, names, sub] = p,
    src = root + "/ports/" + port,
    name = JSON.parse(read(src + "/package.json")).name;
  if (port.startsWith("tracker")) src = build(name, src);
  else install(src, name);
  p.source = path.relative(w, src + "/src/" + (sub || "index") + ".rx");
  p.pkg = name + (sub ? "/" + sub : "");
  barrel += "export { " + names + ' } from "' + p.pkg + '"\n';
  deps[name] = "*";
}
build("audit-one", null, barrel, deps);
build(
  "audit-two",
  null,
  "export { " + ports.map((p) => p[1]).join(", ") + ' } from "audit-one"',
  { "audit-one": "*" },
);
const entry = w + "/main.rx",
  rows = [];
function probe(port, id, body, prefix = "") {
  const p = ports[port],
    results = {};
  for (const [key, from] of Object.entries({
    ...(p.extra ? { local: null } : {}),
    source: p.source,
    installed: p.pkg,
    one: p.extra ? "rx-one" : "audit-one",
    two: p.extra ? "rx-two" : "audit-two",
  })) {
    const code =
      (from ? "import { " + p[1] + ' } from "' + from + '"\n' : leaf + "\n") +
      prefix +
      "\nexport default component App() {\n" +
      body +
      "\n}";
    write(entry, code);
    const r = JSON.parse(run("check", "--json", entry));
    const codes = (ds) =>
      [...new Set(ds.map((d) => d.code))].sort().join(",") || "ok";
    let ref;
    try {
      ref = codes(checkModules(loadModules(entry, readDisk), false).diags);
    } catch (e) {
      ref = String(e).slice(0, 110);
    }
    const rust = codes(r.diagnostics || []);
    results[key] = rust === ref ? rust : rust + " /ref " + ref;
    if (key === "source" && rust.includes("PARSE"))
      console.log(r.diagnostics[0]);
  }
  rows.push({ port: p[0], id, body, prefix, results });
  console.log(id, [...new Set(Object.values(results))].join(" -> "));
}
probe(0, "image-alone", "<ImageFallback/>");
probe(0, "image-nested", "<Image><ImageFallback/></Image>");
probe(1, "header-alone", "<AccordionHeader/>");
probe(
  1,
  "header-nested",
  '<Accordion><AccordionItem value="a"><AccordionHeader/></AccordionItem></Accordion>',
);
probe(
  2,
  "form-click",
  "<button onClick={() => { createForm({}) }}>go</button>",
);
probe(2, "form-setup", "form = createForm({})\n<p/>");
for (const [i, f, P, attr] of [
  [3, "useQueryClient", "QueryClientProvider", "client"],
  [4, "useRouter", "RouterContextProvider", "router"],
]) {
  for (const call of [
    f,
    "[CAP][0]",
    "({hook:CAP}).hook",
    "(true ? CAP : CAP)",
  ].map((v) => v.replaceAll("CAP", f))) {
    probe(i, "missing-" + call, "v = " + call + "()\n<p/>");
  }
  probe(
    i,
    "provided-" + f,
    "<" +
      P +
      " " +
      attr +
      "={{}}>" +
      (i === 4 ? "{view () { <Child/> }}" : "<Child/>") +
      "</" +
      P +
      ">",
    "component Child() { v = " + f + "()\n<p/> }",
  );
}
const timer = "makeTimer(() => {}, 5, () => 1)";
probe(
  5,
  "timer-click",
  "<button onClick={() => { " + timer + " }}>go</button>",
);
probe(5, "timer-setup", "off = " + timer + "\n<p/>");
probe(5, "timer-effect", "effect () { " + timer + " }\n<p/>");
for (const rej of [false, true])
  probe(
    6,
    "pager-" + rej,
    "action go(page: number) " +
      (rej ? "rejects(Error) " : "") +
      "{ }\n<Pager page={1} pages={2} onGo={go}/>",
  );
const prefix =
  "export source kept: (() => number)[] := []\nexport action register(read: () => number) { kept := [...kept, read] }\n";
const leaf =
  prefix +
  `
export action relay(send: (read: () => number) => void, read: () => number) { send(read) }
export action boxed(o: { read: () => number }) { register(o.read) }
export action pair(o: { send: (read: () => number) => void; read: () => number }) { o.send(o.read) }
export action via(send: (read: () => number) => void, o: { read: () => number }) { send(o.read) }
export action pack(o: { send: (read: () => number) => void }, read: () => number) { o.send(read) }
export fn pass<T>(v: T): T => v
export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: () => void) { f() }
`;
const names =
  "register, kept, relay, boxed, pair, via, pack, pass, count, bump, invoke";
build("rx-leaf", null, leaf);
for (const [dep, name] of [
  ["rx-leaf", "rx-one"],
  ["rx-one", "rx-two"],
])
  build(name, null, "export { " + names + ' } from "' + dep + '"', {
    [dep]: "*",
  });
ports.push(
  Object.assign(["custom", names], {
    source: "./build/rx-leaf/src/index.rx",
    pkg: "rx-leaf",
    extra: true,
  }),
);
const cases = [
  "register(F)",
  "relay(register,F)",
  "boxed({read:F})",
  "pair({send:register,read:F})",
  "via(register,{read:F})",
  "pack({send:register},F)",
  "pass(register)(F)",
  "pass(relay)(register,F)",
  "[register].forEach(f => { f(F) })",
  "let o = {send:register}; o.send(F)",
  "let r = () => register; r()(F)",
  "invoke(() => { register(F) })",
];
for (const [j, s] of cases.entries())
  for (const safe of [false, true]) {
    const body =
      'source disposed := false\nsource show := true\nsource answer := 0\n<div>{if show { source n := 7\neffect () { return () => { disposed := true } }\n<button id="keep" onClick={() => { ' +
      s.replace("F", safe ? "() => 9" : "() => n") +
      ' }}>keep</button> }}<button id="close" onClick={() => { show := false }}>close</button><button id="read" onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b><i>{disposed ? "disposed" : "live"}</i></div>';
    probe(7, "retain-" + j + "-" + safe, body);
  }
for (const call of [
  "bump()",
  "invoke(bump)",
  "invoke(() => { bump() })",
  "let a=invoke; a(bump)",
  "pass(invoke)(bump)",
  "pass(bump)()",
  "[bump].forEach(f => { f() })",
  "let o = {run:bump}; o.run()",
])
  probe(
    7,
    "feedback-" + call,
    "effect (count) { if ($0 < 4) { " + call + " } }\n<p>{count}</p>",
  );

write(dir + "/matrix.json", JSON.stringify(rows, null, 2) + "\n");
const isolated = {};
for (const from of [
  null,
  "./build/rx-leaf/src/index.rx",
  "rx-leaf",
  "rx-one",
  "rx-two",
]) {
  const decl = from
    ? 'import { invoke } from "' + from + '"'
    : "export action invoke(f: () => void) { f() }";
  write(
    entry,
    decl +
      `
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  effect (count) { if ($0 < 4) { invoke(bump) } }
  <p>{count}</p>
 }`,
  );
  isolated[from ?? "local"] = {
    rust: JSON.parse(run("check", "--json", entry)).diagnostics.map(
      (d) => d.code,
    ),
    reference: checkModules(loadModules(entry, readDisk), false).diags.map(
      (d) => d.code,
    ),
  };
}
write(dir + "/isolated.json", JSON.stringify(isolated, null, 2) + "\n");
const snap = () =>
  ["index.d.rx", "index.d.ts", "index.rx.json", "browser/index.js"].map((p) =>
    read(nm + "rx-leaf/dist/" + p),
  );
const before = snap();
build("rx-leaf", null, leaf.replace("void) { f() }", "void) { }"));
const after = snap();
write(
  entry,
  'import {count, bump, invoke} from "rx-two"\nexport default component App() { effect (count) { if ($0 < 4) { invoke(bump) } } <p>{count}</p> }',
);
const swap = {
  sameRX: before[0] === after[0],
  sameTS: before[1] === after[1],
  sameContract: before[2] === after[2],
  sameJS: before[3] === after[3],
  changedLeaf: JSON.parse(run("check", "--json", entry)).diagnostics,
};
build("rx-leaf", null, leaf);
swap.restoredLeaf = JSON.parse(run("check", "--json", entry)).diagnostics;
write(dir + "/swap.json", JSON.stringify(swap, null, 2) + "\n");
console.log(swap);
runBrowser("runtime.mjs");
runBrowser("ports.mjs");
function runBrowser(file) {
  const result = spawnSync(process.execPath, [dir + "/" + file, w], {
    stdio: "inherit",
  });
  if (result.status !== 0) throw Error("browser run failed");
}
fs.rmSync(w, { recursive: true, force: true });
