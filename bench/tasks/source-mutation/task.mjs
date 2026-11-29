// A source's value changed in place (`rows.push(2)`): nothing is told that it changed (W-1, W-6). Solid: mutating a
// signal's array, or a store outside its setter.
const click = async h => { const base = await h.serve(); const page = await h.open(base); await page.click(".add"); await new Promise(r => setTimeout(r, 300)); h.check("the view follows the click", /3 rows/.test(await h.text(page)), await h.text(page)); };
export default {
  title: "A list in a source: changed by a write, never in place",
  types: [
    { name: "a row keeps its type in the child", edit: ["<li>{it.name}</li>", "<li>{it.title}</li>"], expect: /TS2339|TS2551/ },
  ],
  bad: [
    { name: "the source's array pushed to in a handler: the view never hears of it", edit: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "rows.push({ id: 3, name: \"fig\" })"], expect: "MUTATION_IN_PLACE" },
    { name: "a prop's array sorted in place while the view computes: the parent's source is reordered under it", edit: ["props.items.toSorted(", "props.items.sort("], expect: "MUTATION_IN_PLACE" },
    { name: "a row's field assigned through a local alias", edit: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "let first = rows[0]; first.name := \"plum\""], expect: "WRITE_TO_NON_SOURCE" },
    { name: "the list spliced inside a functional write's own argument", edit: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "rows := rs => rs.reverse()"], expect: "MUTATION_IN_PLACE" },
    { name: "a row's list pushed to in a loop's turn: the turn is the row itself (02 W-1a, 2026-11-29: the final review's F4)", edit: ["source rows: Item[] := [{ id: 1, name: \"pear\" }, { id: 2, name: \"apple\" }]", "source rows: { id: number; name: string; tags: string[] }[] := [{ id: 1, name: \"pear\", tags: [] }, { id: 2, name: \"apple\", tags: [] }]"], edit2: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "for (const r of rows) { r.tags.push(\"new\") }"], expect: "MUTATION_IN_PLACE" },
    { name: "…in the callback of forEach: its parameter is the row too (02 W-1a, 2026-11-29: the second review's N5)", edit: ["source rows: Item[] := [{ id: 1, name: \"pear\" }, { id: 2, name: \"apple\" }]", "source rows: { id: number; name: string; tags: string[] }[] := [{ id: 1, name: \"pear\", tags: [] }, { id: 2, name: \"apple\", tags: [] }]"], edit2: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "rows.forEach((r) => { r.tags.push(\"new\") })"], expect: "MUTATION_IN_PLACE" },
    { name: "…on the row find answers", edit: ["source rows: Item[] := [{ id: 1, name: \"pear\" }, { id: 2, name: \"apple\" }]", "source rows: { id: number; name: string; tags: string[] }[] := [{ id: 1, name: \"pear\", tags: [] }, { id: 2, name: \"apple\", tags: [] }]"], edit2: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "let r = rows.find((x) => x.id == 1); if (r) { r.tags.push(\"new\") }"], expect: "MUTATION_IN_PLACE" },
    { name: "…on a row of a shallow copy, written back: the list is new, its rows are the source's", edit: ["source rows: Item[] := [{ id: 1, name: \"pear\" }, { id: 2, name: \"apple\" }]", "source rows: { id: number; name: string; tags: string[] }[] := [{ id: 1, name: \"pear\", tags: [] }, { id: 2, name: \"apple\", tags: [] }]"], edit2: ["rows := rs => [...rs, { id: len(rs) + 1, name: \"fig\" }]", "let copy = [...rows]; copy[0].tags.push(\"new\"); rows := copy"], expect: "MUTATION_IN_PLACE" },
    { name: "a Date held by a source changed by its setter: no reader hears of it (02 W-1a, 06 ST-1: the second review's N3)", edit: ["stamp := new Date(Date.UTC(2001, 0, 1))", "stamp.setUTCFullYear(2001)"], expect: "MUTATION_IN_PLACE" },
  ],
  async run(h) {
    const base = await h.serve(); const page = await h.open(base);
    h.check("mounted, sorted for display", await h.until(async () => /2 rows\s*apple\s*pear/.test(await h.text(page))), await h.text(page));
    h.check("a Date held by a source is read through its own methods (06 ST-1: held as a value, not in a store)", (await h.text(page, ".stamp")) === "1970", await h.text(page, ".stamp"));
    await page.click(".add");
    h.check("a write adds a row; the sorted view follows; the source's own order is untouched", await h.until(async () => /3 rows\s*apple\s*fig\s*pear/.test(await h.text(page))), await h.text(page));
    h.check("…and a new Date written is shown", await h.until(async () => (await h.text(page, ".stamp")) === "2001"), await h.text(page, ".stamp"));
    h.check("no console errors or warnings", h.problems.length === 0, h.problems);
  },
};
