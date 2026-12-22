// A single watch graph for the SDK filesystem and RX-only dependencies.
// Each snapshot replaces its predecessor's subscriptions, including failed
// lookups and directories enumerated by config globs.
const fs = require("node:fs");
const path = require("node:path");
const { createFallback, createScan, listing, lossyWatch } = require("./watch-fallback.js");

const candidate = name => /\.(?:[cm]?[jt]sx?|rx|json)$/i.test(name);
function watch(run) {
  const listen = lossyWatch(fs.watch);
  const fallback = createFallback({ interval: Number(process.env.RX_TSC_POLL_MS) || 1000, warn: console.warn });
  const folders = new Map();
  let timer;
  function schedule() {
    clearTimeout(timer);
    timer = setTimeout(build, 120);
  }
  function build() {
    const next = new Map();
    function folder(dir) {
      if (!next.has(dir)) next.set(dir, { names: new Set(), stems: new Set() });
      return next.get(dir);
    }
    function file(f, stat) {
      if (!f || f.startsWith("\0") || stat?.isDirectory()) return;
      const name = path.basename(f);
      if (!name) return;
      folder(path.dirname(f)).names.add(name);
      if (f.endsWith(".d.rx")) declaration(f);
    }
    function declaration(f) {
      folder(path.dirname(f)).stems.add(path.basename(f, ".d.rx") + ".");
    }
    require("./declarations.js").reset();
    run({ file, directory(dir) { folder(dir).glob = true; }, declaration });
    for (const [dir, old] of folders) {
      old.stop();
      if (!next.has(dir)) { old.watcher?.close(); folders.delete(dir); }
    }
    for (const [dir, f] of next) {
      const wanted = n => f.names.has(n) || f.glob && candidate(n) ||
        [...f.stems].some(s => n.startsWith(s) && /^(?:d\.rx|verified\.json|browser\.verified\.json|browser\.m?js|probe\.(?:m?js|json)|source\.mjs|[cm]?jsx?)$/.test(n.slice(s.length)));
      const read = n => {
        const name = path.join(dir, n);
        const s = fs.statSync(name, { throwIfNoEntry: false });
        return s?.isDirectory() ? "dir" : s ? `${s.mtimeMs}:${s.size}` : "-";
      };
      const scan = createScan(dir);
      const snapshot = names => {
        const values = new Map();
        for (const n of new Set([...f.names, ...names])) {
          if (wanted(n)) values.set(n, read(n));
          else if (f.glob && read(n) === "dir") values.set(n, "dir");
        }
        return values;
      };
      let seen = snapshot(f.glob || f.stems.size ? listing(dir) ?? [] : []);
      f.changed = name => {
        if (!name || wanted(String(name)) || f.glob && fs.statSync(path.join(dir, String(name)), { throwIfNoEntry: false })?.isDirectory()) schedule();
      };
      f.watcher = folders.get(dir)?.watcher;
      if (!f.watcher && fs.existsSync(dir)) {
        try {
          f.watcher = listen(dir, (_event, name) => folders.get(dir)?.changed(name));
          f.watcher.on("error", () => { folders.get(dir).watcher = null; schedule(); });
        } catch {} // polling covers disappearing folders and watcher limits
      }
      f.stop = fallback.add(() => {
        const names = f.glob || f.stems.size ? scan.scan() : [];
        if (names === undefined) return;
        const now = snapshot(names ?? []);
        if (now.size !== seen.size || [...now].some(([n, s]) => seen.get(n) !== s)) schedule();
        seen = now;
      });
      folders.set(dir, f);
    }
  }
  build();
}
module.exports = { watch };
