// Solid Primitives: 40 mistakes with upstream @solid-primitives packages in a notes desk (fields: apps/query/cases.mjs).
// Client-rendered: the server-rendering forms of these primitives are exercised by the tracker app's native ports.
const E = (from, to, file = "main.rx") => [file, from, to];
const BUS_EFFECT = '  effect (props.note.id) {\n    let stop = makeEventListener(bus, "reload", () => { reloads := n => n + 1 })\n    return () => { stop() }\n  }\n';
const FLASH_EFFECT = '  effect (flash) {\n    if ($0 != "") {\n      let stop = makeTimer(() => { flash := "" }, 300, later)\n      return () => { stop() }\n    }\n  }\n';
const BOX_EFFECT = "  effect (box) {\n    if ($0 != undefined) {\n      sizes.observe($0)\n      return () => { sizes.unobserve($0) }\n    }\n  }\n";
const END_EFFECT = "  effect (end) {\n    if ($0 != undefined) {\n      more.add($0)\n      return () => { more.remove($0) }\n    }\n  }\n";
const SEARCH = "  search = debounce((q: string) => { query := q }, 150)\n";
const SAVE_KEY = '  saveKey = createShortcut(["Control", "S"], () => { save() }, { preventDefault: true })\n';
const TEXTAREA = '<textarea class="body" ref={(el: HTMLTextAreaElement) => { box := el }} value={body} onInput={(e) => { body := e.currentTarget.value }} />';

export default {
  cases: [
    // ---- event-listener
    { id: "p01", cat: "cleanup", harm: "leak", expect: ["DISPOSER_DROPPED"], title: "the bus listener's effect drops what makeEventListener answers (it is never removed)",
      edits: [E(BUS_EFFECT, '  effect (props.note.id) {\n    makeEventListener(bus, "reload", () => { reloads := n => n + 1 })\n  }\n')] },
    { id: "p02", cat: "cleanup", harm: "leak", expect: ["IO_IN_REACTIVE"], title: "the bus listener is added in the component body with makeEventListener (no owner removes it)",
      edits: [E(BUS_EFFECT, '  stopReload = makeEventListener(bus, "reload", () => { reloads := n => n + 1 })\n')] },
    { id: "p03", cat: "cleanup", harm: "leak", expect: ["DISPOSER_DROPPED"], title: "a listener is added each time the editor gets focus, and never removed",
      edits: [E(TEXTAREA, TEXTAREA.replace(" />", ' onFocus={() => { makeEventListener(bus, "reload", () => { reloads := n => n + 1 }) }} />'))] },
    { id: "p04", cat: "props", harm: "silent", expect: [], title: "the offline listener's event name is misspelled",
      edits: [E('createEventListener(win, "offline"', 'createEventListener(win, "ofline"')] },
    { id: "p05", cat: "init", harm: "leak", expect: ["INSTANTIATION_NOT_BOUND"], title: "createEventListener is called in a click handler (a listener per click, owned by nothing)",
      edits: [E("onClick={() => { selected := n.id }}", 'onClick={() => { selected := n.id; createEventListener(win, "offline", () => { online := false }) }}')] },
    // ---- resize-observer
    { id: "p06", cat: "init", harm: "leak", expect: ["INSTANTIATION_NOT_BOUND"], title: "a new resize observer is made inside the effect each time the element changes",
      edits: [E(BOX_EFFECT, "  effect (box) {\n    if ($0 != undefined) {\n      let s = makeResizeObserver((entries: ResizeObserverEntry[]) => { width := px(entries[0].contentRect.width) })\n      s.observe($0)\n    }\n  }\n"), E("  sizes = makeResizeObserver((entries: ResizeObserverEntry[]) => { width := px(entries[0].contentRect.width) })\n", "")] },
    { id: "p07", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE"], title: "the element is observed from the component body, before its ref is set",
      edits: [E(BOX_EFFECT, "  observing = sizes.observe(box)\n")] },
    { id: "p08", cat: "props", harm: "crash", expect: [], title: "the resize callback reads borderBoxSize as if it were one box (it is a list)",
      edits: [E("width := px(entries[0].contentRect.width)", "width := px(entries[0].borderBoxSize.inlineSize)")] },
    { id: "p09", cat: "timing", harm: "crash", expect: [], title: "the observe effect has no guard for the element not being there yet",
      edits: [E(BOX_EFFECT, "  effect (box) {\n    sizes.observe($0)\n    return () => { sizes.unobserve($0) }\n  }\n")] },
    // ---- timer
    { id: "p10", cat: "cleanup", harm: "leak", expect: ["DISPOSER_DROPPED"], title: "the flash is cleared by a timer started in the save action, its cancel dropped",
      edits: [E('      flash := "saved"\n', '      flash := "saved"\n      makeTimer(() => { flash := "" }, 300, later)\n'), E(FLASH_EFFECT, "")] },
    { id: "p11", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE"], title: "the flash timer is started in an equation",
      edits: [E(FLASH_EFFECT, '  hide = flash != "" ? makeTimer(() => { flash := "" }, 300, later) : null\n')] },
    { id: "p12", cat: "cleanup", harm: "leak", expect: ["DISPOSER_DROPPED"], title: "the flash effect starts its timer and returns no cleanup",
      edits: [E(FLASH_EFFECT, '  effect (flash) {\n    if ($0 != "") {\n      let stop = makeTimer(() => { flash := "" }, 300, later)\n    }\n  }\n')] },
    { id: "p13", cat: "init", harm: "crash", expect: ["INSTANTIATION_NOT_BOUND"], title: "the session counter is made inside the header's markup",
      edits: [E('<span class="clock">{ticks > 0 ? "running" : "starting"}</span>', '<span class="clock">{createIntervalCounter(100) > 0 ? "running" : "starting"}</span>')] },
    { id: "p14", cat: "props", harm: "silent", expect: [], title: "the counter's interval is given as a string",
      edits: [E("createIntervalCounter(100)", 'createIntervalCounter("100")')] },
    { id: "p15", cat: "init", harm: "silent", expect: ["SNAPSHOT_INITIALIZER"], title: "the clock reads a source initialized from the counter (it never moves)",
      edits: [E("  ticks = createIntervalCounter(100)\n", "  counter = createIntervalCounter(100)\n  source ticks := counter\n")] },
    { id: "p16", cat: "init", harm: "silent", expect: ["EFFECT_NO_DEPS"], title: "the flash effect lists no dependencies (it runs once, before anything is saved)",
      edits: [E(FLASH_EFFECT, '  effect () {\n    if (flash != "") {\n      let stop = makeTimer(() => { flash := "" }, 300, later)\n      return () => { stop() }\n    }\n  }\n')] },
    // ---- keyboard
    { id: "p17", cat: "init", harm: "silent", expect: ["INSTANTIATION_NOT_BOUND"], title: "the save shortcut is registered each time the editor gets focus",
      edits: [E(SAVE_KEY, ""), E(TEXTAREA, TEXTAREA.replace(" />", ' onFocus={() => { createShortcut(["Control", "S"], () => { save() }, { preventDefault: true }) }} />'))] },
    { id: "p18", cat: "timing", harm: "crash", expect: ["ACTION_CALLED_IN_OWNED_SCOPE"], title: "the shortcut is given the action's call instead of a function",
      edits: [E(SAVE_KEY, '  saveKey = createShortcut(["Control", "S"], save(), { preventDefault: true })\n')] },
    { id: "p19", cat: "props", harm: "silent", expect: [], title: "the shortcut names the modifier `Ctrl` (the key is `Control`)",
      edits: [E('createShortcut(["Control", "S"]', 'createShortcut(["Ctrl", "S"]')] },
    { id: "p20", cat: "props", harm: "crash", expect: [], title: "the Escape shortcut is given a string instead of a list of keys",
      edits: [E('createShortcut(["Escape"]', 'createShortcut("Escape"')] },
    { id: "p21", cat: "async-error", harm: "silent", expect: ["REJECTION_DROPPED"], title: "the shortcut saves through the API directly (no action: a refusal is dropped and nothing re-asks)",
      edits: [E(SAVE_KEY, '  saveKey = createShortcut(["Control", "S"], () => { saveNote(props.note.id, body) }, { preventDefault: true })\n')] },
    // ---- scheduled
    { id: "p22", cat: "init", harm: "silent", expect: ["INSTANTIATION_NOT_BOUND"], title: "a debounced function is made in the input handler (a new one per keystroke: nothing is debounced)",
      edits: [E(SEARCH, ""), E("onInput={(e) => { search(e.currentTarget.value) }}", "onInput={(e) => { debounce((q: string) => { query := q }, 150)(e.currentTarget.value) }}")] },
    { id: "p23", cat: "props", harm: "silent", expect: [], title: "the debounce wait is given as a string",
      edits: [E("{ query := q }, 150)", '{ query := q }, "150")')] },
    { id: "p24", cat: "callback", harm: "crash", expect: [], title: "the debounced callback is given the event and reads its currentTarget later (null by then)",
      edits: [E(SEARCH, "  search = debounce((e: { currentTarget: HTMLInputElement }) => { query := e.currentTarget.value }, 150)\n"), E("onInput={(e) => { search(e.currentTarget.value) }}", "onInput={(e) => { search(e) }}")] },
    { id: "p25", cat: "props", harm: "silent", expect: [], title: "throttle is used where the search needs debounce (the first keystroke is sent at once)",
      edits: [E('import { debounce } from "@solid-primitives/scheduled"', 'import { throttle } from "@solid-primitives/scheduled"'), E("  search = debounce(", "  search = throttle(")] },
    // ---- media
    { id: "p26", cat: "init", harm: "silent", expect: ["SNAPSHOT_KEPT"], title: "the media query's answer is peeked once",
      edits: [E('  compact = createMediaQuery("(max-width: 600px)")\n', '  query600 = createMediaQuery("(max-width: 600px)")\n  compact = peek(query600)\n')] },
    { id: "p27", cat: "props", harm: "silent", expect: [], title: "the media query is written without its parentheses (it never matches)",
      edits: [E('createMediaQuery("(max-width: 600px)")', 'createMediaQuery("max-width: 600px")')] },
    { id: "p28", cat: "init", harm: "silent", expect: ["SNAPSHOT_INITIALIZER"], title: "the layout is a source initialized from the media query",
      edits: [E('  compact = createMediaQuery("(max-width: 600px)")\n', '  narrow = createMediaQuery("(max-width: 600px)")\n  source compact := narrow\n')] },
    // ---- intersection-observer
    { id: "p29", cat: "cleanup", harm: "leak", expect: [], title: "the end of the list is observed and never unobserved",
      edits: [E(END_EFFECT, "  effect (end) {\n    if ($0 != undefined) {\n      more.add($0)\n    }\n  }\n")] },
    { id: "p30", cat: "timing", harm: "crash", expect: ["IO_IN_REACTIVE"], title: "the end of the list is observed from the component body, before its ref is set",
      edits: [E(END_EFFECT, "  watching = more.add(end)\n")] },
    { id: "p31", cat: "callback", harm: "silent", expect: [], title: "the observer's callback loads more on every report, visible or not",
      edits: [E("{ if (entries.some(e => e.isIntersecting)) { limit := n => n + 5 } }", "{ limit := n => n + 5 }")] },
    { id: "p32", cat: "init", harm: "leak", expect: ["INSTANTIATION_NOT_BOUND", "DISPOSER_DROPPED"], title: "an observer is made in the end element's ref callback",
      edits: [E("ref={(el: HTMLElement) => { end := el }}", "ref={(el: HTMLElement) => { makeIntersectionObserver([el], (entries: IntersectionObserverEntry[]) => { if (entries.some(e => e.isIntersecting)) { limit := n => n + 5 } }) }}")] },
    // ---- active-element
    { id: "p33", cat: "init", harm: "silent", expect: ["SNAPSHOT_KEPT"], title: "the active element is peeked once",
      edits: [E("  active = createActiveElement()\n", "  activeNow = createActiveElement()\n  active = peek(activeNow)\n")] },
    { id: "p34", cat: "init", harm: "crash", expect: ["INSTANTIATION_NOT_BOUND"], title: "createActiveElement is called inside the markup",
      edits: [E('{active != undefined && active == box ? "editing" : "idle"}', '{createActiveElement() == box ? "editing" : "idle"}')] },
    { id: "p35", cat: "props", harm: "silent", expect: [], title: "the focus test compares the active element with the note instead of the textarea",
      edits: [E("active != undefined && active == box ?", "active != undefined && active == props.note ?")] },
    // ---- combined
    { id: "p36", cat: "identity", harm: "silent", expect: [], title: "the editor is not keyed by note: its draft and listeners stay with the first note opened",
      edits: [E("        {for n in [current] { <Editor note={n} onSaved={saved} /> }}", "        <Editor note={current} onSaved={saved} />")] },
    { id: "p37", cat: "async-error", harm: "crash", expect: ["UNCAUGHT_ACTION_FAILURE"], title: "the save has no try/catch (the shortcut's save fails out of the handler)",
      edits: [E("    try {\n      await saveNote(props.note.id, body)\n      flash := \"saved\"\n      props.onSaved()\n    } catch (e) {\n      error := e.message\n    }", "    await saveNote(props.note.id, body)\n    flash := \"saved\"\n    props.onSaved()")] },
    { id: "p38", cat: "key-stale", harm: "silent", expect: [], title: "after a save the notes are not re-asked: the editor compares with the old body and stays unsaved",
      edits: [E("  action saved() { refresh notes }", "  action saved() { }")] },
    { id: "p39", cat: "cleanup", harm: "leak", expect: ["IO_IN_REACTIVE"], title: "a keydown listener made by hand in the body instead of a shortcut",
      edits: [E('  closeKey = createShortcut(["Escape"], () => { selected := null })\n', '  closeKey = makeEventListener(win, "keydown", (e: KeyboardEvent) => { if (e.key == "Escape") { selected := null } })\n')] },
    { id: "p40", cat: "timing", harm: "leak", expect: ["IO_IN_REACTIVE"], title: "the list is polled by a repeating timer started in the component body",
      edits: [E("  action saved() { refresh notes }\n", "  action saved() { refresh notes }\n  poll = makeTimer(() => { saved() }, 1000, setEvery)\n"), E('import { win, later, px } from "./host.js"', 'import { win, later, px, setEvery } from "./host.js"'), E("export const px = n => Math.round(n);", "export const px = n => Math.round(n);\nexport const setEvery = (...a) => setInterval(...a);", "host.js"), E("export declare function px(n: number): number;", "export declare function px(n: number): number;\nexport declare const setEvery: typeof setInterval;", "host.d.ts"), E("export pure fn px(...)", "export pure fn px(...)\nexport const setEvery", "host.d.rx")] },
  ],
  controls: [
    { id: "pc01", mirrors: "p01", title: "the bus listener's effect returns the remover itself", edits: [E(BUS_EFFECT, '  effect (props.note.id) {\n    let stop = makeEventListener(bus, "reload", () => { reloads := n => n + 1 })\n    return stop\n  }\n')] },
    { id: "pc02", mirrors: "p10", title: "the flash timer's delay is a module constant", edits: [E("component Editor(", "flashMs = 300\n\ncomponent Editor("), E('makeTimer(() => { flash := "" }, 300, later)', 'makeTimer(() => { flash := "" }, flashMs, later)')] },
    { id: "pc03", mirrors: "p17", title: "the save shortcut's keys are a module constant", edits: [E("component Editor(", 'saveKeys = ["Control", "S"]\n\ncomponent Editor('), E('createShortcut(["Control", "S"]', "createShortcut(saveKeys")] },
    { id: "pc04", mirrors: "p22", title: "the debounced search is a named handler made once in the body", edits: [E(SEARCH, "  search = debounce((q: string) => { query := q.trim() }, 150)\n")] },
    { id: "pc05", mirrors: "p26", title: "the media query string is a module constant", edits: [E("component Editor(", 'narrowQuery = "(max-width: 600px)"\n\ncomponent Editor('), E('createMediaQuery("(max-width: 600px)")', "createMediaQuery(narrowQuery)")] },
    { id: "pc06", mirrors: "p30", title: "the end is observed in its effect through a local", edits: [E(END_EFFECT, "  effect (end) {\n    if ($0 != undefined) {\n      let el = $0\n      more.add(el)\n      return () => { more.remove(el) }\n    }\n  }\n")] },
    { id: "pc07", mirrors: "p33", title: "the focus test is an equation of the active element", edits: [E("  active = createActiveElement()\n", "  active = createActiveElement()\n  focused = active != undefined && active == box\n"), E('{active != undefined && active == box ? "editing" : "idle"}', '{focused ? "editing" : "idle"}')] },
    { id: "pc08", mirrors: "p37", title: "the save catches at the await", edits: [E("    try {\n      await saveNote(props.note.id, body)\n      flash := \"saved\"\n      props.onSaved()\n    } catch (e) {\n      error := e.message\n    }", "    let r = await saveNote(props.note.id, body) catch (e) => null\n    if (r == null) { error := \"someone else changed this note\" } else {\n      flash := \"saved\"\n      props.onSaved()\n    }")] },
    { id: "pc09", mirrors: "p36", title: "the editor keyed by a filter of the notes", edits: [E("        {for n in [current] { <Editor note={n} onSaved={saved} /> }}", "        {for n in notes.filter(x => x.id == selected) { <Editor note={n} onSaved={saved} /> }}")] },
    { id: "pc10", mirrors: "p05", title: "an offline listener made once in the editor's body", edits: [E("  active = createActiveElement()\n", '  active = createActiveElement()\n  lost = createEventListener(win, "offline", () => { error := "offline: not saved yet" })\n')] },
  ],
};
