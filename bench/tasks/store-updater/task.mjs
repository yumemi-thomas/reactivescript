// A shared store updater reused by two handlers; what is read out of a draft (RFC 09, 09 MO-10i).
export default {
  title: "Solid store: an updater shared by two handlers, and values read out of its draft",
  types: [
    { name: "the draft is the store's type: a field written with another type is refused", edit: ["d.total := d.total + len(d.items)", 'd.total := "many"'], expect: /TS2322|TS2345/ },
    { name: "a row of the draft's items is typed", edit: ["item.qty := item.qty + 1", "item.qty := item.count + 1"], expect: /TS2339|TS2551/ },
    { name: "the store's fields are typed where the view reads them", edit: ["{item.name} × {item.qty}", "{item.name} × {item.quantity}"], expect: /TS2339|TS2551/ },
  ],
  bad: [
    { name: "an effect that writes, through the setter, the field of the store it reads: a loop across instants (02 C-3)", edit: ["effect (cart.total) { setCart((d) => { d.page := 1 }) }", "effect (cart.total) { setCart((d) => { d.total := $0 + 1 }) }"], expect: "EFFECT_WRITES_OWN_SOURCE" },
    { name: "the store written outside its setter", edit: ["onClick={() => { seen := first() }}", "onClick={() => { cart.total := 0 }}"], expect: "WRITE_TO_NON_SOURCE" },
    { name: "the setter called while the view computes", edit: ['<p class="total">total {cart.total}</p>', '<p class="total">total {setCart(restock)}</p>'], expect: "IO_IN_REACTIVE" },
    { name: "an effect on the total that restocks through the store's setter: a loop across instants (02 C-3)", edit: ["  <ul>{for item in cart.items", "  effect (cart.total) { setCart(restock) }\n  <ul>{for item in cart.items"], expect: "EFFECT_WRITES_OWN_SOURCE" },
    { name: "the shared updater also called by hand, with something that is no draft", edit: ["onClick={() => { setCart(restock); setCart(restock) }}", "onClick={() => { restock(cart) }}"], expect: "DRAFT_ESCAPES" },
    { name: "an await inside the updater", edit: ['setCart((d) => { record("items", d.items) })', 'setCart((d) => { await record("items", d.items) })'], expect: "DRAFT_ESCAPES" },
    { name: "a closure made in the updater that writes the draft later", edit: ['setCart((d) => { record("items", d.items) })', 'setCart((d) => { record("later", () => { d.total := 0 }) })'], expect: "DRAFT_ESCAPES" },
  ],
  async run(h) {
    const base = await h.serve(); const page = await h.open(base);
    h.check("mounted", await h.until(async () => /tea × 1.*milk × 2.*total 3/.test(await h.text(page))), await h.text(page));
    await page.click(".keep");
    await page.click(".one");
    h.check("the shared updater, from the first handler", await h.until(async () => /tea × 2.*milk × 3.*total 5/.test(await h.text(page))), await h.text(page));
    await page.click(".two");
    h.check("and twice from the second", await h.until(async () => /tea × 4.*milk × 5.*total 9/.test(await h.text(page))), await h.text(page));
    await page.click(".show");
    h.check("what was read out of the draft is as it was then (a copy, not the live store)", await h.until(async () => (await h.text(page, ".seen")) === '[{"name":"tea","qty":1},{"name":"milk","qty":2}]'), await h.text(page, ".seen"));
    h.check("an effect on one field of the store wrote another, once (02 C-3: a place is a path)", (await h.text(page, ".page")) === "page 1", await h.text(page, ".page"));
    await page.click(".next");
    h.check("a write of the field the effect does not read runs nothing", await h.until(async () => (await h.text(page, ".page")) === "page 2"), await h.text(page, ".page"));
    await page.click(".one");
    h.check("…and a change of the field it reads sends the page back", await h.until(async () => (await h.text(page, ".page")) === "page 1"), await h.text(page, ".page"));
    h.check("no console errors or warnings", h.problems.length === 0, h.problems);
  },
};
