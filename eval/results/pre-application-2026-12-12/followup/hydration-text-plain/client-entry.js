import { hydrate } from "@solidjs/web";
import App from "./app.client.js";
hydrate(() => App(), document.getElementById("app"));
window.__hydrated = true;
