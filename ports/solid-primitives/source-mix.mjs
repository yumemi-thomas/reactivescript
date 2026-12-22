// Counts physical lines in authored modules. This is a size estimate, not a
// measure of feature coverage. Type annotations inside executable lines stay.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("./src/", import.meta.url));
const files = readdirSync(root, { recursive: true })
  .filter(file => /\.(js|rx)$/.test(file) && !file.endsWith(".d.rx"));
const totals = { rx: 0, types: 0, js: 0 };
const hosts = [];
for (const file of files) {
  const rx = file.endsWith(".rx");
  let type = false, lines = 0;
  for (const line of readFileSync(join(root, file), "utf8").split(/\r?\n/)) {
    if (/^\s*(?:$|\/\/|\/\*|\*)/.test(line)) continue;
    // In this tree declarations start in column one and continuation lines
    // are indented, except the closing bracket of a multiline type.
    if (rx && /^[a-zA-Z_$]/.test(line)) type = /^(?:(?:export |import )?type )/.test(line);
    if (type) totals.types++;
    else lines++;
  }
  totals[rx ? "rx" : "js"] += lines;
  if (!rx) hosts.push([file, lines]);
}
const percent = (n, total) => (100 * n / total).toFixed(1) + "%";
const { rx, types, js } = totals;
console.log(`Implementation: ${rx} RX (${percent(rx, rx + js)}), ${js} JS (${percent(js, rx + js)})`);
console.log(`Including ${types} standalone RX type lines: ${rx + types} RX (${percent(rx + types, rx + types + js)})`);
if (process.argv.includes("--hosts")) {
  for (const [file, n] of hosts.sort((a, b) => b[1] - a[1])) console.log(String(n).padStart(5), file);
}
