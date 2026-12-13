// The platform's own objects and calls, by their own names, for an `.rx` module to import: what a handler, an action or
// an effect writes with them stays as it is written (`location.pathname`, `await fetch(url)`, `new URL(href)`).
// platform.d.rx says what each one is: a value only the browser has is `client` (every read io: a handler, an action or
// an effect's apply block; SF-5d), a call or a class with no word is io, and the words are proven from this code.
// A name is read where it is used: the server has no `window`, and a module that imports this one loads there.
const g = globalThis;
const at = name => {
  const v = g[name];
  if (v === undefined) throw new Error(`${name} is the browser's: read it in a handler, an action or an effect (12 SF-5d)`);
  return v;
};
const browser = typeof g.window !== "undefined";

// The browser's own (client): undefined on the server, where nothing that reads them runs.
export const window = browser ? g.window : undefined;
export const document = browser ? g.document : undefined;
export const navigator = browser ? g.navigator : undefined;
export const location = browser ? g.location : undefined;
export const history = browser ? g.history : undefined;
// A store the page can be denied (a sandboxed frame, a privacy setting): reading `localStorage` throws there.
const storage = name => { try { return browser ? g[name] : undefined; } catch { return undefined; } };
export const localStorage = storage("localStorage");
export const sessionStorage = storage("sessionStorage");
export const alert = message => at("alert")(message);
export const confirm = message => at("confirm")(message);
export const prompt = (message, value) => at("prompt")(message, value);

// Both sides have these.
export const fetch = (input, init) => g.fetch(input, init);
export const structuredClone = (value, options) => g.structuredClone(value, options);
// (by the global's own name, so the words reader proves them `pure`: it knows these four only compute)
const encodeComponent = s => encodeURIComponent(s), decodeComponent = s => decodeURIComponent(s), encode = s => encodeURI(s), decode = s => decodeURI(s);
export { encodeComponent as encodeURIComponent, decodeComponent as decodeURIComponent, encode as encodeURI, decode as decodeURI };
export const crypto = g.crypto;
export const performance = g.performance;
export const Promise = g.Promise;
export const URL = g.URL;
export const URLSearchParams = g.URLSearchParams;
export const Map = g.Map;
export const Set = g.Set;
export const FormData = g.FormData;
export const Headers = g.Headers;
