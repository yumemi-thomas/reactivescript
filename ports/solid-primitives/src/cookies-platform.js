import { createSignal, createEffect } from "solid-js";
import { getRequestEvent, isServer } from "@solidjs/web";

export function connect({ cookieHeader, theme, year }) {
  const YEAR = year();
  function parseCookie(cookie, key) {
    return cookie.match(new RegExp(`(^| )${key}=([^;]+)`))?.[2];
  }
  function getCookiesString() {
    if (isServer) {
      return getRequestEvent()?.request.headers.get("cookie") ?? "";
    }
    return document.cookie;
  }
  function createServerCookie(name, options) {
    const { deserialize = (v) => v, serialize = String, cookieMaxAge = YEAR } = options ?? {};
    const [cookie, setCookie] = createSignal(deserialize(parseCookie(getCookiesString(), name)));
    createEffect(
      () => {
        const val = cookie();
        return val === undefined ? undefined : serialize(val);
      },
      (string, prev) => {
        if (prev === string) return;
        document.cookie = cookieHeader(name, string, cookieMaxAge);
      },
    );
    return [cookie, setCookie];
  }
  function createUserTheme(name = "theme", options = {}) {
    const { defaultValue, cookieMaxAge } = options;
    return createServerCookie(name, {
      cookieMaxAge,
      deserialize: (str) => theme(str, defaultValue),
      serialize: String,
    });
  }
  return {
    createServerCookie,
    createUserTheme,
    getCookiesString,
    parseCookie,
  };
}
