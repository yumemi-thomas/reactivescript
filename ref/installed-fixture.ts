// Virtual installed package for the printer and checker tests. The real
// compiler/test/packages.mjs suite builds and executes both target artifacts.
import { createHash } from "node:crypto";
import { ABI } from "./compile/abi.ts";
import { CONTRACT_ROWS } from "./src/contract.ts";

export function installedFixture(name: string, signatures: Record<string, string>) {
  const root = "/app/node_modules/" + name;
  const files: Record<string, string> = {};
  const entries: Record<string, unknown> = {};
  const hash = (text: string) => createHash("sha256").update(text).digest("hex");
  for (const [stem, text] of Object.entries(signatures)) {
    entries[stem === "index" ? "." : "./" + stem] = { reactivescript: "./dist/" + stem + ".d.rx", types: "./dist/" + stem + ".d.ts",
      browser: "./dist/browser/" + stem + ".js", node: "./dist/server/" + stem + ".js", default: "./dist/browser/" + stem + ".js" };
    const key = root + "/dist/" + stem;
    files[key + ".d.rx"] = text;
    const target = { files: [stem + ".js"], dependencies: {} };
    for (const dir of ["browser", "server"]) files[root + "/dist/" + dir + "/" + stem + ".js"] = "// rx-entry " + dir + " " + hash(text);
    files[key + ".rx.json"] = JSON.stringify({ abi: ABI, rows: CONTRACT_ROWS, signature: hash(text), browser: target, server: target, trust: [] });
  }
  files[root + "/package.json"] = JSON.stringify({ name, exports: entries });
  return files;
}
