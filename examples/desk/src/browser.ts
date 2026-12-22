export type Prefs = { name: string; size: number; dark: boolean };
const KEY = "desk.prefs", DEFAULTS: Prefs = { name: "", size: 10, dark: false };
export function readPrefs(): Prefs {
  try { return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; } catch { return DEFAULTS; }
}
export function writePrefs(p: Prefs): void { localStorage.setItem(KEY, JSON.stringify(p)); }
export function setTheme(dark: boolean): void { document.documentElement.dataset.theme = dark ? "dark" : "light"; }
export function after(ms: number, run: () => void): () => void { const t = setTimeout(run, ms); return () => clearTimeout(t); }
export function onKey(run: (key: string) => void): () => void {
  const f = (e: KeyboardEvent) => { if (!(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) run(e.key); };
  addEventListener("keydown", f); return () => removeEventListener("keydown", f);
}
export function focusOn(selector: string): void { document.querySelector<HTMLElement>(selector)?.focus(); }
