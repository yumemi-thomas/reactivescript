// MO-8l / MO-8j (2026-12-14, after the misuse benchmark's review): what a generated draft leaves undecided is refused by
// default, accepted as advice only where the project chose `"reactivescript": { "drafts": "advice" }` (and then printed,
// every one), and refused under strict declarations whatever was recorded, proven or marked `trusted`. The review's
// repro: a local draft of `./api.js` (`export fn track(s: string): string`, whose JS logs its argument) rendered in a
// view passed `rx-tsc --rx-strict` once `rx-verify --record` had checked that the export exists.
// Paths covered: rx-declare's local draft (the CLI), rxc check, rx-tsc default / advice / strict, a record and a static
// proof, `trusted` on a draft row, an edited draft (header kept; header removed with a TODO left; decided), MO-8l's own
// package draft (node_modules/.rx-types), a second (cached) run, and a forged `//@ generated` line.
//   node test/draft-policy.js            VERBOSE=1 prints each run's output
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const rxc = path.join(repo, "compiler/target/release/rxc");
const ws = path.join(__dirname, "../.test/draft-policy");
fs.rmSync(ws, { recursive: true, force: true });
fs.mkdirSync(path.join(ws, "node_modules/@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(ws, "node_modules", f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(ws, "node_modules/@reactivescript/runtime"), "dir");
fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include: ["*.rx", "*.ts"],
}, null, 2));
fs.writeFileSync(path.join(ws, "api.js"), "export function track(s) { console.log(\"tracked\", s); return s; }\n");
fs.writeFileSync(path.join(ws, "api.d.ts"), "export declare function track(s: string): string;\n");
fs.writeFileSync(path.join(ws, "main.rx"), "import { track } from \"./api.js\"\nexport default component App() {\n  <p>{track(\"test\")}</p>\n}\n");
const pkgJson = advice => fs.writeFileSync(path.join(ws, "package.json"), JSON.stringify({ name: "draft-policy", private: true, type: "module", ...(advice ? { reactivescript: { drafts: "advice" } } : {}) }));
pkgJson(false);

let failed = 0;
const check = (name, ok, detail) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${name}`);
  if (!ok) { failed++; if (detail !== undefined) console.log(typeof detail === "string" ? detail : JSON.stringify(detail, null, 2)); }
  else if (process.env.VERBOSE && detail !== undefined) console.log(typeof detail === "string" ? detail : JSON.stringify(detail, null, 2));
};
const node = (args, extra = {}) => { const r = spawnSync(process.execPath, args, { cwd: ws, encoding: "utf8", env: { ...process.env, RX_NO_CACHE: "1", ...extra } }); return { status: r.status, out: r.stdout + r.stderr }; };
const tsc = (...flags) => node([path.join(__dirname, "../bin/tsc.js"), ...flags]);
const check_ = (...flags) => { const r = spawnSync(rxc, ["check", ...flags, "main.rx"], { cwd: ws, encoding: "utf8" }); return { status: r.status, out: r.stdout + r.stderr }; };
const decl = () => fs.readFileSync(path.join(ws, "api.d.rx"), "utf8");

// the CLI's local draft: what the review found missing — the draft says it is one, and its undecided io is a decision
const drafted = node([path.join(__dirname, "../bin/declare.js"), "./api.js", "--out", "api.d.rx"]);
check("rx-declare's local draft says it is a draft (`//@ generated ./api.js (rx-declare)`)", drafted.status === 0 && /^\/\/@ generated \.\/api\.js \(rx-declare\)/.test(decl()), { ...drafted, decl: decl() });
check("...and counts the fn's undecided io as an open decision (a TODO naming track)", /^\/\/ TODO track: io by default/m.test(decl()) && /1 open decision/.test(decl()), decl());

// default: refused, as a declaration a person wrote would be, with the draft named
const cli = check_();
check("rxc check: refused by default (IO_IN_REACTIVE), naming the draft and the question", cli.status !== 0 && /error IO_IN_REACTIVE \[IO-2\] track\(…\) is io .* this rests on \.\/api\.js's generated draft/.test(cli.out), cli);
const tscDefault = tsc();
check("rx-tsc: refused by default", tscDefault.status !== 0 && /main\.rx:3:\d+ - error IO_IN_REACTIVE: .*generated draft/.test(tscDefault.out), tscDefault);
const cached = tsc();
check("rx-tsc a second time (its analyses cached): the same refusal", cached.status !== 0 && /error IO_IN_REACTIVE/.test(cached.out), cached);
const cliAdvice = check_("--drafts=advice");
check("rxc check --drafts=advice: accepted, the advice printed and counted on the result line", cliAdvice.status === 0 && /advice DRAFT_UNDECIDED \[MO-8l\] IO_IN_REACTIVE/.test(cliAdvice.out) && /ok, with 1 draft refusal\(s\) accepted as advice/.test(cliAdvice.out), cliAdvice);

// the project's written choice: advice, never silent
pkgJson(true);
const cliPkg = check_();
check("rxc check under package.json `drafts: \"advice\"`: accepted, naming that file", cliPkg.status === 0 && /accepted until decided because .*package\.json chooses `drafts: "advice"`/.test(cliPkg.out), cliPkg);
const cliRefuse = check_("--drafts=refuse");
check("...and --drafts=refuse overrides it", cliRefuse.status !== 0 && /error IO_IN_REACTIVE/.test(cliRefuse.out), cliRefuse);
const tscAdvice = tsc();
check("rx-tsc under `drafts: \"advice\"`: passes, every accepted refusal printed as a warning, and counted", tscAdvice.status === 0 && /main\.rx:3:\d+ - warning DRAFT_UNDECIDED: IO_IN_REACTIVE/.test(tscAdvice.out) && /1 refusal resting on generated drafts accepted as DRAFT_UNDECIDED advice, because package\.json chooses/.test(tscAdvice.out), tscAdvice);

// strict: the draft's rows are undecided, and the advice is an error
const strict0 = tsc("--rx-strict");
check("rx-tsc --rx-strict: the draft's row is refused (UNDECIDED_ROW), and the accepted advice is an error", strict0.status !== 0 && /api\.d\.rx:\d+:1 - error UNDECIDED_ROW: track: api\.d\.rx is a generated draft/.test(strict0.out) && /error DRAFT_UNDECIDED: .*strict declarations refuse it/.test(strict0.out), strict0);
const rec = node([path.join(__dirname, "../bin/verify.js"), "--record", "api.d.rx"]);
check("rx-verify --record writes a record (it checks that the export exists)", fs.existsSync(path.join(ws, "api.verified.json")), rec);
const strict1 = tsc("--rx-strict");
check("rx-tsc --rx-strict after the record: still refused (the review's bypass)", strict1.status !== 0 && /error UNDECIDED_ROW: track: api\.d\.rx is a generated draft/.test(strict1.out), strict1);
const strictStatic = tsc("--rx-static");
check("...and under --rx-static (a static proof does not decide it either)", strictStatic.status !== 0 && /error UNDECIDED_ROW: track/.test(strictStatic.out), strictStatic);
fs.writeFileSync(path.join(ws, "api.d.rx"), decl().replace("export fn track(...)", "export fn track(...) trusted"));
const strictTrusted = tsc("--rx-strict");
check("a draft's row marked `trusted`, its header kept: still refused", strictTrusted.status !== 0 && /error UNDECIDED_ROW: track/.test(strictTrusted.out), strictTrusted);

// edited: the header removed, the TODO left — a person's declaration with an open decision
pkgJson(false);
fs.writeFileSync(path.join(ws, "api.d.rx"), decl().split("\n").filter(l => !l.startsWith("//@ generated")).join("\n").replace(" trusted", ""));
const edited = tsc("--rx-strict");
check("the header removed, its TODO left: the row the TODO names is refused under strict (UNDECIDED_ROW)", edited.status !== 0 && /error UNDECIDED_ROW: track: an open decision names it/.test(edited.out), edited);
const editedDefault = check_();
check("...and not a draft any more: its io is a person's, refused without naming a draft", editedDefault.status !== 0 && /error IO_IN_REACTIVE/.test(editedDefault.out) && !/generated draft/.test(editedDefault.out), editedDefault);
pkgJson(true);
const editedAdvice = check_();
check("...which `drafts: \"advice\"` does not reach (it covers drafts only)", editedAdvice.status !== 0 && /error IO_IN_REACTIVE/.test(editedAdvice.out), editedAdvice);
pkgJson(false);

// decided: the TODO gone and the decision written — `pure` needs a probe to run (UNVERIFIED_ROW), or a reviewer's `trusted`
fs.writeFileSync(path.join(ws, "api.d.rx"), decl().split("\n").filter(l => !/^\/\/ TODO/.test(l)).join("\n").replace("export fn track(...)", "export pure fn track(...)"));
node([path.join(__dirname, "../bin/verify.js"), "--record", "api.d.rx"]);
const decided = tsc("--rx-strict");
check("decided (`pure fn`, no TODO, no header) and recorded: strict asks for what running could not check (UNVERIFIED_ROW)", decided.status !== 0 && /error UNVERIFIED_ROW: track: rx-verify could not check it/.test(decided.out), decided);
fs.writeFileSync(path.join(ws, "api.d.rx"), decl().replace("export pure fn track(...)", "export pure fn track(...) trusted"));
const decidedTrusted = tsc("--rx-strict");
check("...and passes once a reviewer marks it `trusted` (no longer a draft, so the word counts)", decidedTrusted.status === 0, decidedTrusted);

// forged: a `//@ generated` line on a person's declaration loosens nothing by default, and strict refuses it
fs.writeFileSync(path.join(ws, "api.d.rx"), "//@ generated ./api.js (forged)\nexport fn track(s: string): string\n");
const forged = check_();
check("a forged `//@ generated` line loosens nothing by default (IO_IN_REACTIVE)", forged.status !== 0 && /error IO_IN_REACTIVE/.test(forged.out), forged);
fs.writeFileSync(path.join(ws, "api.d.rx"), "//@ generated ./api.js (forged)\nexport pure fn track(s: string): string trusted\n");
const forgedStrict = tsc("--rx-strict");
check("...and under strict it is refused, `trusted` or not (UNDECIDED_ROW)", forgedStrict.status !== 0 && /error UNDECIDED_ROW: track/.test(forgedStrict.out), forgedStrict);

// TY-6 provenance (item 4 of the review): a comment never skips the boundary check. A JS declaration the program consumes
// whose first line forges the compiler's signature header is checked against the JS module's types; a real module
// signature the tsconfig names (it reads only in the signature grammar) is not taken for a JS declaration
fs.writeFileSync(path.join(ws, "api.d.rx"), "// api.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2).\nexport pure fn track(s: number): number trusted\n");
const forgedSig = tsc();
check("a forged signature header on a consumed JS declaration: still checked (DECLARATION_MISMATCH)", forgedSig.status !== 0 && /api\.d\.rx:2:1 - error DECLARATION_MISMATCH: track/.test(forgedSig.out), forgedSig);
fs.writeFileSync(path.join(ws, "api.d.rx"), "export pure fn track(s: string): string trusted\n");
fs.writeFileSync(path.join(ws, "board.js"), "export const Board = () => null;\n");
fs.writeFileSync(path.join(ws, "board.d.ts"), "export declare const Board: () => null;\n");
fs.writeFileSync(path.join(ws, "board.d.rx"), "// board.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2).\nexport component Board(props: {}) shape(roots section; closes-p; a; form)\n");
const cfgText = fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8");
fs.writeFileSync(path.join(ws, "tsconfig.json"), JSON.stringify({ ...JSON.parse(cfgText), include: ["*.rx", "*.ts", "board.d.rx"] }));
const namedSig = tsc();
check("a module signature the tsconfig names (signature grammar): not checked as a JS declaration", namedSig.status === 0 && !/board\.d\.rx/.test(namedSig.out), namedSig);
fs.writeFileSync(path.join(ws, "board.d.rx"), "// board.rx — signature (09-modules MO-3). Sources are read-only to importers (MO-2).\nexport fn Board(n: number): string trusted\n");
const namedForged = tsc();
check("...but a named JS declaration with the forged header is (DECLARATION_MISMATCH)", namedForged.status !== 0 && /board\.d\.rx:2:1 - error DECLARATION_MISMATCH: Board/.test(namedForged.out), namedForged);
fs.writeFileSync(path.join(ws, "tsconfig.json"), cfgText);
for (const f of ["board.js", "board.d.ts", "board.d.rx"]) fs.rmSync(path.join(ws, f));

// MO-8l's own draft of an installed package (node_modules/.rx-types), written by rx-tsc before it checks
const pkg = path.join(ws, "node_modules/demo-track");
fs.mkdirSync(pkg, { recursive: true });
fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "demo-track", version: "1.0.0", type: "module", main: "index.js", types: "index.d.ts" }));
fs.writeFileSync(path.join(pkg, "index.js"), "export function track(s) { console.log(\"tracked\", s); return s; }\n");
fs.writeFileSync(path.join(pkg, "index.d.ts"), "export declare function track(s: string): string;\n");
fs.writeFileSync(path.join(ws, "main.rx"), "import { track } from \"demo-track\"\nexport default component App() {\n  <p>{track(\"test\")}</p>\n}\n");
fs.rmSync(path.join(ws, "api.d.rx"));
const auto = tsc();
const gen = path.join(ws, "node_modules/.rx-types/demo-track.d.rx");
check("an installed package's MO-8l draft: written, and refused by default (IO_IN_REACTIVE naming it)", fs.existsSync(gen) && auto.status !== 0 && /error IO_IN_REACTIVE: .*demo-track's generated draft/.test(auto.out), auto);
check("a generated IO default offers the command path first and a conditional one-binding read", auto.out.includes("command to a handler or action") &&
  auto.out.includes('Only if this is a repeatable read') && auto.out.includes('import pure { track } from "demo-track"'), auto);
const aliased = path.join(ws, "alias.rx");
fs.writeFileSync(aliased, 'import { track as record } from "demo-track"\nexport default component Label() {\n  <p>{record("ok")}</p>\n}\n');
const renamed = tsc();
check("the suggested read keeps the local binding", renamed.out.includes('import pure { track as record } from "demo-track"'), renamed);
fs.unlinkSync(aliased);
const autoStrict = tsc("--rx-strict");
check("...and its rows refused under strict (UNDECIDED_ROW)", autoStrict.status !== 0 && /demo-track\.d\.rx:\d+:1 - error UNDECIDED_ROW: track/.test(autoStrict.out), autoStrict);
const autoAgain = tsc();
check("...a second run reads the current draft (kept, not redrafted) and refuses alike", autoAgain.status !== 0 && /error IO_IN_REACTIVE: .*demo-track's generated draft/.test(autoAgain.out), autoAgain);

// MO-8l. A draft supplies types and other rows, never evidence for a purity assertion.
const main = path.join(ws, "main.rx");
fs.writeFileSync(main, fs.readFileSync(main, "utf8").replace("import {", "import pure {"));
fs.unlinkSync(gen);
for (const state of ["fresh", "cached"]) {
  const normal = tsc();
  check(state + " draft: import pure supplies the undecided IO choice", normal.status === 0 && fs.existsSync(gen) && !/DRAFT_UNDECIDED/.test(normal.out), normal);
  const cliPure = check_();
  check(state + " draft: rxc agrees", cliPure.status === 0, cliPure);
}
pkgJson(true);
for (const mode of ["--rx-strict", "--rx-static"]) {
  const result = tsc(mode);
  check(mode + " refuses both the assertion and the draft, even under advice", result.status === 1 &&
    /error UNVERIFIED_ROW: import pure from demo-track/.test(result.out) && /error UNDECIDED_ROW: track/.test(result.out), result);
}
const audit = node([path.join(__dirname, "../bin/audit.js"), "--strict", "main.rx"]);
check("rx-audit --strict sees the assertion and undecided draft", audit.status === 1 &&
  /import pure from demo-track \[UNVERIFIED_ROW/.test(audit.out) && /track \[UNVERIFIED_ROW, undecided, generated\]/.test(audit.out), audit);

check("the text audit shows the actual draft and where to review it", /rx-types\/demo-track\.d\.rx .*rx-declare demo-track/.test(audit.out)
  && /\n  export fn track\(/.test(audit.out) && !audit.out.includes("types are"), audit);
const auditData = node([path.join(__dirname, "../bin/audit.js"), "--json", "main.rx"]);
const assertion = JSON.parse(auditData.out).rows.find(r => r.name === "import pure from demo-track");
check("the audit names the individual binding that asserts purity", assertion?.bindings?.length === 1 &&
  assertion.bindings[0].name === "track" && /establishes purity for track\b/.test(audit.out), auditData);
const tracked = JSON.parse(auditData.out).rows.find(r => r.name === "track");
check("the JSON audit keeps the full evidence alongside the checked row", tracked?.reason.includes("is a generated draft") &&
  tracked.declaration.startsWith("export fn track("), auditData);

console.log(failed ? `\n${failed} failed` : "\nall passed");
process.exitCode = failed ? 1 : 0;
