// Replays captured `rxc conform` batches through execFileSync, as ref/handlers.ts does, ITER times each, one at a time.
// Prints a line per round with the slowest spawn; a spawn past 20 s is a stall (the watcher samples it first).
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
const [dir, bin, iter] = process.argv.slice(2);
const inputs = readdirSync(dir).sort().map(f => readFileSync(dir + "/" + f, "utf8"));
let n = 0, worst = 0;
for (let k = 0; k < +iter; k++) {
  let roundWorst = 0;
  for (const input of inputs) {
    const t = Date.now();
    const out = execFileSync(bin, ["conform"], { input, maxBuffer: 1 << 30 });
    JSON.parse(out.toString());
    const ms = Date.now() - t; n++; roundWorst = Math.max(roundWorst, ms); worst = Math.max(worst, ms);
  }
  console.log(`round ${k + 1}: ${inputs.length} spawns, slowest ${roundWorst} ms`);
}
console.log(`${n} spawns, slowest ${worst} ms`);
