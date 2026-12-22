// Keep the optional peer lazy so ordinary browser and SSR imports are inert.
export function fileStorage(name) {
  let opening;
  const api = {
    _store: null,
    async _getStore() {
      if (!opening) {
        opening = import("@tauri-apps/plugin-store")
          .then(({ Store }) => typeof Store.load === "function" ? Store.load(name) : new Store(name))
          .catch(error => { opening = undefined; throw error; });
      }
      return api._store = await opening;
    },
    async getItem(key) { return (await (await api._getStore()).get(key)) ?? null; },
    async setItem(key, value) { await (await api._getStore()).set(key, value); },
    async removeItem(key) { await (await api._getStore()).delete(key); },
    async clear() { await (await api._getStore()).clear(); },
    async key(index) { return Array.from(await (await api._getStore()).keys())[index]; },
    async getLength() { return (await api._getStore()).length(); },
    get length() { return api.getLength(); },
  };
  return api;
}
