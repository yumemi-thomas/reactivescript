const { installedFixture } = require("../../../ref/installed-fixture.ts");
const fs = require("node:fs");
const path = require("node:path");

module.exports = function install(root, signatures) {
  const name = path.basename(root);
  for (const [virtual, text] of Object.entries(installedFixture(name, signatures))) {
    const file = path.join(root, path.relative("/app/node_modules/" + name, virtual));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
};
