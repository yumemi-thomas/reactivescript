export const row = k => server.ask("row", k);
export const send = k => server.ask("send", k);
export const note = m => (globalThis.notes ??= []).push(m);