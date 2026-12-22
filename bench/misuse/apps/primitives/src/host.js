// What the app needs from the browser, through an import (RX code sees no JS globals).
export const win = typeof window === "undefined" ? undefined : window;
export const later = (...a) => setTimeout(...a);
export const px = n => Math.round(n);
