const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: () => void) { f() }
export action hof(o: any, f: any) { o(f) }
export fn hofF(o: any, f: any) => o(f)
export action hofK(o: any, f: any) { o.k(f) }
export action got(o: any) { let g = o.get(); g() }
export action got2(o: any) { o.get()() }
export fn pick(o: any) => o.k
export action viaPick(o: any) { pick(o)() }
export fn same(o: any) => o
export action viaSame(o: any) { same(o)() }
export action wrapped(o: any) { let p = { inner: o }; p.inner.k() }
export action wrapped2(o: any) { let p = [o]; p[0]() }
`;
const names = ["count", "bump", "invoke", "hof", "hofF", "hofK", "got", "got2", "pick", "viaPick", "same", "viaSame", "wrapped", "wrapped2"];
const loop = (s) => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
for (const s of ["hof(invoke, bump)", "hofF(invoke, bump)", "hofK({ k: invoke }, bump)", "got({ get: () => bump })", "got2({ get: () => bump })", "viaPick({ k: bump })", "viaSame(bump)", "wrapped({ k: bump })", "wrapped2(bump)"]) add(s, loop(s), W);
for (const s of ["hof(invoke, () => 0)", "hofK({ k: invoke, o: bump }, () => 0)", "got({ get: () => () => 0, o: bump })", "viaPick({ k: () => 0, o: bump })"]) add("control " + s, loop(s), []);
export default out;
