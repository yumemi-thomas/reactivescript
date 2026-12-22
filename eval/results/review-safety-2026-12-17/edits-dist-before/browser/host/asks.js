// Solid puts another `Promise` in place of this one while it hydrates, which never settles and runs nothing it is given.
const Later = Promise;

// The order questions were asked in, for one `createEdits`. Nothing here is shared between instances or requests.
export function createAsks(read) {
  // An answer rendered by the server comes with that server's number. `by` tells it apart, so it counts as older
  // than everything asked here.
  const by = Math.random().toString(36).slice(2);
  let asked = 0;
  let edits = 0;
  let list;
  let seen = 0;
  let accepted = 0;
  // What is asked is a copy: a record of filters is the page's own, which a later click changes while the question is out.
  const ask = async key => {
    const n = ++asked;
    return { by, n, key, value: await read(key) };
  };
  // The list's own question failed, and was answered when it was asked again. Not once the server has accepted an edit
  // since: that answer may not hold it.
  const found = () => !!list?.failed && list.later?.n > accepted;
  return {
    found,
    // The list's own question. Another `tries` asks it again. The first answer to it, or to the same question asked again
    // since (`again`), is the list: one that never comes does not hold up the others, and one that comes after it is late.
    ask(key, tries) {
      key = copy(key);
      if (found() && sameKey(list.key, key)) {
        const { later } = list;
        list = { key, out: false, failed: false };
        return Later.resolve(later);
      }
      const mine = list = { key, out: true, failed: false, later: null, take: null };
      return new Later((ok, no) => {
        mine.take = answer => { mine.out = false; ok(answer); };
        ask(key).then(mine.take, e => { if (mine.out) { mine.out = false; mine.failed = true; no(e); } });
      });
    },
    // What is on screen, by its place. It also says that the list was read, here or by the server
    // that rendered the page.
    see(place) {
      seen = place;
      list ??= { out: false, failed: false };
    },
    seen: () => seen,
    unread: () => !list || list.failed,
    // For the key on screen, or the one the list is being asked for, which the page is moving to.
    again(shown) {
      const mine = list;
      const answer = ask(mine?.out ? mine.key : copy(shown));
      return answer.then(a => {
        if (mine?.out) mine.take(a);
        else if (mine?.failed && !(mine.later?.n > a.n)) mine.later = a;
        return a;
      });
    },
    now: () => asked,
    // The server has accepted an edit: an answer asked before this may not hold it.
    accept: () => accepted = asked,
    nextEdit: () => ++edits,
    place: answer => answer.by === by ? answer.n : 0,
  };
}

// Plain records and lists are copied. Anything else (a Date, a Map, a class instance) is handed on as it is.
export function copy(value) {
  if (Array.isArray(value)) return value.map(copy);
  if (value === null || typeof value !== "object") return value;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const out = {};
  for (const k of Object.keys(value)) out[k] = copy(value[k]);
  return out;
}

// By what they hold, whatever order a record's fields were written in.
const sorted = (_, v) => v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.keys(v).sort().map(k => [k, v[k]])) : v;
export const sameKey = (a, b) => a === b || JSON.stringify(a, sorted) === JSON.stringify(b, sorted);

// Whatever was thrown, as words to show.
export const messageOf = e => (e && e.message) || String(e);
