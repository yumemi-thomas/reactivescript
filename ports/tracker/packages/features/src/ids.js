// A new issue's id, made in the browser before the server sees the issue (the server keeps it when it is free), so a
// declined create can be shown again with the same id.
let n = 0;
export function mintId() { return 100000 + (Date.now() % 1000000) * 10 + (n++ % 10); }
