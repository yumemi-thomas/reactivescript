export default async t => {
  const notes = async () => console.log("   notes", await t.page.evaluate(() => JSON.stringify(globalThis.notes)), await t.asked());
  const all = async (kind, f) => { for (const [n, what] of await t.page.evaluate(k => server.out.filter(q => !q.done && q.kind === k).map(q => [q.n, q.what]), kind)) await t.answer(n, f(what)); };
  await t.show("first"); await t.answer(0, "rowA"); await t.page.fill("input", "draftA"); await t.settle(); await t.show("typed"); await notes();
  await t.click(".ab"); await t.show("B then A in one handler: keeps"); await notes();
  await t.click(".save"); await t.click(".b"); await t.show("to B (row B out)"); await notes();
  await t.page.fill("input", "typed while B loads", { timeout: 1000 }).catch(() => console.log("   no input")); await t.settle(); await t.show("typed during");
  await t.click(".a"); await t.show("back to A before B loads"); await notes();
  await all("row", w => "row" + w + "'"); await t.show("rows answered"); await notes();
  await all("send", () => "SAVED"); await t.show("save answered");
  await t.click(".b"); await all("row", () => "rowB"); await t.show("B shown");
  await t.click(".a"); await all("row", () => "rowA3"); await t.show("A again: fresh draft"); await notes();
  await t.page.evaluate(() => globalThis.dispose()); await t.settle(); await notes();
};
