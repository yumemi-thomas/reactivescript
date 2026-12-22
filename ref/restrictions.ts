// The rules that refuse a way of writing (spec/14-analysis.md §9), not a fault proven: a function that can reject stands
// where its answer may be dropped (R-f-6a), a list the function may not own is changed in place (W-1b), an adapter is called
// where what it runs cannot be read (R-io-5a). A program refused by these alone may run well in JavaScript. The suites that
// ask JavaScript for the verdict (soundness, focused, props, equiv) count such a program apart from the checker's false
// positives, and pin each one: a new one is a change of what the language accepts, and is looked at as one.
type Told = { code: string; rule?: string };
const RULES: ReadonlySet<string> = new Set(["R-f-6a", "W-1b", "R-io-5a"]);
/** A diagnostic's code; a hand-off's `REJECTION_DROPPED` is told from a dropped promise's (R-f-6) by its rule. */
export const labelOf = (d: Told): string => d.code === "REJECTION_DROPPED" && d.rule === "R-f-6a" ? "REJECTION_DROPPED:R-f-6a" : d.code;
/** The labels of a program's diagnostics, each once, sorted. */
export const labels = (ds: readonly Told[]): string[] => [...new Set(ds.map(labelOf))].sort();
export const codeOf = (label: string): string => label.split(":")[0];
export const isRestriction = (d: Told): boolean => RULES.has(d.rule ?? "");
/** Whether a program is refused, and by such rules only. */
export const restricted = (ds: readonly Told[]): boolean => ds.length > 0 && ds.every(isRestriction);
/** Whether a restriction has something in the program to speak of: a check of the check, where one cannot be listed. */
export const explains = (d: Told, text: string): boolean =>
  d.rule === "R-f-6a" ? /\bsave\b/.test(text)
  : d.rule === "W-1b" ? /\.(push|pop|shift|unshift|splice|sort|reverse|fill|copyWithin)\b/.test(text)
  : d.rule === "R-io-5a" ? /\.(call|apply|bind)\b/.test(text) : true;
