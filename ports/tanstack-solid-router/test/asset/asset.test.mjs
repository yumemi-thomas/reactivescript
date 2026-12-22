import { test, expect, afterEach, beforeEach, vi } from "vitest";
import { render } from "@solidjs/web";
import { createSignal, flush } from "solid-js";
import make from "@rx-ports/tanstack-solid-router";
import { components, createApp } from "@reactivescript/runtime";

const app = createApp({ root: null });
const { Asset } = components(make, app);
const errors = [];
beforeEach(() => {
  for (const method of ["error", "warn"]) {
    vi.spyOn(console, method).mockImplementation((...a) => { errors.push(a.map(String).join(" ")); });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  errors.length = 0;
});

const cases = [
  ["meta", { tag: "meta", attrs: { name: "description", content: "hello" } }, 'meta[name="description"]'],
  ["link", { tag: "link", attrs: { rel: "stylesheet", href: "/a.css" } }, 'link[href="/a.css"]'],
  ["style", { tag: "style", attrs: { media: "all" }, children: "body{color:red}" }, 'style[media="all"]'],
  ["title", { tag: "title", children: "Page" }, "title"],
];
for (const [name, asset, sel] of cases) {
  test(`${name}: mounts into head, no diagnostics, removed on dispose`, () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    let thrown;
    let dispose;
    try { dispose = render(() => Asset(asset), host); flush(); } catch (e) { thrown = e; }
    expect(thrown?.message).toBeUndefined();
    expect(errors).toEqual([]);
    const el = document.head.querySelector(sel);
    expect(el, "relocated into head").not.toBeNull();
    expect(host.querySelector(sel)).toBeNull();
    if (name === "title") expect(document.title).toBe("Page");
    if (name === "style") expect(el.textContent).toBe("body{color:red}");
    if (name === "meta") expect(el.getAttribute("content")).toBe("hello");
    dispose();
    flush();
    expect(document.head.querySelector(sel), "removed on dispose").toBeNull();
    expect(errors).toEqual([]);
  });
}

test("inline CSS placeholder reads server CSS and disposes only its own style", () => {
  vi.stubEnv("TSS_INLINE_CSS_ENABLED", "true");
  const server = document.createElement("style");
  server.setAttribute("data-tsr-inline-css", "");
  server.textContent = "body{color:green}";
  document.head.appendChild(server);
  const host = document.body.appendChild(document.createElement("div"));
  const dispose = render(() => Asset({ tag: "style", inlineCss: true, attrs: { id: "client-css" } }), host);
  try {
    flush();
    const style = document.head.querySelector("style#client-css[data-tsr-inline-css]");
    expect(style?.textContent).toBe(server.textContent);
    expect(host.querySelector("style")).toBeNull();
  } finally {
    dispose();
    flush();
  }
  expect(document.getElementById("client-css")).toBeNull();
  expect(server.isConnected).toBe(true);
  expect(errors).toEqual([]);
});

test("reactive attrs update the relocated element, toggled asset unmounts cleanly", () => {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const [content, setContent] = createSignal("one");
  const [on, setOn] = createSignal(true);
  const dispose = render(() => {
    const a = { tag: "meta", get attrs() { return { name: "d", content: content() }; } };
    return () => on() ? Asset(a) : null;
  }, host);
  flush();
  expect(document.head.querySelector('meta[name="d"]')?.getAttribute("content")).toBe("one");
  setContent("two"); flush();
  expect(document.head.querySelector('meta[name="d"]')?.getAttribute("content")).toBe("two");
  setOn(false); flush();
  expect(document.head.querySelector('meta[name="d"]')).toBeNull();
  setOn(true); flush();
  expect(document.head.querySelectorAll('meta[name="d"]').length).toBe(1);
  dispose(); flush();
  expect(document.head.querySelector('meta[name="d"]')).toBeNull();
  expect(errors).toEqual([]);
});
