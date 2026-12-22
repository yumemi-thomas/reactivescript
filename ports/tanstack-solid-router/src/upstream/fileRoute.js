// packages/solid-router/src/fileRoute.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createRoute } from "./route.js";
import { useMatch } from "../rx.js";
import { useLoaderDeps } from "../rx.js";
import { useLoaderData } from "../rx.js";
import { useSearch } from "../rx.js";
import { useParams } from "../rx.js";
import { useNavigate } from "../rx.js";
import { useRouter } from "../rx.js";
import { useRouteContext } from "../rx.js";
function createFileRoute(path) {
  return (options) => {
    const route = createRoute(options);
    route.isRoot = false;
    return route;
  };
}
class FileRoute {
  constructor(path, _opts) {
    this.path = path;
    this.silent = _opts?.silent;
  }
  path;
  silent;
  createRoute = (options) => {
    if (process.env.NODE_ENV !== "production") {
      if (!this.silent) {
        console.warn(
          "Warning: FileRoute is deprecated and will be removed in the next major version. Use the createFileRoute(path)(options) function instead."
        );
      }
    }
    const route = createRoute(options);
    route.isRoot = false;
    return route;
  };
}
function FileRouteLoader(_path) {
  if (process.env.NODE_ENV !== "production") {
    console.warn(
      `Warning: FileRouteLoader is deprecated and will be removed in the next major version. Please place the loader function in the main route file, inside the \`createFileRoute('/path/to/file')(options)\` options`
    );
  }
  return (loaderFn) => loaderFn;
}
class LazyRoute {
  options;
  constructor(opts) {
    this.options = opts;
  }
  useMatch = (opts) => {
    return useMatch({ ...opts, from: this.options.id });
  };
  useRouteContext = (opts) => {
    return useRouteContext({ ...opts, from: this.options.id });
  };
  useSearch = (opts) => {
    return useSearch({ ...opts, from: this.options.id });
  };
  useParams = (opts) => {
    return useParams({ ...opts, from: this.options.id });
  };
  useLoaderDeps = (opts) => {
    return useLoaderDeps({ ...opts, from: this.options.id });
  };
  useLoaderData = (opts) => {
    return useLoaderData({ ...opts, from: this.options.id });
  };
  useNavigate = () => {
    const router = useRouter();
    return useNavigate({ from: router.routesById[this.options.id].fullPath });
  };
}
function createLazyRoute(id) {
  return (opts) => {
    return new LazyRoute({
      id,
      ...opts
    });
  };
}
function createLazyFileRoute(id) {
  if (typeof id === "object") {
    return new LazyRoute(id);
  }
  return (opts) => new LazyRoute({ id, ...opts });
}
export {
  FileRoute,
  FileRouteLoader,
  LazyRoute,
  createFileRoute,
  createLazyFileRoute,
  createLazyRoute
};
