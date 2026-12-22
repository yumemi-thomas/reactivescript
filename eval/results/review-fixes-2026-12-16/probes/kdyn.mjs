export default async t => {
  await t.answer(0, { k: "one", name: "Ann" }); await t.show("a string key"); await t.page.click(".inc"); await t.settle(); await t.show("clicked");
  await t.click(".nx"); await t.answer(1, { k: { id: 2 }, name: "Bob" }); await t.show("a record key");
};
