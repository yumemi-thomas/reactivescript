// Test-only adapter: the upstream suites import `../src` (and single source files: ../src/ssr/server, ../src/Scripts,
// …); in the rx run each of those files re-exports this module. It unwraps the built package's module factory ABI and
// nothing else, through the runtime's `functions` and `components` (spec/11 CP-4e), as the package's kept upstream
// modules do (src/rx.js), so both share one module instance per app. No original implementation is imported: the
// kept upstream modules are the package's own copies under dist/ (build.mjs).
//
// The ABI: an instantiating RX fn's call answers an accessor of its result (useMatch, createRoute, …); a plain fn's
// call its value; an exported equation is an accessor of its value. Upstream's hooks that answer an accessor
// (useMatch, useParams, …) are the RX fn's accessor itself; the ones that answer a value (useRouter, useNavigate,
// createRouter, createRoute, …) read it once at the call, as upstream's do.
import make from "@rx-ports/tanstack-solid-router";
import makeServer from "@rx-ports/tanstack-solid-router/ssr/server";
import makeClient from "@rx-ports/tanstack-solid-router/ssr/client";
import { functions, components, createApp } from "@reactivescript/runtime";

// One app for the suite file, as a test renders the router itself (Solid's render, no request): every call below runs
// under it, and a component below sets it on its owner, so the package's kept modules (src/rx.js) find the same one.
const app = createApp({ root: null });
const fns = functions(make, app);
const parts = components(make, app);
const read = name => fns[name]();
const value = name => (...args) => fns[name](...args)();
const call = name => (...args) => fns[name](...args);
const part = name => props => parts[name](props);

// index.rx's RX hooks and components (hooks.rx, components.rx, link.rx)
export const useRouter = value("useRouter");
export const useRouterState = call("useRouterState");
export const useMatch = call("useMatch");
export const useParams = call("useParams");
export const useSearch = call("useSearch");
export const useLoaderData = call("useLoaderData");
export const useLoaderDeps = call("useLoaderDeps");
export const useRouteContext = call("useRouteContext");
export const useLocation = call("useLocation");
export const useCanGoBack = call("useCanGoBack");
export const useMatches = call("useMatches");
export const useParentMatches = call("useParentMatches");
export const useChildMatches = call("useChildMatches");
export const useHydrated = call("useHydrated");
export const useNavigate = value("useNavigate");
export const Navigate = part("Navigate");
export const Link = part("Link");
export const ClientOnly = part("ClientOnly");
export const ErrorComponent = part("ErrorComponent");
export const DefaultGlobalNotFound = part("DefaultGlobalNotFound");
export const Asset = part("Asset");
export const ScriptOnce = part("ScriptOnce");

// router-core and history, through index.rx
export const defer = read("defer");
export const isMatch = read("isMatch");
export const joinPaths = read("joinPaths");
export const cleanPath = read("cleanPath");
export const trimPathLeft = read("trimPathLeft");
export const trimPathRight = read("trimPathRight");
export const trimPath = read("trimPath");
export const resolvePath = read("resolvePath");
export const interpolatePath = read("interpolatePath");
export const rootRouteId = read("rootRouteId");
export const defaultParseSearch = read("defaultParseSearch");
export const defaultStringifySearch = read("defaultStringifySearch");
export const parseSearchWith = read("parseSearchWith");
export const stringifySearchWith = read("stringifySearchWith");
export const functionalUpdate = read("functionalUpdate");
export const replaceEqualDeep = read("replaceEqualDeep");
export const deepEqual = read("deepEqual");
export const createControlledPromise = read("createControlledPromise");
export const retainSearchParams = read("retainSearchParams");
export const stripSearchParams = read("stripSearchParams");
export const createSerializationAdapter = read("createSerializationAdapter");
export const redirect = read("redirect");
export const isRedirect = read("isRedirect");
export const DEFAULT_PROTOCOL_ALLOWLIST = read("DEFAULT_PROTOCOL_ALLOWLIST");
export const lazyFn = read("lazyFn");
export const SearchParamError = read("SearchParamError");
export const notFound = read("notFound");
export const isNotFound = read("isNotFound");
export const composeRewrites = read("composeRewrites");
export const createHistory = read("createHistory");
export const createBrowserHistory = read("createBrowserHistory");
export const createHashHistory = read("createHashHistory");
export const createMemoryHistory = read("createMemoryHistory");

// the kept upstream modules, through index.rx
export const createRouter = value("createRouter");
export const Router = read("Router");
export const RouteApi = read("RouteApi");
export const getRouteApi = read("getRouteApi");
export const Route = read("Route");
export const createRoute = value("createRoute");
export const RootRoute = read("RootRoute");
export const rootRouteWithContext = read("rootRouteWithContext");
export const createRootRoute = value("createRootRoute");
export const createRootRouteWithContext = read("createRootRouteWithContext");
export const createRouteMask = read("createRouteMask");
export const NotFoundRoute = read("NotFoundRoute");
export const FileRoute = read("FileRoute");
export const createFileRoute = read("createFileRoute");
export const FileRouteLoader = read("FileRouteLoader");
export const LazyRoute = read("LazyRoute");
export const createLazyRoute = read("createLazyRoute");
export const createLazyFileRoute = read("createLazyFileRoute");
export const lazyRouteComponent = read("lazyRouteComponent");
export const useAwaited = value("useAwaited");
export const Await = part("Await");
export const CatchBoundary = part("CatchBoundary");
export const useLinkProps = value("useLinkProps");
export const createLink = read("createLink");
export const linkOptions = read("linkOptions");
export const Matches = part("Matches");
export const useMatchRoute = value("useMatchRoute");
export const MatchRoute = part("MatchRoute");
export const Match = part("Match");
export const Outlet = part("Outlet");
export const RouterProvider = part("RouterProvider");
export const RouterContextProvider = part("RouterContextProvider");
export const useElementScrollRestoration = value("useElementScrollRestoration");
export const ScrollRestoration = part("ScrollRestoration");
export const useBlocker = value("useBlocker");
export const Block = part("Block");
export const CatchNotFound = part("CatchNotFound");
export const HeadContent = part("HeadContent");
export const useTags = value("useTags");
export const Scripts = part("Scripts");

// ssr/server.rx and ssr/client.rx
const server = functions(makeServer, app);
const serverParts = components(makeServer, app);
const clientParts = components(makeClient, app);
const io = name => (...args) => server[name]()(...args);
export const RouterServer = props => serverParts.RouterServer(props);
export const RouterClient = props => clientParts.RouterClient(props);
export const renderRouterToString = io("renderRouterToString");
export const renderRouterToStream = io("renderRouterToStream");
export const defaultRenderHandler = server.defaultRenderHandler();
export const defaultStreamHandler = server.defaultStreamHandler();
export const loadFlightTarget = io("loadFlightTarget");
export const attachRouterServerSsrUtils = io("attachRouterServerSsrUtils");
export const bindSsrResponseToRequest = io("bindSsrResponseToRequest");
export const createRawStreamRPCPlugin = io("createRawStreamRPCPlugin");
export const createRequestHandler = io("createRequestHandler");
export const createSsrStreamResponse = io("createSsrStreamResponse");
export const defaultSerovalDeserializerPlugins = server.defaultSerovalDeserializerPlugins();
export const defineHandlerCallback = io("defineHandlerCallback");
export const disposeSsrResponse = io("disposeSsrResponse");
export const getNormalizedURL = io("getNormalizedURL");
export const getOrigin = io("getOrigin");
export const getSsrStatus = io("getSsrStatus");
export const isSsrResponse = io("isSsrResponse");
export const makeSsrSerovalPlugin = io("makeSsrSerovalPlugin");
export const normalizeSsrResponse = io("normalizeSsrResponse");
export const renderSsrHtmlResponse = io("renderSsrHtmlResponse");
export const replaceSsrResponse = io("replaceSsrResponse");
export const stripSsrResponseBody = io("stripSsrResponseBody");
export const transformHtmlStringWithRouter = io("transformHtmlStringWithRouter");
export const transformPipeableStreamWithRouter = io("transformPipeableStreamWithRouter");
export const transformReadableStreamWithRouter = io("transformReadableStreamWithRouter");
export const waitForRequest = io("waitForRequest");
