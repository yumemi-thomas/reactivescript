// Signatures of the option helpers (upstream queryOptions.ts,
// infiniteQueryOptions.ts and mutationOptions.ts, TanStack/query@8bd6698,
// MIT). Each is the identity at run time; the overloads type the options.
import type { DefaultError, InfiniteData, QueryKey, QueryKeyWithDataTag, WithRequired } from "@tanstack/query-core";
import type {
  DefinedInitialDataInfiniteOptions, DefinedInitialDataOptions, MutationOptions,
  UndefinedInitialDataInfiniteOptions, UndefinedInitialDataOptions,
} from "./types.js";

/**
 * You can generally pass everything to `queryOptions` that you can also pass to `useQuery`. These options can
 * be shared across hooks and imperative APIs such as `queryClient.query`. `options.queryKey` is required and
 * is the query key to generate options for.
 *
 * This overload is selected when `initialData` is known to be defined, so the resulting `data` is never
 * `undefined` (unless a `select` changes `TData` to include `undefined`).
 * @param options - The {@link DefinedInitialDataOptions} to use — everything you can pass to `useQuery`, with `initialData` known to be defined.
 * @returns The same options object, typed so that `queryKey` carries the inferred data type.
 * @see {@link useQuery} to run a query with these options.
 * @example
 * ```tsx
 * import { For } from 'solid-js'
 * import { queryOptions, useQuery } from '@tanstack/solid-query'
 *
 * const postsOptions = queryOptions({
 *   queryKey: ['posts'],
 *   queryFn: fetchPosts,
 *   initialData: [],
 * })
 *
 * function Posts() {
 *   // `postsQuery.data` is `Post[]`, never `undefined`, thanks to `initialData` — even if a refetch fails,
 *   // so the list stays visible alongside the error.
 *   const postsQuery = useQuery(() => postsOptions)
 *
 *   return (
 *     <div>
 *       {postsQuery.isError ? <span>Error: {postsQuery.error.message}</span> : null}
 *       <ul>
 *         <For each={postsQuery.data}>{(post) => <li>{post.title}</li>}</For>
 *       </ul>
 *     </div>
 *   )
 * }
 * ```
 */
export declare function queryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: ReturnType<
    DefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>
  >,
): ReturnType<
  DefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>
> &
  QueryKeyWithDataTag<TQueryKey, TQueryFnData, TError>

/**
 * You can generally pass everything to `queryOptions` that you can also pass to `useQuery`. These options can
 * be shared across hooks and imperative APIs such as `queryClient.query`. `options.queryKey` is required and
 * is the query key to generate options for.
 * @param options - The {@link UndefinedInitialDataOptions} to use — everything you can pass to `useQuery`.
 * @returns The same options object, typed so that `queryKey` carries the inferred data type.
 * @see {@link useQuery} to run a query with these options.
 * @example
 * A parameterized factory, so the same options object can be reused per `id`:
 * ```tsx
 * import { Match, Switch } from 'solid-js'
 * import { queryOptions, useQuery } from '@tanstack/solid-query'
 *
 * const postOptions = (id: string) =>
 *   queryOptions({
 *     queryKey: ['post', id],
 *     queryFn: () => fetchPost(id),
 *   })
 *
 * function Post(props: { id: string }) {
 *   const postQuery = useQuery(() => postOptions(props.id))
 *
 *   return (
 *     <Switch>
 *       <Match when={postQuery.isPending}>Loading...</Match>
 *       <Match when={postQuery.isError}>Error: {postQuery.error.message}</Match>
 *       <Match when={postQuery.isSuccess}>
 *         <h1>{postQuery.data.title}</h1>
 *       </Match>
 *     </Switch>
 *   )
 * }
 * ```
 */
export declare function queryOptions<
  TQueryFnData = unknown,
  TError = DefaultError,
  TData = TQueryFnData,
  TQueryKey extends QueryKey = QueryKey,
>(
  options: ReturnType<
    UndefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>
  >,
): ReturnType<
  UndefinedInitialDataOptions<TQueryFnData, TError, TData, TQueryKey>
> &
  QueryKeyWithDataTag<TQueryKey, TQueryFnData, TError>

/**
 * You can generally pass everything to `infiniteQueryOptions` that you can also pass to `useInfiniteQuery`.
 * These options can be shared across hooks and imperative APIs such as `queryClient.infiniteQuery`.
 * `options.queryKey` is required and is the query key to generate options for.
 *
 * This overload is selected when `initialData` is known to be defined.
 * @param options - The {@link DefinedInitialDataInfiniteOptions} to use — everything you can pass to `useInfiniteQuery`, with `initialData` known to be defined.
 * @returns The same options object, typed so that `queryKey` carries the inferred data type.
 * @see {@link useInfiniteQuery} to run an infinite query with these options.
 * @example
 * ```tsx
 * import { For } from 'solid-js'
 * import { infiniteQueryOptions, useInfiniteQuery } from '@tanstack/solid-query'
 *
 * const projectsOptions = infiniteQueryOptions({
 *   queryKey: ['projects'],
 *   queryFn: ({ pageParam }) => fetchProjects(pageParam),
 *   initialPageParam: 0,
 *   getNextPageParam: (lastPage) => lastPage.nextId,
 *   initialData: { pages: [], pageParams: [] },
 * })
 *
 * function Projects() {
 *   // `projectsQuery.data` is never `undefined`, thanks to `initialData` — even if a refetch fails, so the
 *   // list stays visible alongside the error.
 *   const projectsQuery = useInfiniteQuery(() => projectsOptions)
 *
 *   return (
 *     <div>
 *       {projectsQuery.isError ? <span>Error: {projectsQuery.error.message}</span> : null}
 *       <ul>
 *         <For each={projectsQuery.data.pages}>
 *           {(page) => <For each={page.projects}>{(p) => <li>{p.name}</li>}</For>}
 *         </For>
 *       </ul>
 *     </div>
 *   )
 * }
 * ```
 */
export declare function infiniteQueryOptions<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: ReturnType<
    DefinedInitialDataInfiniteOptions<
      TQueryFnData,
      TError,
      TData,
      TQueryKey,
      TPageParam
    >
  >,
): ReturnType<
  DefinedInitialDataInfiniteOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryKey,
    TPageParam
  >
> &
  QueryKeyWithDataTag<TQueryKey, InfiniteData<TQueryFnData>, TError>

/**
 * You can generally pass everything to `infiniteQueryOptions` that you can also pass to `useInfiniteQuery`.
 * These options can be shared across hooks and imperative APIs such as `queryClient.infiniteQuery`.
 * `options.queryKey` is required and is the query key to generate options for.
 * @param options - The {@link UndefinedInitialDataInfiniteOptions} to use — everything you can pass to `useInfiniteQuery`.
 * @returns The same options object, typed so that `queryKey` carries the inferred data type.
 * @see {@link useInfiniteQuery} to run an infinite query with these options.
 * @example
 * A parameterized factory, so the same options object can be reused per `postId`:
 * ```tsx
 * import { For, Match, Switch } from 'solid-js'
 * import { infiniteQueryOptions, useInfiniteQuery } from '@tanstack/solid-query'
 *
 * const commentsOptions = (postId: string) =>
 *   infiniteQueryOptions({
 *     queryKey: ['post', postId, 'comments'],
 *     queryFn: ({ pageParam }) => fetchComments(postId, pageParam),
 *     initialPageParam: 0,
 *     getNextPageParam: (lastPage) => lastPage.nextId,
 *   })
 *
 * function Comments(props: { postId: string }) {
 *   const commentsQuery = useInfiniteQuery(() => commentsOptions(props.postId))
 *
 *   return (
 *     <Switch>
 *       <Match when={commentsQuery.isPending}>Loading...</Match>
 *       <Match when={commentsQuery.isError}>Error: {commentsQuery.error.message}</Match>
 *       <Match when={commentsQuery.isSuccess}>
 *         <ul>
 *           <For each={commentsQuery.data.pages}>
 *             {(page) => <For each={page.comments}>{(c) => <li>{c.text}</li>}</For>}
 *           </For>
 *         </ul>
 *       </Match>
 *     </Switch>
 *   )
 * }
 * ```
 */
export declare function infiniteQueryOptions<
  TQueryFnData,
  TError = DefaultError,
  TData = InfiniteData<TQueryFnData>,
  TQueryKey extends QueryKey = QueryKey,
  TPageParam = unknown,
>(
  options: ReturnType<
    UndefinedInitialDataInfiniteOptions<
      TQueryFnData,
      TError,
      TData,
      TQueryKey,
      TPageParam
    >
  >,
): ReturnType<
  UndefinedInitialDataInfiniteOptions<
    TQueryFnData,
    TError,
    TData,
    TQueryKey,
    TPageParam
  >
> &
  QueryKeyWithDataTag<TQueryKey, InfiniteData<TQueryFnData>, TError>

export declare function mutationOptions<TData = unknown, TError = DefaultError, TVariables = void, TOnMutateResult = unknown>(
  options: WithRequired<MutationOptions<TData, TError, TVariables, TOnMutateResult>, "mutationKey">,
): WithRequired<MutationOptions<TData, TError, TVariables, TOnMutateResult>, "mutationKey">;
export declare function mutationOptions<TData = unknown, TError = DefaultError, TVariables = void, TOnMutateResult = unknown>(
  options: Omit<MutationOptions<TData, TError, TVariables, TOnMutateResult>, "mutationKey">,
): Omit<MutationOptions<TData, TError, TVariables, TOnMutateResult>, "mutationKey">;
