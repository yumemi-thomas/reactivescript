// `rxc conform`, bounded: what a suite asks of the crate, or an error that says what stopped. A child that does not answer
// in time is looked at before it is killed — its state, its CPU, what it had read and written, its stack — and its input is
// kept beside that, so the same batch can be run again by hand. It is not tried again: a batch that stalls once fails the
// run (2026-12-19; `handlers.ts` waited for ever on a child that used no CPU, once in about 20 runs, and left nothing to
// look at: eval/results/callback-followups-3-2026-12-18/stall).
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const STALLED = process.env.RX_STALLED ?? join(fileURLToPath(new URL(".", import.meta.url)), "../compiler/target/stalled");
const said = (cmd: string, args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 10_000 }); return r.error ? `${cmd}: ${r.error.message}\n` : r.stdout + r.stderr; };

/** Answers of `bin conform` for `requests`. `what` names the batch in an error; `seconds` is its limit (60). */
export async function conform<T = any>(bin: string, requests: unknown[], what: string, seconds = 60): Promise<T[]> {
  const input = JSON.stringify(requests), t = Date.now();
  const child = spawn(bin, ["conform"], { stdio: ["pipe", "pipe", "pipe"] });
  const out: Buffer[] = [], err: Buffer[] = [];
  child.stdout.on("data", d => out.push(d)); child.stderr.on("data", d => err.push(d));
  child.stdin.on("error", () => {});   // it stopped before it had read all: its exit says so
  child.stdin.end(input);
  const fail = (why: string, look: Record<string, string> = {}): Error => {
    const dir = join(STALLED, `${what.replace(/[^\w-]+/g, "-").slice(0, 60)}-${new Date().toISOString().replace(/[:.]/g, "-")}`);
    mkdirSync(dir, { recursive: true });
    for (const [name, text] of Object.entries({ "input.json": input, "stdout.txt": Buffer.concat(out).toString(), "stderr.txt": Buffer.concat(err).toString(), ...look })) writeFileSync(join(dir, name), text);
    return new Error(`${what} (${requests.length} programs, ${input.length} bytes): ${why}\n  kept in ${dir}; again: ${bin} conform < ${join(dir, "input.json")}`);
  };
  return await new Promise<T[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      const pid = String(child.pid), ps = said("ps", ["-o", "pid,ppid,stat,etime,time,rss,command", "-p", `${pid},${process.pid}`]);
      const look = { "ps.txt": ps + said("uptime", []), "sample.txt": process.platform === "darwin" ? said("sample", [pid, "1"]) : said("cat", [`/proc/${pid}/stack`, `/proc/${pid}/wchan`, `/proc/${pid}/status`]), "lsof.txt": said("lsof", ["-p", pid]) };
      const row = ps.split("\n").find(l => l.trim().startsWith(pid + " "))?.trim().split(/\s+/);
      child.removeAllListeners("close");
      const stopped = fail(`no answer in ${seconds} s (pid ${pid}${row ? `, state ${row[2]}, CPU ${row[4]}` : ", gone"}; ${child.stdin.writableLength} bytes of its input still to hand it, ${Buffer.concat(out).length} bytes answered)`, look);
      // a child the kernel holds may not stop even then: it is left behind, and the run ends
      const left = setTimeout(() => { child.unref(); reject(stopped); }, 5000);
      child.on("exit", () => { clearTimeout(left); reject(stopped); });
      child.kill("SIGKILL");
    }, seconds * 1000);
    child.on("error", e => { clearTimeout(timer); reject(fail(e.message)); });
    child.on("close", (code, signal) => {
      clearTimeout(timer);
      if (code !== 0) return reject(fail(`exit ${code ?? signal} after ${Date.now() - t} ms: ${Buffer.concat(err).toString().trim().slice(0, 600)}`));
      try { resolve(JSON.parse(Buffer.concat(out).toString())); } catch (e) { reject(fail(`what it answered is not JSON: ${(e as Error).message}`)); }
    });
  });
}
