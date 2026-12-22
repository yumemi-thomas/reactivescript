import path from "node:path"; process.env.MISUSE_OUT ??= path.join(import.meta.dirname, "out");
const h = await import("/Users/thomas/dev/reactivescript/bench/misuse/lib/harness.mjs"); h.workspace(); 
import { copyFileSync, chmodSync } from "node:fs"; const n = path.join(process.env.MISUSE_OUT, "rxc-cur"); copyFileSync("/Users/thomas/dev/reactivescript/compiler/target/release/rxc", n); chmodSync(n, 0o755); console.log(h.sha(n));
