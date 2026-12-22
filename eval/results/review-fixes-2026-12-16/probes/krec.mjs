export default async t => {
  for (const b of await t.page.$$(".inc")) await b.click();
  await t.settle(); await t.show("each clicked");
  await t.click(".sw"); await t.show("user replaced (1st: key={user}, 3rd: key={user.id})");
  await t.click(".nx"); await t.show("row 2 (2nd)");
};
