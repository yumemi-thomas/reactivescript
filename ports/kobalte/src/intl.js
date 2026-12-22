// Host APIs used by Kobalte's i18n module. See NOTICE for React Spectrum credits.
import { NumberFormatter, NumberParser } from "@internationalized/number";

export function browserLanguage() {
  const lang = navigator.language || navigator.userLanguage || "en-US";
  try {
    Intl.DateTimeFormat.supportedLocalesOf([lang]);
    return lang;
  } catch {
    return "en-US";
  }
}

const listeners = new Set();
function update() {
  const language = browserLanguage();
  for (const callback of listeners) callback(language);
}
export function watchLanguage(callback) {
  if (listeners.size === 0) window.addEventListener("languagechange", update);
  listeners.add(callback);
  return () => {
    listeners.delete(callback);
    if (listeners.size === 0) window.removeEventListener("languagechange", update);
  };
}

export function script(locale) {
  return Intl.Locale ? new Intl.Locale(locale).maximize().script ?? "" : undefined;
}

export function format(locale, options) {
  return new NumberFormatter(locale, typeof options === "function" ? options() : options);
}

export const parser = (locale, options) => new NumberParser(locale, options);
export const isNumber = value => typeof value === "number";
export const isNaNValue = Number.isNaN;
export const numeric = Number;
export const floor = Math.floor;
export const round = Math.round;

// Power of ten used by @kobalte/utils getPrecision. Keep one guard digit,
// including for negative exponents such as 1e-7.
export function decimalScale(value) {
  const digits = String(value);
  const exponent = digits.indexOf("e-");
  if (exponent > 0) return 10 ** (Math.abs(Math.floor(Math.log10(Math.abs(value)))) + exponent);
  const point = digits.indexOf(".");
  return point < 0 ? 1 : 10 ** (digits.length - point);
}
