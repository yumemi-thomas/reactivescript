// A save that the server refuses.
export class Refused extends Error { constructor(m) { super(m); this.name = "Refused"; } }
export async function save(x) { await new Promise(r => setTimeout(r, 10)); throw new Refused(`refused ${x}`); }
