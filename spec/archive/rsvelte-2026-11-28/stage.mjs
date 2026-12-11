import { workspace, stage } from "../rs/bench/harness.mjs";
workspace();
for (const id of process.argv.slice(2)) console.log("staged", id, stage(id));
