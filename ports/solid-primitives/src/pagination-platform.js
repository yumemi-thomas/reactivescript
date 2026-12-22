import { createMemo, createSignal, flush, getOwner, isDisposed, mapArray, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export const access = input => typeof input === "function" ? input() : input;
export const show = (option, page, count) => typeof option === "function" ? option(page, count) : option;
export const range = size => Array.from({ length: size }, (_, i) => i);
export const half = size => Math.floor(size / 2);
export const numeric = x => typeof x === "number";
export const defaultCount = isServer ? 0 : 1;

function focusCurrent(event, setPage, page) {
  let root = event.currentTarget;
  while (root instanceof HTMLElement && root.childElementCount < 3) root = root.parentNode;
  setPage(page);
  flush();
  while (root instanceof HTMLElement) {
    const target = root.querySelector('[aria-current="page"]');
    if (target) return target.focus();
    root = root.parentNode;
  }
}

// Solid's spread renderer expects stable prop objects with enumerable getters
// and non-enumerable page metadata. Materialize just the buttons in the window.
export function buttons(initial, options, clamp, describe, command) {
  const [raw, write] = createSignal(initial, { ownedWrite: true });
  const current = () => clamp(raw(), options().pages);
  const setPage = value => write(clamp(typeof value === "function" ? value(current()) : value, options().pages));
  const cache = new Map();
  function button(token) {
    if (cache.has(token)) return cache.get(token);
    const info = () => describe(token, current(), options());
    const result = {};
    const field = (key, read, enumerable = true) =>
      Object.defineProperty(result, key, { get: read, enumerable, set() {} });
    field("children", () => info().content);
    if (token === "ellipsis") result.inert = true;
    else {
      field("page", () => info().page, false);
      if (numeric(token)) field("aria-current", () => current() === token ? "page" : undefined);
      else {
        field("disabled", () => info().disabled);
        if (!token.startsWith("jump")) field("aria-label", () => info().label);
      }
      if (!isServer) {
        result.onClick = () => setPage(info().page);
        result.onKeyUp = event => {
          const next = command(event.key, current(), info().page, options().pages);
          if (next !== undefined) focusCurrent(event, setPage, next);
        };
      }
    }
    cache.set(token, result);
    return result;
  }
  return { current, setPage, button };
}

function state(value) {
  const signal = createSignal(value, { ownedWrite: true });
  if (!isServer) return signal;
  return [() => value, next => value = typeof next === "function" ? next(value) : next];
}

function requestPage(index, fetcher, accept) {
  const [fetching, setFetching] = state(true);
  const [error, setError] = state(undefined);
  const [attempt, bump] = state(0);
  const owner = getOwner();
  let request;
  function start() {
    setFetching(true);
    setError(undefined);
    try { request = Promise.resolve(fetcher(index)); }
    catch (error) { request = Promise.reject(error); }
    const pending = request;
    const current = () => pending === request && (!owner || !isDisposed(owner));
    pending.then(items => {
      if (!current()) return;
      setFetching(false);
      accept(index, items.length);
    }).catch(error => {
      if (!current()) return;
      setFetching(false);
      setError(() => error);
    });
  }
  start();
  const content = createMemo(() => { attempt(); return request; });
  return { content, fetching, error, retry() { start(); bump(n => n + 1); } };
}

export function scrolling(fetcher, initial, keys, settled, advance) {
  const [pageCount, setPageCount] = state(initial);
  const [end, markEnd] = state(false);
  const [generation, bump] = state(0);
  const ids = createMemo(() => keys(pageCount(), generation()));
  let observer;
  let active;
  function accept(index, length) {
    const next = settled(index, length, pageCount());
    if (next === "end") markEnd(true);
    else if (active && next === "observe") {
      observer.unobserve(active.el);
      observer.observe(active.el);
    }
  }
  const pages = mapArray(ids, id => requestPage(Number(id.split(":")[1]), fetcher, accept));
  const reset = () => {
    markEnd(false);
    bump(n => n + 1);
    setPageCount(initial);
  };
  if (!isServer) {
    observer = new IntersectionObserver(entries => {
      if (advance(!!entries[0]?.isIntersecting, end(), pages().at(-1))) setPageCount(n => n + 1);
    });
    onCleanup(() => { active = undefined; observer.disconnect(); });
  }
  function attach(el) {
    if (!observer) return;
    if (active && active.el !== el) observer.unobserve(active.el);
    const connection = active = { el };
    observer.observe(el);
    return () => {
      if (connection !== active) return;
      active = undefined;
      observer.unobserve(el);
    };
  }
  return [pages, attach, { pageCount, setPageCount, end, reset }];
}
