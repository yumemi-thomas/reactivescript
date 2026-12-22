import { defineConfig } from "vite";
import solid from "@solidjs/vite-plugin";
import { createDesk } from "./server/desk.mjs";

const desk = createDesk({ delay: Number(process.env.DESK_DELAY ?? 250) });
const api = { name: "desk-api", configureServer(s) { s.middlewares.use(desk.handle); }, configurePreviewServer(s) { s.middlewares.use(desk.handle); } };
export default defineConfig({ plugins: [solid(), api], resolve: { dedupe: ["solid-js", "@solidjs/web", "@solidjs/signals"] } });
