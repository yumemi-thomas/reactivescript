import type { ScriptProps } from "./script-loader.js";
export function mount(props: ScriptProps, eventName: (key: string) => string | undefined,
  field: (value: string) => string): HTMLScriptElement | undefined;
