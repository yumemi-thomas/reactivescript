// Item 2 (2026-12-18, follow-ups 3): a field taken from a list item that sits beside a writer (MO-10k). A list method's
// callback (`forEach`, `map`, `filter`, `find`, `findIndex`, `findLast`, `findLastIndex`, `some`, `every`, `flatMap`) is given
// an item first: from a list written here (through `let`s and choices, no spread), its first parameter is each item as it is,
// so `r.k` is each item's `k`, where it was every function the list holds. Stored into a source (`held`, then `$1.k()`) and
// called in the effect (`loop`). "safe" rows were refused before; "unsafe" rows are their pairs, refused before and after;
// "refused, conservatively" rows keep the old reading (a list not written here, `reduce`, a spread).
const leaf = `export source count := 0
export source f := { k: () => 0 }
export source xs := [{ k: () => 0 }]
export action bump() { count := count + 1 }
export action show() { }
`;
const names = ["count", "f", "xs", "bump", "show"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const held = (w) => `effect (count, f) { if ($0 < 4) { $1.k() } }\n<p>{count}</p><button onClick={() => { ${w} }}>x</button>`;
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const rows = [
  ["held safe an item's field", held("[{ k: show, j: bump }].forEach(r => { f := { k: r.k } })"), []],
  ["held unsafe an item's field", held("[{ k: bump, j: show }].forEach(r => { f := { k: r.k } })"), W],
  ["held unsafe the second item's field", held("[{ k: show }, { k: bump }].forEach(r => { f := { k: r.k } })"), W],
  ["held safe map", held("[{ k: show, j: bump }].map(r => { f := { k: r.k } })"), []],
  ["held safe find", held("[{ k: show, j: bump }].find(r => { f := { k: r.k }; return true })"), []],
  ["held unsafe flatMap", held("[{ k: bump, j: show }].flatMap(r => { f := { k: r.k }; return [] })"), W],
  ["held safe a let of a list", held("let ys = [{ k: show, j: bump }]; ys.forEach(r => { f := { k: r.k } })"), []],
  ["held unsafe a choice of lists", held("let ys = count > 1 ? [{ k: show }] : [{ k: bump }]; ys.forEach(r => { f := { k: r.k } })"), W],
  ["held safe a deeper path", held("[{ o: { k: show }, j: bump }].forEach(r => { f := { k: r.o.k } })"), []],
  ["held unsafe a deeper path", held("[{ o: { k: bump }, j: show }].forEach(r => { f := { k: r.o.k } })"), W],
  ["held unsafe the item whole", held("[{ k: bump }].forEach(r => { f := r })"), W],
  ["held unsafe the list, third", held("[{ k: show, j: bump }].forEach((r, i, a) => { f := { k: a[0].j } })"), W],
  ["refused, conservatively: held a spread list", held("[...[{ k: show, j: bump }]].forEach(r => { f := { k: r.k } })"), W],
  ["refused, conservatively: held reduce", held("[{ k: show, j: bump }].reduce((acc, r) => { f := { k: r.k }; return acc }, 0)"), W],
  ["safe held a source's list (by mention; it holds no writer)", held("xs.forEach(r => { f := { k: r.k } })"), []],
  ["loop safe an item's field called", loop("[{ k: show, j: bump }].forEach(r => r.k())"), []],
  ["loop unsafe an item's field called", loop("[{ k: bump, j: show }].forEach(r => r.k())"), W],
  ["loop safe a block callback", loop("[{ k: show, j: bump }].forEach(r => { r.k() })"), []],
  ["loop unsafe a block callback", loop("[{ k: bump, j: show }].forEach(r => { r.k() })"), W],
  ["loop safe a let of a list", loop("let ys = [{ k: show, j: bump }]; ys.some(r => { r.k(); return false })"), []],
  ["loop unsafe the list, third", loop("[{ k: show, j: bump }].forEach((r, i, a) => a[0].j())"), W],
  ["loop unsafe the item whole", loop("[bump].forEach(r => r())"), W],
  ["loop safe the item whole", loop("[show].forEach(r => r())"), []],
  ["refused, conservatively: loop reduce", loop("[{ k: show, j: bump }].reduce((acc, r) => { r.k(); return acc }, 0)"), W],
  ["refused, conservatively: loop a spread list", loop("[...[{ k: show, j: bump }]].forEach(r => r.k())"), W],
];
export default rows.map(([id, body, want]) => ({ id, leaf, body, want, names, localOnly: id.includes("held") }));
