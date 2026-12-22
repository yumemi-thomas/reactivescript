// Runtime evidence: an app's `drive` over its compiled program (Chromium on Solid's development build, and the server
// render), for a staged directory as it stands. Answers `{ compiled, checks, problems, error }`.
import * as h from "./harness.mjs";
export async function runtime(app, dir, { timeout = 90000, drive = app.drive } = {}) {
  // an app built in steps (the tracker's packages) is brought up to date with the case's edits first
  const prep = app.prepare ? app.prepare(dir) : null;
  if (prep?.error) return { compiled: false, why: String(prep.error).slice(0, 600), checks: [], problems: [] };
  const r = new h.Runner(dir, app.runEntry ?? app.entries[0], app.spa);
  const pre = h.compile(r.entry, "dom", app.spa);
  if (!pre.file) return { compiled: false, why: (pre.error ?? JSON.stringify(pre.diagnostics ?? pre)).slice(0, 600), checks: [], problems: [] };
  let error = null, stopped = null;
  try {
    await Promise.race([drive(r), new Promise((_, rej) => setTimeout(() => rej(new Error(`the drive did not finish in ${timeout / 1000}s`)), timeout))]);
  } catch (e) {
    // the driver waiting for an element the page never showed is the page's behaviour, not an error it reported
    const text = String(e.stack ?? e);
    if (/Timeout \d+ms exceeded|waiting for locator|did not finish/.test(text)) stopped = text.split("\n")[0].slice(0, 300); else error = text.slice(0, 600);
  }
  await r.close();
  const seen = new Set(); const problems = r.problems.filter(p => { const k = p.type + p.text; if (seen.has(k)) return false; seen.add(k); return true; });
  return { compiled: true, checks: r.checks, problems, error, stopped };
}
