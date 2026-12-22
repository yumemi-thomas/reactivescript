import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
// KOBALTE_PATCH=1: the proposed upstream change, applied to the installed copy as Vite serves it (nothing on disk
// changes). SelectBase's effect callback trims the selection to the options still present; the call that does it,
// setSelectedKeys, reads the collection and the selection mode, so it runs untracked.
const line = "selectionManager.setSelectedKeys(keysToKeep);";
const patch = {
  name: "kobalte-select-untracked-trim",
  enforce: "pre",
  transform(code, id) {
    if (!/@kobalte[\\/]core[\\/]dist[\\/]select[\\/]/.test(id) || !code.includes(line)) return;
    return code.replace(line, "untrack(() => selectionManager.setSelectedKeys(keysToKeep));");
  },
};
export default defineConfig({
  plugins: [...(process.env.KOBALTE_PATCH ? [patch] : []), solid()],
  // served from source either way when KOBALTE_PATCH or KOBALTE_UNBUNDLED is set, so the two runs differ only by the patch
  optimizeDeps: process.env.KOBALTE_PATCH || process.env.KOBALTE_UNBUNDLED ? { exclude: ["@kobalte/core"] } : undefined,
  logLevel: "error",
});
