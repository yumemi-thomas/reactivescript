import annotations from "../annotations.mjs";
import { labelOf } from "../labels.mjs";

/** One measured case (or control) in one mode, classified. `raw` (2026-12-15, after review): the line rule alone, with
 *  no label and no hand annotation, so the report can give raw counts beside the adjusted ones. */
export function classify(m, spec, mode, raw = false) {
  if (!m) return { status: "untested" };
  const label = raw ? null : labelOf(spec?.id, mode);
  if (m.invalid) return { status: "invalid", why: m.invalid, label: label ? { kind: label.kind, why: label.why } : null };
  if (label?.kind === "invalid") {
    const r = classify(m, spec, mode, true);
    return { status: "invalid", why: label.why, label: { kind: label.kind, why: label.why }, raw: r.status === "measured" ? { caught: r.rxCaught || r.tsCaught || r.projCaught, rx: r.rxCaught } : null };
  }
  const fresh = m.rx?.fresh ?? [];
  const exact = fresh.filter(d => d.expected);
  const onEdit = fresh.filter(d => d.onEdit);
  const note = raw ? null : annotations[spec?.id];
  let rx = fresh.length === 0 ? "none" : exact.length ? "exact" : onEdit.length ? "on-edit" : "elsewhere";
  // a manual promotion: a hand review counted a diagnostic the line rule placed elsewhere (annotations.mjs)
  const promoted = rx === "elsewhere" && note?.rx === "relevant" && m.kind === "case";
  if (promoted) rx = "on-edit";
  const tsFresh = m.ts?.fresh ?? [], proj = m.ts?.projected ?? [], rxTsc = m.ts?.rxTsc ?? [];
  const ts = !m.ts ? "untested" : tsFresh.length === 0 ? "none" : tsFresh.some(d => d.onEdit) ? "on-edit" : "elsewhere";
  const projected = !m.ts ? "untested" : proj.length === 0 ? "none" : proj.some(d => d.onEdit) ? "on-edit" : "elsewhere";
  const rxCaught = (rx === "exact" || rx === "on-edit") && note?.rx !== "not-relevant";
  const tsCaught = ts === "on-edit";
  const projCaught = projected === "on-edit";
  return {
    status: "measured",
    rx, rxCodes: [...new Set(fresh.map(d => d.code))], rxCaught, promoted,
    // the verdict of the line rule alone (no promotion; labels do not change a catch)
    rawCaught: (rxCaught && !promoted) || tsCaught || projCaught,
    rxFirst: fresh[0] ? { code: fresh[0].code, file: fresh[0].file, line: fresh[0].line, msg: fresh[0].msg.slice(0, 300), onEdit: fresh[0].onEdit } : null,
    ts, tsCodes: [...new Set(tsFresh.map(d => d.code))], tsCaught, tsFirst: tsFresh[0] ? { code: tsFresh[0].code, file: tsFresh[0].file, line: tsFresh[0].line, msg: tsFresh[0].msg.slice(0, 300) } : null,
    projected, projCodes: [...new Set(proj.map(d => d.code))], projCaught,
    rxTscRows: [...new Set(rxTsc.map(d => d.code))],
    // permissive mode: each refusal the project's policy accepted as DRAFT_UNDECIDED advice on the edited lines, by the
    // code of the refusal it stands for (advice is never counted as a catch)
    advice: (m.advice ?? []).filter(d => d.onEdit).map(d => /^([A-Z][A-Z_]+) \[/.exec(d.msg)?.[1] ?? d.code),
    tsStatus: m.ts?.status ?? null, buildError: m.buildError ? String(m.buildError).split("\n")[0].slice(0, 200) : null,
    label: label ? { kind: label.kind, why: label.why } : null,
    // drafted modes: the drafts the tooling redid over this case's edited program (h.redraft), judged against those
    redrafted: m.redrafted ? m.redrafted.map(x => x.file) : null, redraftError: m.redraftError ?? null,
    runtime: m.runtime ? { outcome: m.runtime.outcome, failed: (m.runtime.failed ?? []).map(f => f.name), errors: (m.runtime.errors ?? []).map(e => e.text).slice(0, 3), warnings: (m.runtime.warnings ?? []).map(e => e.text).slice(0, 3), error: m.runtime.error ? String(m.runtime.error).split("\n")[0].slice(0, 200) : null, stopped: m.runtime.stopped ?? null, why: m.runtime.why ?? null } : null,
    note: note?.text ?? null, actionability: note?.actionability ?? (rxCaught ? (rx === "exact" ? "direct" : "on-edit") : null),
  };
}

