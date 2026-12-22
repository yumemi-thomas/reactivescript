import { createApp, flush } from "./rt.ts";
const settle = async () => { for (let i = 0; i < 20; i++) { flush(); await new Promise(r => setTimeout(r, 5)); } };
const app = createApp();
const main = (await import("./.out/dbg-main.mjs")).default;
app.mount(main(app)); flush(); await settle();
console.log("frame0", app.frame());
app.flights.get("profile:1").resolve("Ann"); await settle();
console.log("frame1", app.frame());
