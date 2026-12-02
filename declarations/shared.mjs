// 09 MO-15c (2026-12-01, the honest-words round): the shared, verified declarations of the packages most programs use
// for a context — `@rx-types/solidjs__router` and `@rx-types/tanstack__solid-query` — and of the Solid hooks review apps
// had called `pure` because that was the word accepted (2026-12-01: `@rx-types/solid-i18next`). Each is rx-declare's draft
// of the package, written again with the words the draft cannot prove (a hook's context, a provider's, a callback called
// later, what a hook makes that its owner keeps) — and each such word is shown by running: `rx-verify --record` over the
// declaration and its probe (`index.probe.mjs`) writes `index.verified.json` (MO-8j), which rx-tsc's count reads as
// verified (MO-15b) and `--rx-strict` accepts (TY-7). A word rx-verify did not hold is not written (`WORDS` below lists
// what was asked; `index.verified.json` what held; `shared-not-held.json` what did not, and why).
//
//   node declarations/shared.mjs <workspace> [<dir>…]   write each index.d.rx (or those named) from the workspace's draft
//                                                      (bench/.out/ws: node_modules/.rx-types/<spec>.d.rx)
// then copy declarations/<dir> to <workspace>/node_modules/@rx-types/<dir> (bench/harness.mjs `workspace()` does) and,
// from the workspace, `rx-verify --dom --record node_modules/@rx-types/<dir>/index.d.rx`; copy the record back.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
/** Each package: its draft's spec, the folder, the context it names, and the words written over the draft's rows
 *  (`instantiates`: what the hook makes or reads needs the component's owner — rx-verify calls it with none). */
export const SHARED = [
  { spec: "@solidjs/router", dir: "solidjs__router", context: "router",
    uses: ["useAction", "useBeforeLeave", "useHref", "useIsRouting", "useLinkState", "useLocation", "useMatch", "useNavigate", "useParams", "usePreloadRoute", "useResolvedPath", "useRouteMatches", "useSearchParams", "useSubmissions"],
    provides: ["createRouter"], handlers: [],
    // (2026-12-02: a layout route's page renders inside the layout — its `errored`/`loading` hold for the page — held by the probe's scene)
    nests: { createRouter: "nests(children in component)" } },
  { spec: "@tanstack/solid-query", dir: "tanstack__solid-query", context: "queryClient",
    uses: ["useInfiniteQuery", "useIsFetching", "useIsMutating", "useMutation", "useMutationState", "useQueries", "useQuery", "useQueryClient"],
    provides: ["QueryClientProvider"], handlers: [["useMutation", "onSuccess"], ["useMutation", "onError"], ["useMutation", "onSettled"]] },
  // (its context has a default, the global i18next instance, which the package's README uses with no provider: the
  // context words were asked and are not written, shared-not-held.json)
  { spec: "solid-i18next", dir: "solid-i18next", context: "i18next",
    uses: ["Trans", "useI18n", "useLanguage", "useTranslation"], provides: ["I18nextProvider"], handlers: [],
    instantiates: ["useI18n", "useLanguage", "useTranslation"] },
];
/** The words a shared declaration was asked to say and rx-verify did not hold: left out (each with why, in the README). */
export const NOT_HELD = JSON.parse(readFileSync(path.join(here, "shared-not-held.json"), "utf8"));

function rewrite(draft, s) {
  // the rows this file says more of come first; then `//@ drafted below` and the draft's other rows as it wrote them,
  // which both checkers read as drafted (MO-15c: `import pure` lowers them, as it does a draft's, MO-8b)
  const out = [], drafted = [];
  const head = `// @rx-types/${s.dir}: ReactiveScript's shared declaration of ${s.spec} (09 MO-8k, MO-15c). rx-declare's draft of the
// package, with the words its reading of the code cannot prove — the context its hooks read and its provider gives, a
// callback called later, what a hook makes that its owner keeps — each shown by running: rx-verify's record beside it
// (index.verified.json, with the probe it ran, index.probe.mjs). Written by declarations/shared.mjs; a word rx-verify did
// not hold is not here (declarations/shared-not-held.json says why).`;
  let headDone = false;
  const not = new Set((NOT_HELD[s.dir] ?? []).map(x => `${x.name} ${x.word}`));
  // the context is declared where a word of it is written
  const said = n => [...s.uses.map(u => [u, `uses(${s.context})`]), ...s.provides.map(u => [u, `provides(${s.context})`])].some(([u, w]) => u === n && !not.has(`${u} ${w}`));
  const context = [...s.uses, ...s.provides].some(said);
  for (const line of draft.split("\n")) {
    if (/^\/\/@ (generated|unsaid)\b/.test(line)) continue;                                   // a draft's own marks: this is no draft
    if (!headDone && line.startsWith("//") && !line.startsWith("//@ for ")) continue;          // the draft's head, said again above
    if (!headDone && line.startsWith("//@ for ")) { out.push(head, line, ...(context ? [`export context ${s.context}`] : [])); headDone = true; continue; }
    const m = /^export (?:pure |reads )?(fn|component) ([\w$.]+)\b/.exec(line);
    if (!m) { (headDone ? drafted : out).push(line); continue; }
    let l = line;
    const word = (w, name) => !not.has(`${name} ${w}`);
    for (const [fn, field] of s.handlers) if (fn === m[2] && word(`handler(options.${field})`, fn)) l = l.replace(`${field}?: (`, `${field}?: handler (`);
    const add = [];
    if (s.uses.includes(m[2]) && word(`uses(${s.context})`, m[2])) add.push(`uses(${s.context})`);
    if (s.provides.includes(m[2]) && word(`provides(${s.context})`, m[2])) add.push(`provides(${s.context})`);
    if (s.nests?.[m[2]] && word(s.nests[m[2]], m[2])) add.push(s.nests[m[2]]);
    // (`instantiates` asked of a hook: written where the draft did not, and — where the draft did — the row is said above
    // all the same, so the word is the record's, which `--rx-strict` accepts as no draft's row is)
    const held = (s.instantiates ?? []).includes(m[2]) && word("instantiates", m[2]);
    if (held && !/ instantiates$/.test(l)) add.push("instantiates");
    if (add.length) l = / instantiates$/.test(l) ? l.replace(/ instantiates$/, ` ${add.join(" ")} instantiates`) : `${l} ${add.join(" ")}`;
    (l === line && !held ? drafted : out).push(l);
  }
  return [...out, "//@ drafted below", ...drafted].join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ws = path.resolve(process.argv[2] ?? path.join(here, "../bench/.out/ws"));
  const only = process.argv.slice(3);
  for (const s of SHARED.filter(s => !only.length || only.includes(s.dir))) {
    const draft = readFileSync(path.join(ws, "node_modules/.rx-types", `${s.spec}.d.rx`), "utf8");
    writeFileSync(path.join(here, s.dir, "index.d.rx"), rewrite(draft, s));
    console.log(`declarations/${s.dir}/index.d.rx`);
  }
}
