// A value each side computes differently (in an app: the locale, the time zone, the viewport).
export const where = () => (typeof window === "undefined" ? "the server" : "the browser");
