import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
// One Solid for the page and the two packages linked from this repository.
export default defineConfig({ plugins: [solid()], resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] } });
