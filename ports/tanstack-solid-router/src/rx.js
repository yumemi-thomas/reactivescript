// The RX port as the kept upstream modules (src/upstream/) import it: each name calls the package's RX module under
// the app that is rendering (spec/11 CP-4e), so a route class's `Route.useParams()` and `<Outlet />` share the app's
// module instance and contexts with what the app's own `.rx` code imports. Hooks answer as upstream's do: an
// instantiating RX fn's call is an accessor of its result (useMatch, useParams, …), a plain one's its value
// (useRouter, useNavigate).
import lib from "./index.rx";
import { functions, components } from "@reactivescript/runtime";

const fns = functions(lib);
const parts = components(lib);

// useRouter and useNavigate read the router context, so in RX they instantiate (their call is an accessor); upstream
// answers the router and the navigate function themselves, read once at the call
export const useRouter = opts => fns.useRouter(opts)();
export const useRouterState = opts => fns.useRouterState(opts);
export const useMatch = opts => fns.useMatch(opts);
export const useParams = opts => fns.useParams(opts);
export const useSearch = opts => fns.useSearch(opts);
export const useLoaderData = opts => fns.useLoaderData(opts);
export const useLoaderDeps = opts => fns.useLoaderDeps(opts);
export const useRouteContext = opts => fns.useRouteContext(opts);
export const useLocation = opts => fns.useLocation(opts);
export const useCanGoBack = () => fns.useCanGoBack();
export const useMatches = opts => fns.useMatches(opts);
export const useParentMatches = opts => fns.useParentMatches(opts);
export const useChildMatches = opts => fns.useChildMatches(opts);
export const useNavigate = opts => fns.useNavigate(opts)();
export const useHydrated = () => fns.useHydrated();
export const Navigate = props => parts.Navigate(props);
export const Link = props => parts.Link(props);
export const ClientOnly = props => parts.ClientOnly(props);
export const ErrorComponent = props => parts.ErrorComponent(props);
export const DefaultGlobalNotFound = props => parts.DefaultGlobalNotFound(props);
export const Asset = props => parts.Asset(props);
export const ScriptOnce = props => parts.ScriptOnce(props);
