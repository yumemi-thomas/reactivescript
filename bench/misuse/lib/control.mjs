// Drafts deliberately measure a dirty baseline. Strict declaration verification
// and advice are separate measurements in all modes.
export function requireClean(mode, control, app) {
  if (mode !== "reviewed" && mode !== "native") return;
  const { rx, ts, runtime } = control;
  const typeErrors = ts && (ts.errors.length || ts.projected.length || ts.rx.length || ts.status !== 0);
  const runtimeErrors = runtime && (!runtime.compiled || runtime.error || runtime.stopped ||
    runtime.problems.length || runtime.checks.some(c => !c.ok) ||
    (app === "primitives" && runtime.checks.length !== 22));
  if (rx.length || typeErrors || runtimeErrors) {
    throw Error(`Refusing to score ${app}/${mode} with a dirty control: ${JSON.stringify(control).slice(0, 2500)}`);
  }
}
