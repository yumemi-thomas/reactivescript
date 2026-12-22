// Wave 3: O-3/O-4a/O-4b lifetimes. UNSAFE iff a closure over App's `n` ends up in the module-level `kept`.
const lib = `export source count := 0
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action ignore(f: any) { }
export action invoke(f: any) { f() }
export action relay(send: any, read: any) { send(read) }
export action relayAns(send: any, read: any) { register(send(read)) }
export action viaClosKeep(read: any) { let r = () => { kept := [...kept, read] }; r() }
export action viaClosReg(read: any) { let r = () => register(read); r() }
export action viaChoiceKeep(read: any, c: boolean) { let g = c ? register : ignore; g(read) }
export action relayChoice(send: any, read: any, c: boolean) { let g = c ? send : ignore; g(read) }
export action relayClos(send: any, read: any) { let r = () => send(read); r() }
export action relayRec(send: any, read: any) { send({ k: read }) }
export action relay3(send: any, read: any) { send(0, 1, read) }
export fn handBack(send, read) => send(read)
export action mkReg() { return (g: any) => { register(g) } }
export fn wrapK(g) => ({ k: g })
export action regField(o: any) { register(o.k) }
export action regThunk(t: any) { register(t()) }
`;
const names = ["count", "kept", "register", "ignore", "invoke", "relay", "relayAns", "viaClosKeep", "viaClosReg", "viaChoiceKeep", "relayChoice", "relayClos", "relayRec", "relay3", "handBack", "mkReg", "wrapK", "regField", "regThunk"];
const R = ["REGION_ESCAPE"];
const app = s => `source n := 0\n<button onClick={() => { ${s} }}>{n}{kept.length}</button>`;
const rows = [
  ["L1 unsafe register(() => n)", "register(() => n)", R],
  ["L2 safe ignore(() => n)", "ignore(() => n)", []],
  ["L3 unsafe relay(register, () => n)", "relay(register, () => n)", R],
  ["L4 safe relay(ignore, () => n)", "relay(ignore, () => n)", []],
  ["L5 safe relay(invoke, () => n)", "relay(invoke, () => n)", []],
  ["L6 unsafe viaClosKeep(() => n)", "viaClosKeep(() => n)", R],
  ["L7 unsafe viaClosReg(() => n)", "viaClosReg(() => n)", R],
  ["L8 unsafe viaChoiceKeep(() => n, true)", "viaChoiceKeep(() => n, true)", R],
  ["L9 unsafe relayChoice(register, () => n, true)", "relayChoice(register, () => n, true)", R],
  ["L10 unsafe relayClos(register, () => n)", "relayClos(register, () => n)", R],
  ["L11 unsafe relayAns(identity, () => n): the answer is kept", "relayAns((g) => g, () => n)", R],
  ["L12 safe relayAns(g => () => 0, () => n)", "relayAns((g) => () => 0, () => n)", []],
  ["L13 unsafe handBack(identity, () => n) then register", "let x = handBack((g) => g, () => n); register(x)", R],
  ["L14 unsafe relay(g => register(g), () => n)", "relay((g) => register(g), () => n)", R],
  ["L15 unsafe relay(rest → register)", "relay((...gs) => register(gs[0]), () => n)", R],
  ["L16 unsafe relay3((a, ...gs) => register(gs[1]))", "relay3((a, ...gs) => register(gs[1]), () => n)", R],
  ["L17 unsafe relay3((a, b, g) => register(g))", "relay3((a, b, g) => register(g), () => n)", R],
  ["L18 safe relay3((g) => register(g)): position 0 is a number", "relay3((g) => register(g), () => n)", []],
  ["L19 unsafe relayRec(r => register(r.k), () => n)", "relayRec((r) => register(r.k), () => n)", R],
  ["L20 unsafe mkReg()(() => n)", "mkReg()(() => n)", R],
  ["L21 unsafe relay(mkReg(), () => n)", "relay(mkReg(), () => n)", R],
  ["L22 unsafe regField(wrapK(() => n))", "regField(wrapK(() => n))", R],
  ["L23 unsafe regField({ k: () => n })", "regField({ k: () => n })", R],
  ["L24 safe regField({ k: () => 0, j: () => n })", "regField({ k: () => 0, j: () => n })", []],
  ["L25 unsafe regThunk(() => () => n)", "regThunk(() => () => n)", R],
  ["L26 unsafe relay(let alias of register)", "let o = register; relay(o, () => n)", R],
  ["L27 unsafe a record's field", "let r = { reg: register }; r.reg(() => n)", R],
  ["L28 unsafe list forEach", "[register].forEach(f => { f(() => n) })", R],
  ["L29 unsafe closure kept through a record value", "register(wrapK(() => n).k)", R],
  ["L30 safe a value, not a closure", "let v = n; register(() => v)", []],
];
export default rows.map(([id, s, want]) => ({ id, lib, names, body: app(s), want }));
