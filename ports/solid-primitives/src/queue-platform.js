// Property descriptors preserve the non-reactive queue's synchronous getters.
export function plain(first, last, size, isEmpty, add, push, remove, clear) {
  const getters = { first, last, size, isEmpty };
  const q = { add, push, remove, clear };
  for (const [name, get] of Object.entries(getters))
    Object.defineProperty(q, name, { get, configurable: true, enumerable: true });
  return q;
}
export const sorted = (items, compare) => items.slice().sort(compare);
export function take(set, update) {
  // Solid's setter sees pending writes even before the next flush.
  let value;
  set(items => {
    value = items[0];
    return update(items);
  });
  return value;
}
export function makePriorityQueue(q, compare) {
  q.add = (...items) => q.push(compare, ...items);
  return q;
}

export function invalidLimit(message) {
  throw new RangeError(message);
}

// Promise construction and settlement are host operations.
export function job(task) {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  return {
    promise,
    cancel: message => reject(new Error(message)),
    async start(done) {
      try {
        resolve(await task());
      } catch (error) {
        reject(error);
      } finally {
        done();
      }
    },
  };
}
