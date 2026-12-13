// 11 CP-4: the language's functions, by scope (compiler/src/names.rs). A name is its binding's (09 MO-1d): one of these is
// the language's only where nothing binds it. Every stage asks here, with what its own scope says of the name; none keeps
// a list of its own.
import type { Decl } from "./ast.ts";

/** `fn`: `len`, `map`, … — pure, `__B.len`. `log`: io, and only in imperative scope. AC-6; EF-7; EF-8. */
export type Lang = "fn" | "log" | "until" | "onSettled" | "onFlush";
export const NAMES = new Map<string, Lang>([...["len", "str", "map", "filter", "sum", "fail", "fetch", "every", "indexOf"].map(n => [n, "fn"] as [string, Lang]), ["log", "log"], ["until", "until"], ["onSettled", "onSettled"], ["onFlush", "onFlush"]]);
/** CP-4c: the scenario prelude's, names of the language in a conformance build and nowhere else; and UNBOUND's reason for one an
 *  app has not declared. */
export const HARNESS = new Map([["fetch", ": JavaScript's globals are not in scope, and the platform's fetch is imported by its own name — `import { fetch } from \"@reactivescript/std/platform\"` (10 SV-7f)"], ["fail", ": it is no function of the language — `throw` an error (`error Failed(…)`), or import yours"]]);
/** The function of the language `name` is where it is mentioned; `bound`: something binds it there; `conformance`: the program
 *  was loaded for the scenario runners (`ModuleSet.conformance`; the interpreter and the oracle run nothing else). */
export const language = (name: string, bound: unknown, conformance = true): Lang | undefined => bound || (!conformance && HARNESS.has(name)) ? undefined : NAMES.get(name);
const SCALAR = new Set(["len", "str", "sum", "every", "indexOf"]);
/** MO-10k: a function of the language that answers a primitive, whatever it is given. */
export const scalar = (name: string, bound: unknown): boolean => !bound && SCALAR.has(name);
/** W-1a: a function of the language that answers a list — of rows made anew, or of its argument's own. */
export const listOf = (name: string, bound: unknown): "made" | "argument" | undefined => bound ? undefined : name === "map" ? "made" : name === "filter" ? "argument" : undefined;
/** 10 SV-7f (2026-12-02): the platform's objects and calls \`@reactivescript/std/platform\` exports by their own names (its
 *  rows say what each is): \`client\`, the browser's own (12 SF-5d); \`class\`, made with \`new\`; \`call\`, the rest. UNBOUND for
 *  one of them prints its import. The crate's \`names::std_platform\`. */
export const STD_PLATFORM: Record<string, "client" | "class" | "call"> = {
  ...Object.fromEntries("window document navigator location history localStorage sessionStorage alert confirm prompt".split(" ").map(n => [n, "client" as const])),
  ...Object.fromEntries("URL URLSearchParams Map Set FormData Headers".split(" ").map(n => [n, "class" as const])),
  ...Object.fromEntries("fetch structuredClone encodeURIComponent decodeURIComponent encodeURI decodeURI crypto performance Promise".split(" ").map(n => [n, "call" as const])),
};
/** SV-7f: UNBOUND's way through for a name of the platform's. */
export function stdPlatform(name: string): string | undefined {
  const k = Object.hasOwn(STD_PLATFORM, name) ? STD_PLATFORM[name] : undefined; if (!k) return undefined;
  return `${name} is not declared here: JavaScript's globals are not in scope, and the platform's ${name} is imported by its own name — \`import { ${name} } from "@reactivescript/std/platform"\`${k === "client" ? `: the browser's own, read in a handler, an action or an effect's apply block (12 SF-5d)` : k === "class" ? `, and made (\`new ${name}(…)\`) where a handler, an action or an effect runs` : ""} (10 SV-7f)`;
}
/** What `import { name } from "./prelude"` names, in an import of the prelude. */
export const inPrelude = (d: Extract<Decl, { k: "import" }>, name: string, conformance = true): boolean => { const l = d.prelude ? language(name, false, conformance) : undefined; return l === "fn" || l === "log"; };
/** The scenario prelude's own module, as a specifier. The loader takes the mark off where the program has such a module
 *  itself (a file, or a declaration, of that name): then it is that module's. */
export const isPrelude = (from: string): boolean => from.startsWith(".") && from.endsWith("/prelude");
export const PRELUDE_FILES = [".js", ".ts", ".jsx", ".tsx", ".mjs", ".mts", "/index.js", "/index.ts"];

/** 10 SV-7a (revised 2026-11-29): JavaScript's built-ins `.rx` binds, a closed list — each the built-in's own where
 *  nothing binds the name. A member is `pure` (it only computes, the same on the server and the client) or `io` (it reads
 *  the clock, chance or the console: called from imperative scope only, IO-2). `call`: the name called itself (`Number(x)`,
 *  `Date()`); `value`: the name may stand as a value (`xs.map(Number)`) — a namespace (`Math`, `JSON`) is read only through
 *  its members; `make`: `new Name(…)`, io with no arguments (`new Date()`, the clock), pure with some — `"io"`: io always.
 *  The platform's scheduling (2026-11-30, the fourth review's N4-4): the timers, the frame and idle callbacks, the
 *  observers — io, and what they are given runs when the platform says (`later`: the argument positions that are
 *  `handler` for C-3 — a later task or frame, the page renders between) or within this flush (`settles`: a microtask, as
 *  `onFlush`'s callback — part of an apply's run for C-3). Not bound: what changes what it is given (`Object.assign`,
 *  `Object.freeze`, `Object.defineProperty`, …: W-1a's in-place mutation, out of the checker's sight), `Promise` and
 *  `fetch` (a `.js` module's, imported `io`), and the page's own objects (`document`, `window`, `localStorage`:
 *  client-only, SV-7). The crate's `names::BUILTINS`. */
export type Builtin = { call?: "pure" | "io"; value?: boolean; make?: true | "io"; members: Record<string, "pure" | "io">; later?: number[]; settles?: number[] };
const pureAll = (s: string): Record<string, "pure" | "io"> => Object.fromEntries(s.split(" ").map(m => [m, "pure" as const]));
export const BUILTINS_JS: Record<string, Builtin> = {
  Math: { members: { ...pureAll("abs acos acosh asin asinh atan atan2 atanh cbrt ceil clz32 cos cosh exp expm1 floor fround hypot imul log log10 log1p log2 max min pow round sign sin sinh sqrt tan tanh trunc E LN10 LN2 LOG10E LOG2E PI SQRT1_2 SQRT2"), random: "io" } },
  Number: { call: "pure", value: true, members: pureAll("isFinite isInteger isNaN isSafeInteger parseFloat parseInt EPSILON MAX_SAFE_INTEGER MAX_VALUE MIN_SAFE_INTEGER MIN_VALUE NaN NEGATIVE_INFINITY POSITIVE_INFINITY") },
  String: { call: "pure", value: true, members: pureAll("fromCharCode fromCodePoint raw") },
  Boolean: { call: "pure", value: true, members: {} },
  JSON: { members: pureAll("parse stringify") },
  Array: { members: pureAll("isArray from of") },
  Object: { members: pureAll("keys values entries fromEntries is hasOwn groupBy getOwnPropertyNames getPrototypeOf isFrozen isSealed isExtensible") },
  parseInt: { call: "pure", value: true, members: {} },
  parseFloat: { call: "pure", value: true, members: {} },
  isNaN: { call: "pure", value: true, members: {} },
  isFinite: { call: "pure", value: true, members: {} },
  Date: { call: "io", make: true, members: { now: "io", parse: "pure", UTC: "pure" } },
  console: { members: Object.fromEntries("log info warn error debug trace table dir group groupEnd time timeEnd count assert".split(" ").map(m => [m, "io" as const])) },
  setTimeout: { call: "io", members: {}, later: [0] },
  setInterval: { call: "io", members: {}, later: [0] },
  clearTimeout: { call: "io", members: {} },
  clearInterval: { call: "io", members: {} },
  requestAnimationFrame: { call: "io", members: {}, later: [0] },
  cancelAnimationFrame: { call: "io", members: {} },
  requestIdleCallback: { call: "io", members: {}, later: [0] },
  cancelIdleCallback: { call: "io", members: {} },
  queueMicrotask: { call: "io", members: {}, settles: [0] },
  IntersectionObserver: { make: "io", members: {}, later: [0] },
  ResizeObserver: { make: "io", members: {}, later: [0] },
  PerformanceObserver: { make: "io", members: {}, later: [0] },
  MutationObserver: { make: "io", members: {}, settles: [0] },
  AbortController: { make: "io", members: {} },
};
/** C-3 (2026-11-30, the fourth review's N4-4): the methods whose callbacks the platform runs on its own terms —
 *  EventTarget's `addEventListener` (a listener: when its event happens, `later` — 2026-12-01, N5-2: where its receiver is
 *  one of the platform's targets, `platformTarget`, and the apply dispatches none of its type at once, `syncDispatch`;
 *  `removeEventListener` calls none) and a promise's reactions (`then`, `catch`, `finally`: a microtask, `settles`). The
 *  crate's `names::platform_method`. */
export const platformMethod = (name: string, i: number): true | "settles" | undefined =>
  name === "addEventListener" || name === "removeEventListener" ? (i === 1 ? true : undefined) : name === "then" || name === "catch" || name === "finally" ? "settles" : undefined;
/** C-3 (2026-12-01, the fifth review's N5-2): the platform's EventTargets whose events the platform dispatches on its own
 *  terms — a later task, a frame, the user — named by the interface a type says: a DOM node, the window and the document,
 *  a socket, a worker, a channel, a media query list, a request, an AbortSignal (whose `abort()` in the same apply is
 *  `syncDispatch`'s). Not `EventTarget` itself, nor any other type: an object of the app's own, or a library's, may call
 *  its listener at once (an emitter, a BehaviorSubject). A type is one of them where every member of its union is (`null`
 *  and `undefined` aside), and a member is where any part of its intersection is (`Window & typeof globalThis`). The
 *  crate's `names::platform_target`. */
const PLATFORM_EXACT = new Set(["Window", "Document", "Node", "Element", "ShadowRoot", "DocumentFragment", "Text", "WebSocket", "Worker", "SharedWorker", "MessagePort", "BroadcastChannel", "EventSource", "MediaQueryList", "XMLHttpRequest",
  "XMLHttpRequestUpload", "FileReader", "Notification", "Animation", "MediaRecorder", "MediaSource", "SourceBuffer", "AudioNode", "VisualViewport", "ScreenOrientation", "Screen", "PermissionStatus", "NetworkInformation",
  "BatteryManager", "FontFaceSet", "Performance", "WakeLockSentinel", "AbortSignal", "OffscreenCanvas", "PaymentRequest", "PictureInPictureWindow", "Clipboard"]);
export function platformTarget(ty: string): boolean {
  const named = (n: string) => /^[A-Za-z0-9_]+$/.test(n) && (PLATFORM_EXACT.has(n) || ((n.startsWith("HTML") || n.startsWith("SVG") || n.startsWith("MathML")) && n.endsWith("Element")) || ["IDB", "ServiceWorker", "MediaStream", "RTC", "TextTrack", "SpeechSynthesis", "MIDI"].some(p => n.startsWith(p)) || n.endsWith("AudioContext"));
  let t = ty.replace(/\s+/g, ""); if (t.startsWith("(") && t.endsWith(")")) t = t.slice(1, -1);
  const members = t.split("|").filter(m => m && m !== "null" && m !== "undefined");
  return members.length > 0 && members.every(m => m.split("&").some(p => named(p.replace(/^\(+/, "").replace(/\)+$/, ""))));
}
/** ST-1, R10-1 (2026-12-05, the tenth re-check): the name in a declared type of an object the runtime keeps whole — no
 *  record and no list, so a source that holds it is a signal and not a store, and a path write into it throws ("a path
 *  write to an atomic source"): an element or another object of the platform's (`HTMLVideoElement`, `Window`, an
 *  `IntersectionObserver`), a value JavaScript makes with methods of its own (`Date`, `Map`, `Set`, `URL`, `File`, an
 *  `Error`), or a class a declaration rows (`isClass`: a JavaScript import whose row is `export class`). Where any part of
 *  any member of the union names one (`null` and `undefined` aside; `HTMLElement & { content: HTMLElement }`), the first
 *  is answered; a record, a list, a type alias of the program's and a type no declaration of this module names are not. */
const WHOLE_EXACT = new Set(["Date", "Map", "Set", "WeakMap", "WeakSet", "WeakRef", "RegExp", "Promise", "Error", "File", "Blob", "FileList", "URL", "URLSearchParams", "FormData", "Headers", "Request", "Response",
  "AbortController", "ImageData", "ImageBitmap", "CanvasRenderingContext2D", "WebGLRenderingContext", "WebGL2RenderingContext", "DOMRect", "IntersectionObserver", "ResizeObserver", "MutationObserver", "PerformanceObserver", "Event", "CSSStyleDeclaration", "DOMTokenList", "Range", "Selection"]);
export function wholeObject(ty: string, isClass: (name: string) => boolean = () => false): string | undefined {
  const named = (n: string) => /^[A-Za-z0-9_$]+$/.test(n) && (PLATFORM_EXACT.has(n) || WHOLE_EXACT.has(n) || ((n.startsWith("HTML") || n.startsWith("SVG") || n.startsWith("MathML")) && n.endsWith("Element")) || ["IDB", "ServiceWorker", "MediaStream", "RTC", "TextTrack", "SpeechSynthesis", "MIDI"].some(p => n.startsWith(p)) || n.endsWith("AudioContext") || (n.endsWith("Error") && n.length > 5 && /^[A-Z]/.test(n)) || (n.endsWith("Event") && /^[A-Z]/.test(n)) || isClass(n));
  let depth = 0, part = "";
  const parts: string[] = [];
  for (const c of ty) {   // the top level's members and the parts of each, split at `|` and `&`
    if (c === "<" || c === "(" || c === "{" || c === "[") depth++;
    else if (c === ">" || c === ")" || c === "}" || c === "]") depth--;
    if (depth === 0 && (c === "|" || c === "&")) { parts.push(part); part = ""; continue; }
    part += c;
  }
  parts.push(part);
  for (const p of parts) { const head = /^\s*(?:readonly\s+)?([A-Za-z_$][\w$]*)\s*(?:<|$)/.exec(p.replace(/^\s*\(+/, "").replace(/\)+\s*$/, ""))?.[1]; if (head && head !== "null" && head !== "undefined" && named(head)) return head; }
  return undefined;
}
/** C-3 (2026-12-01, the fifth review's N5-2): a method that dispatches an event synchronously, whatever it is called on —
 *  the listeners of those types run in the call, so a listener added in the same apply is part of the run:
 *  `dispatchEvent` and `click()` any type (an activation runs `input`, `change`, `submit` too); `abort()` an AbortSignal's
 *  `abort`; `focus()`/`blur()` the focus events; `requestSubmit()` `submit`; `reset()` `reset`; `checkValidity()`/
 *  `reportValidity()` `invalid`; `showPopover()`/`hidePopover()`/`togglePopover()` `beforetoggle` (2026-12-02, the seventh
 *  review's N7-4). `[]`: any type. The crate's `names::sync_dispatch`. */
export const syncDispatch = (name: string): string[] | undefined =>
  name === "dispatchEvent" || name === "click" ? [] : name === "abort" ? ["abort"] : name === "focus" || name === "blur" ? ["focus", "focusin", "blur", "focusout"] : name === "requestSubmit" ? ["submit", "formdata"] : name === "reset" ? ["reset"] : name === "checkValidity" || name === "reportValidity" ? ["invalid"] : name === "showPopover" || name === "hidePopover" || name === "togglePopover" ? ["beforetoggle"] : undefined;
/** SV-7a: the built-in `name` is where it is mentioned, or nothing where something binds it. */
export const builtin = (name: string, bound: unknown): Builtin | undefined => bound || !Object.hasOwn(BUILTINS_JS, name) ? undefined : BUILTINS_JS[name];
/** SV-7a: what UNBOUND says of a member of a built-in that is not bound (`Object.assign`, `Math.foo`). */
export function builtinMemberMissing(name: string, member: string): string {
  const b = BUILTINS_JS[name];
  const why = name === "Object" && ["assign", "freeze", "seal", "preventExtensions", "defineProperty", "defineProperties", "setPrototypeOf"].includes(member) ? `: it changes the object it is given, which \`.rx\` writes only with \`:=\` (W-1a) — make a new one (\`{ ...a, ...b }\`)` : "";
  return `${name}.${member} is not one of the built-ins \`.rx\` binds${why} — ${name}'s are ${Object.keys(b.members).join(", ")} (10 SV-7a); anything else is exported from a \`.js\` module and imported`;
}
