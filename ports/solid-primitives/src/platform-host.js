import { isServer } from "@solidjs/web";
export const environment = () => isServer ? undefined : window;
export const matches = (text, pattern, insensitive = false) =>
  new RegExp(pattern, insensitive ? "i" : "").test(text);
