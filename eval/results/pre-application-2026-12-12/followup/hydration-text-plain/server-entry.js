import { renderToString, generateHydrationScript } from "@solidjs/web";
import App from "./app.server.js";
export const html = { body: renderToString(() => App()), head: generateHydrationScript() };
