// The browser half of the same component, hydratable, as Solid's compiler emits it.
import { template, getNextElement, getNextMarker, insert } from "@solidjs/web";
import { where } from "./where.js";
const tmpl = template(`<h1>Hello from <!$><!/>`);
export default function App() {
  const el = getNextElement(tmpl);
  const text = el.firstChild;
  const [start, end] = getNextMarker(text.nextSibling);
  insert(el, () => where(), start, end);
  return el;
}
