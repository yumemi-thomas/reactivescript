import { createEffect, createRoot, createSignal } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ limitPath }) {
  const toPromise = (command) =>
    new Promise((resolve) =>
      createRoot((dispose) =>
        createEffect(
          () => command(),
          (result) => {
            if (result !== undefined) {
              resolve(result);
              dispose();
            }
          },
        ),
      ),
    );
  // adapter-node
  const nodeFiles = "node:fs/promises";
  const makeNodeFileSystem = isServer
    ? async (basePath = "/") => {
        const fs = await import(nodeFiles);
        const p = limitPath(basePath);
        return {
          async: true,
          getType: (path) =>
            fs
              .stat(p(path))
              .then((stat) => (stat.isDirectory() ? "dir" : "file"))
              .catch(() => null),
          mkdir: (path) => fs.mkdir(p(path), { recursive: true }).then(() => undefined),
          readdir: (path) => fs.readdir(p(path)),
          readFile: (path) => fs.readFile(p(path), { encoding: "utf8" }),
          rename: (previous, next) => fs.rename(p(previous), p(next)),
          rm: (path) => fs.rm(p(path), { recursive: true }),
          writeFile: (path, data) => fs.writeFile(p(path), data, { encoding: "utf8" }),
        };
      }
    : () => Promise.resolve(null);

  // adapter-tauri
  const makeTauriFileSystem = (options = { dir: 22 }) =>
    ((taurifs) =>
      taurifs
        ? {
            async: true,
            getType: (path) =>
              taurifs.exists(path, options).then((present) =>
                present
                  ? taurifs
                      .readDir(path)
                      .then(() => "dir")
                      .catch(() => "file")
                  : null,
              ),
            mkdir: (path) => taurifs.createDir(path, { ...options, recursive: true }),
            readdir: (path) =>
              taurifs.readDir(path, options).then((entries) =>
                entries.reduce((list, entry) => {
                  entry.name && list.push(entry.name);
                  return list;
                }, []),
              ),
            readFile: (path) => taurifs.readTextFile(path, options),
            rename: (previous, next) => taurifs.renameFile(previous, next),
            rm: (path) =>
              taurifs
                .readDir(path)
                .then(() => taurifs.removeDir(path, { ...options, recursive: true }))
                .catch(() => taurifs.removeFile(path, options)),
            writeFile: (path, data) => taurifs.writeTextFile(path, data),
          }
        : null)(globalThis.__TAURI__?.fs);

  // adapter-web
  const makeWebAccessFileSystem = async (options) => {
    const webkitEntry = options && "webkitEntry" in options ? options.webkitEntry : undefined;
    if (isServer || (!webkitEntry && typeof globalThis.showDirectoryPicker !== "function")) {
      return null;
    }
    const handle = webkitEntry ?? (await globalThis.showDirectoryPicker(options));
    const walk = async (path, handler) => {
      const parts = path.split("/").filter((part) => part);
      let currentHandle = handle;
      for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        currentHandle = (await handler(currentHandle, part, index, parts)) || undefined;
        if (!currentHandle) {
          return undefined;
        }
      }
      return currentHandle;
    };
    const getNext = (handle2, part) =>
      handle2.kind === "directory"
        ? handle2
            .getDirectoryHandle(part)
            .catch(() => handle2.getFileHandle(part))
            .catch(() => undefined)
        : undefined;
    return {
      async: true,
      getType: async (path) =>
        walk(path, getNext)
          .then((handle2) => (handle2?.kind === "directory" ? "dir" : handle2?.kind || null))
          .catch(() => null),
      readdir: async (path) =>
        walk(path, getNext).then(async (handle2) => {
          if (handle2?.kind !== "directory") {
            return [];
          }
          const items = [];
          for await (const name of handle2.keys()) {
            items.push(name);
          }
          return items;
        }),
      mkdir: async (path) => {
        await walk(path, (handle2, part, index, parts) =>
          handle2.kind === "file"
            ? Promise.reject(
                new Error(
                  `attempt to create directory "${path}" failed - "${parts.slice(0, index).join("/")}" is a file`,
                ),
              )
            : handle2.getDirectoryHandle(part, { create: true }),
        );
      },
      readFile: async (path) =>
        await walk(path, (handle2, part, index, parts) =>
          index < parts.length - 1
            ? getNext(handle2, part)
            : handle2.kind === "directory"
              ? handle2.getFileHandle(part)
              : undefined,
        ).then((handle2) =>
          handle2?.kind === "file"
            ? handle2.getFile().then((file) => file.text())
            : Promise.reject(`reading file "${path}" failed - not a file`),
        ),
      writeFile: async (path, data) =>
        void (await walk(path, (handle2, part, index, parts) =>
          index < parts.length - 1
            ? getNext(handle2, part)
            : handle2.kind === "directory"
              ? handle2.getFileHandle(part, { create: true }).then((fileHandle) =>
                  fileHandle
                    .createWritable()
                    .then((writable) => writable.write(data).then(() => writable.close()))
                    .then(() => fileHandle),
                )
              : Promise.reject(
                  new Error(`could not write file ${path}, since path is no parent directory`),
                ),
        )),
      rm: async (path) =>
        void (await walk(path, (handle2, part, index, parts) =>
          index < parts.length - 1
            ? getNext(handle2, part)
            : handle2.kind === "directory"
              ? handle2.removeEntry(part, { recursive: true })
              : Promise.reject(new Error(`${path} not found; could not be removed`)),
        )),
    };
  };

  // watcher-chokidar
  const watcherModule = "chokidar";
  const makeChokidarWatcher = (basePath = "/") => {
    let subscriber;
    import(watcherModule)
      .then((chokidar) =>
        chokidar
          .watch(`${basePath}${basePath.endsWith("/") ? "" : "/"}**/*`, { persistent: true })
          .on("change", (path) => subscriber?.("writeFile", path))
          .on("add", (path) => subscriber?.("writeFile", path))
          .on("addDir", (path) => subscriber?.("mkdir", path))
          .on("unlink", (path) => subscriber?.("rm", path))
          .on("unlinkDir", (path) => subscriber?.("rm", path)),
      )
      .catch((e) => console.warn(e));
    return (fn) => {
      subscriber = fn;
    };
  };
  return {
    makeChokidarWatcher,
    makeNodeFileSystem,
    makeTauriFileSystem,
    makeWebAccessFileSystem,
    toPromise,
  };
}

export {
  instantiate as startMakeChokidarWatcher,
} from "./instantiate.js";

// Lazily allocate one Solid signal per observed key. Reads may be immediate
// (sync adapters) or become available after an asynchronous load.
export function cache(load, async) {
  const signals = new Map();
  function refresh(path, signal) {
    const value = load(path);
    if (async) value.then(signal[1]);
    else signal[1](value);
  }
  return {
    read(path, force) {
      let signal = signals.get(path);
      if (!signal) {
        signal = createSignal(undefined, { ownedWrite: true });
        signals.set(path, signal);
        if (async) refresh(path, signal);
      }
      if (force || (!async && signal[0]() === undefined)) refresh(path, signal);
      return signal[0]();
    },
    keys: () => [...signals.keys()],
    update(path, value) { signals.get(path)?.[1](value); },
    refresh(path, create = false) {
      const entry = signals.get(path);
      if (entry) refresh(path, entry);
      else if (create) this.read(path);
    },
    drop(path) {
      signals.get(path)?.[1](undefined);
      signals.delete(path);
    },
  };
}

export function subscribe(watcher, listener) { watcher?.(listener); }
export function invalidMove(message) { throw new Error(message); }
export function recursiveMove(run) {
  const move = (...args) => run(move, ...args);
  return move;
}
export function selectFactory(sync, async) {
  return (fs, watcher) => {
    if (fs === null) throw new Error("file system adapter is null");
    if (fs instanceof Promise) return fs.then(adapter => async(adapter, watcher)());
    return (fs.async ? async : sync)(fs, watcher)();
  };
}


export function virtualTree(initial, storage, key) {
  let storedValue;
  const storageValue = storage?.getItem(key);
  try {
    storedValue = JSON.parse(typeof storageValue === "string" ? storageValue : "null");
  } catch (_) {}
  let fs = storedValue || initial || {};
  if (storageValue instanceof Promise) {
    storageValue.then((storedValue2) => {
      fs = Object.assign(storedValue2 || {}, fs);
    });
  }
  const save = () => storage?.setItem(key, JSON.stringify(fs));
  save();
  function getFiles(filter = (path, content) => [path, content]) {
    const files = [];
    const walker = (ref = fs || {}, path = "/") => {
      typeof ref === "object" &&
        Object.keys(ref).forEach((item) =>
          typeof ref[item] === "string"
            ? files.push(filter(`${path}${item}`, ref[item]))
            : walker(ref[item], `${path}${item}/`),
        );
    };
    walker();
    return files;
  }
  return {
    root: () => fs,
    save,
    asMap(ofs, getParentDir) {
      const fsMap = {
        clear: () => ofs.rm("/"),
        delete: (path) => ofs.getType(path) === "file" && ofs.rm(path),
        entries: () => getFiles()[Symbol.iterator](),
        forEach: (handler) => {
          getFiles().forEach(([key2, value]) => handler(value, key2, fsMap));
        },
        get: (path) => {
          try {
            return ofs.readFile(path);
          } catch (_) {}
        },
        has: (path) => ofs.getType(path) === "file",
        keys: () => getFiles((path) => path)[Symbol.iterator](),
        set: (path, data) => {
          const parent = getParentDir(path);
          ofs.getType(parent) !== "dir" && ofs.mkdir(parent);
          ofs.writeFile(path, data);
          return fsMap;
        },
        get size() {
          return getFiles().length;
        },
        values: () => getFiles((_, value) => value)[Symbol.iterator](),
        [Symbol.iterator]: () => fsMap.entries(),
        [Symbol.toStringTag]: "Map",
      };
      return fsMap;

    },
  };
}

export const child = (dir, name) => Object.hasOwn(dir, name) ? dir[name] : undefined;
export function put(dir, name, value) {
  Object.defineProperty(dir, name, { value, writable: true, enumerable: true, configurable: true });
  return value;
}
export function erase(dir, name) { delete dir[name]; }
export const names = dir => Object.keys(dir);
export const resolved = value => Promise.resolve(value);
export { recursiveMove as recursiveCopy };
export function readEntry(fs, read, wait) {
  return "async" in fs ? Promise.resolve(read()) : wait(read);
}
