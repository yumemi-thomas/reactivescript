// Plain Solid 2 (no ReactiveScript): the server half of `<h1>Hello from {where()}</h1>`, as Solid's compiler emits it.
import { ssr, ssrHydrationKey, escape } from "@solidjs/web";
import { where } from "./where.js";
const tmpl = ["<h1", ">Hello from <!--$-->", "<!--/--></h1>"];
export default function App() { return ssr(tmpl, ssrHydrationKey(), escape(where())); }
