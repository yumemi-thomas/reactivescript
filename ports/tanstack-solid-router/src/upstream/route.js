// packages/solid-router/src/route.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import { BaseRootRoute, BaseRoute, BaseRouteApi, notFound } from "@tanstack/router-core";
import { Link } from "./link.js";
import { useLoaderData } from "../rx.js";
import { useLoaderDeps } from "../rx.js";
import { useParams } from "../rx.js";
import { useSearch } from "../rx.js";
import { useNavigate } from "../rx.js";
import { useMatch } from "../rx.js";
import { useRouteContext } from "../rx.js";
import { useRouter } from "../rx.js";
function getRouteApi(id) {
	return new RouteApi({ id });
}
class RouteApi extends BaseRouteApi {
	/**
	* @deprecated Use the `getRouteApi` function instead.
	*/
	constructor({ id }) {
		super({ id });
	}
	useMatch = (opts) => {
		return useMatch({
			...opts,
			from: this.id
		});
	};
	useRouteContext = (opts) => {
		return useRouteContext({
			...opts,
			from: this.id
		});
	};
	useSearch = (opts) => {
		return useSearch({
			...opts,
			from: this.id
		});
	};
	useParams = (opts) => {
		return useParams({
			...opts,
			from: this.id
		});
	};
	useLoaderDeps = (opts) => {
		return useLoaderDeps({
			...opts,
			from: this.id,
			strict: false
		});
	};
	useLoaderData = (opts) => {
		return useLoaderData({
			...opts,
			from: this.id,
			strict: false
		});
	};
	useNavigate = () => {
		const router = useRouter();
		return useNavigate({ from: router.routesById[this.id].fullPath });
	};
	notFound = (opts) => {
		return notFound({
			routeId: this.id,
			...opts
		});
	};
	Link = ((props) => {
		const router = useRouter();
		const fullPath = router.routesById[this.id].fullPath;
		return _$createComponent(Link, _$mergeProps({ from: fullPath }, props));
	});
}
class Route extends BaseRoute {
	/**
	* @deprecated Use the `createRoute` function instead.
	*/
	constructor(options) {
		super(options);
	}
	useMatch = (opts) => {
		return useMatch({
			...opts,
			from: this.id
		});
	};
	useRouteContext = (opts) => {
		return useRouteContext({
			...opts,
			from: this.id
		});
	};
	useSearch = (opts) => {
		return useSearch({
			...opts,
			from: this.id
		});
	};
	useParams = (opts) => {
		return useParams({
			...opts,
			from: this.id
		});
	};
	useLoaderDeps = (opts) => {
		return useLoaderDeps({
			...opts,
			from: this.id
		});
	};
	useLoaderData = (opts) => {
		return useLoaderData({
			...opts,
			from: this.id
		});
	};
	useNavigate = () => {
		return useNavigate({ from: this.fullPath });
	};
	Link = ((props) => {
		const _self$ = this;
		return _$createComponent(Link, _$mergeProps({ get from() {
			return _self$.fullPath;
		} }, props));
	});
}
function createRoute(options) {
	return new Route(options);
}
function createRootRouteWithContext() {
	return (options) => {
		return createRootRoute(options);
	};
}
const rootRouteWithContext = createRootRouteWithContext;
class RootRoute extends BaseRootRoute {
	/**
	* @deprecated `RootRoute` is now an internal implementation detail. Use `createRootRoute()` instead.
	*/
	constructor(options) {
		super(options);
	}
	useMatch = (opts) => {
		return useMatch({
			...opts,
			from: this.id
		});
	};
	useRouteContext = (opts) => {
		return useRouteContext({
			...opts,
			from: this.id
		});
	};
	useSearch = (opts) => {
		return useSearch({
			...opts,
			from: this.id
		});
	};
	useParams = (opts) => {
		return useParams({
			...opts,
			from: this.id
		});
	};
	useLoaderDeps = (opts) => {
		return useLoaderDeps({
			...opts,
			from: this.id
		});
	};
	useLoaderData = (opts) => {
		return useLoaderData({
			...opts,
			from: this.id
		});
	};
	useNavigate = () => {
		return useNavigate({ from: this.fullPath });
	};
	Link = ((props) => {
		const _self$2 = this;
		return _$createComponent(Link, _$mergeProps({ get from() {
			return _self$2.fullPath;
		} }, props));
	});
}
function createRouteMask(opts) {
	return opts;
}
class NotFoundRoute extends Route {
	constructor(options) {
		super({
			...options,
			id: "404"
		});
	}
}
function createRootRoute(options) {
	return new RootRoute(options);
}
export { NotFoundRoute, RootRoute, Route, RouteApi, createRootRoute, createRootRouteWithContext, createRoute, createRouteMask, getRouteApi, rootRouteWithContext };
