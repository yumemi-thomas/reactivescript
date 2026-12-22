// RG-2e (2026-12-16): the `key` of a component is compared, so it is a string, a number or another primitive. A record is
// not an identity here: what a source holds is one object to the compiled page however often the program replaces it, so
// `<Page key={user} />` would keep the page that shows another user. The checker refuses one it can tell (KEY_NOT_SCALAR);
// this refuses the rest (an untyped answer, a JS value) when the key is read, in every runtime alike.
export function componentKey(v: unknown, tag: string): unknown {
  if (v !== null && (typeof v === "object" || typeof v === "function"))
    throw Error(`KEY_NOT_SCALAR (03 RG-2e): <${tag} key={…}> was given ${Array.isArray(v) ? "a list" : typeof v === "function" ? "a function" : "a record"}: a key is compared, so give it what tells one from another, a string or a number (\`key={user.id}\`)`);
  return v;
}
