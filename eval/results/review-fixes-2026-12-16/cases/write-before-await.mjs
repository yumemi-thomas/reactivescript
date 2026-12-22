const files = { "api.js": "", "api.d.rx": "export fn send(n: number): Promise<number>\nexport fn ping(n: number): void\nexport fn later(f: () => void): void\n" };
const two = (child, parent, use) => `import { send, ping, later } from "./api.js"
component Dialog(props: { onSave: () => void; onClose: () => void }) {
  source open := true
${child}
}
export default component App() {
  source shown := true
  source name := "a"
  action save() { try { await send(1) } catch {} }
  action quick() { name := "b" }
${parent}
  <div>{shown ? 1 : 2}{name}${use}</div>
}`;
const b = (body) => `  <button onClick={() => { ${body} }}>{open ? 1 : 2}</button>`;
const D = (s, c = "{() => {}}") => `<Dialog onSave=${s} onClose=${c} />`;
const W = "WRITE_BEFORE_AWAIT";
export default [
 ["prop: awaiting action", W, two(b("open := false; props.onSave()"), "", D("{save}")), files],
 ["prop: launch, then the write", W, two(b("props.onSave(); open := false"), "", D("{save}")), files],
 ["prop: arrow that launches", W, two(b("open := false; props.onSave()"), "", D("{() => save()}")), files],
 ["prop: statement arrow that launches", W, two(b("open := false; props.onSave()"), "", D("{() => { save() }}")), files],
 ["prop: through an action of the component", W, two("  action submit() { props.onSave() }\n" + b("open := false; submit()"), "", D("{save}")), files],
 ["prop: one of two applications awaits", W, two(b("open := false; props.onSave()"), "", D("{quick}") + D("{save}")), files],
 ["prop forwarded twice", W, `import { send } from "./api.js"
component In(props: { go: () => void }) {
  source open := true
  <button onClick={() => { open := false; props.go() }}>{open ? 1 : 2}</button>
}
component Mid(props: { go: () => void }) { <In go={props.go} /> }
export default component App() {
  action save() { try { await send(1) } catch {} }
  <Mid go={save} />
}`, files],
 ["prop forwarded in an arrow", W, `import { send } from "./api.js"
component In(props: { go: () => void }) {
  source open := true
  <button onClick={() => { open := false; props.go() }}>{open ? 1 : 2}</button>
}
component Mid(props: { go: () => void }) { <In go={() => { props.go() }} /> }
export default component App() {
  action save() { try { await send(1) } catch {} }
  <Mid go={save} />
}`, files],
 ["parent's write before the component's await", W, two("  action go() { props.onClose(); try { await send(1) } catch {} }\n" + b("go()"), "", D("{quick}", "{() => { shown := false }}")), files],
 ["parent's write, an action", W, two("  action go() { props.onClose(); try { await send(1) } catch {} }\n" + b("go()"), "  action close() { shown := false }", D("{quick}", "{close}")), files],
 ["parent's write beside a launch through a prop", W, two(b("props.onClose(); props.onSave()"), "", D("{save}", "{() => { shown := false }}")), files],
 ["inline action awaits", W, two(b("open := false; action { try { await send(1) } catch {} }"), "", D("{quick}")), files],
 ["inline action awaits, the write after it", W, two(b("action { try { await send(1) } catch {} } open := false"), "", D("{quick}")), files],
 ["parent's write, an arrow that calls an action", W, two("  action go() { props.onClose(); try { await send(1) } catch {} }\n" + b("go()"), "  action close() { shown := false }", D("{quick}", "{() => close()}")), files],
 ["prop: arrow that launches on a condition", W, two(b("open := false; props.onSave()"), "", D("{() => shown && save()}")), files],
 ["sync: arrow that calls a sync action", "", two(b("open := false; props.onSave()"), "", D("{() => quick()}")), files],
 // controls
 ["sync: prop given a sync action", "", two(b("open := false; props.onSave()"), "", D("{quick}")), files],
 ["sync: prop given an arrow that writes", "", two(b("open := false; props.onSave()"), "", D("{() => { name := \"c\" }}")), files],
 ["sync: prop given a plain JS call", "", two(b("open := false; props.onSave()"), "", D("{() => { ping(1) }}")), files],
 ["sync: inline action does not await", "", two(b("open := false; action { ping(1) }"), "", D("{quick}")), files],
 ["sync: parent's write in a sync action", "", two("  action go() { props.onClose(); ping(1) }\n" + b("go()"), "", D("{quick}", "{() => { shown := false }}")), files],
 ["parent's write after the await", "", two("  action go() { try { await send(1); props.onClose() } catch {} }\n" + b("go()"), "", D("{quick}", "{() => { shown := false }}")), files],
 ["onFlush around the parent's write", "", two("  action go() { onFlush(() => { props.onClose() }); try { await send(1) } catch {} }\n" + b("go()"), "", D("{quick}", "{() => { shown := false }}")), files],
 ["onFlush around the write, prop launches", "", two(b("onFlush(() => { open := false }); props.onSave()"), "", D("{save}")), files],
 ["guess beside an inline action", "", two("  action go() { guess open := false; try { await send(1) } catch {} }\n" + b("go()"), "", D("{quick}")), files],
 ["different arms", "", two(b("if (open) { open := false } else { props.onSave() }"), "", D("{save}")), files],
 ["prop launched in setTimeout", "", two(b("open := false; later(() => { props.onSave() })"), "", D("{save}")), files],
 ["another component's prop of the same name", "", `import { send } from "./api.js"
component A(props: { go: () => void }) {
  source open := true
  <button onClick={() => { open := false; props.go() }}>{open ? 1 : 2}</button>
}
component B(props: { go: () => void }) { <button onClick={props.go}>b</button> }
export default component App() {
  action save() { try { await send(1) } catch {} }
  action quick() {}
  <div><A go={quick} /><B go={save} /></div>
}`, files],
];
