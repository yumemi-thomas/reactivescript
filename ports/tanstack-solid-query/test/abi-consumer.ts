// G9: a TypeScript app that installs the built package and uses its module factory ABI as the generated
// dist/*.d.ts declares it (the default export). Checked by test/abi.mjs with tsc --strict (every @ts-expect-error must be
// an error), then run under Node against the server build. Each hook call is paired with the same call through the
// reviewed test adapter (adapter.d.mts, itself checked `Same` against the projection), so the generated ABI is held to
// the adapter's restated upstream types: same result type, call for call.
import make from "@rx-ports/tanstack-solid-query";
import { createApp } from "@reactivescript/runtime";
import { createRoot } from "solid-js";
import type { DefinedUseQueryResult, UseQueryResult, UseMutationResult } from "../dist/types.js";

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
const same = <T extends true>(): void => {};
const eq = (name: string, got: unknown, want: unknown): void => { if (got !== want) throw Error(name + ": " + String(got) + " !== " + String(want)); };
declare const adapter: typeof import("./adapter.mjs");

const api = make(createApp({ request: new Request("http://localhost/") }));

// Values are accessors: the class, an identity helper.
const QueryClient = api.QueryClient();
same<Same<typeof QueryClient, typeof import("../dist/client.js").QueryClient>>();
const opts = api.queryOptions()({ queryKey: ["n"], queryFn: () => 1 });
eq("queryOptions", opts.queryKey[0], "n");

await createRoot(async dispose => {
  const client = new QueryClient();

  // useQuery: options by getter or plain value (E-9b), both overloads (OV-1); the call is an accessor of the result.
  const defined = api.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1, initialData: 1 }), () => client);
  same<Same<ReturnType<typeof defined>, DefinedUseQueryResult<number, Error>>>();
  const plain = api.useQuery({ queryKey: ["b"], queryFn: () => "s" }, client);
  same<Same<ReturnType<typeof plain>, UseQueryResult<string, Error>>>();
  eq("useQuery defined data", defined().data, 1);
  eq("useQuery by value answers an accessor", typeof plain, "function");   // (its fields wait for the answer on the server)

  // useMutation and the aggregates.
  const mutation = api.useMutation(() => ({ mutationFn: async (v: number) => String(v * 2) }), () => client);
  same<Same<ReturnType<typeof mutation>, UseMutationResult<string, Error, number, unknown>>>();
  eq("mutate", await mutation().mutate(21), "42");
  const fetching = api.useIsFetching(undefined, () => client);
  same<Same<typeof fetching, () => number>>();
  eq("useIsFetching", typeof fetching(), "number");
  const states = api.useMutationState({ select: m => m.state.status }, client);
  same<Same<typeof states, () => Array<"idle" | "pending" | "success" | "error">>>();
  eq("useMutationState", Array.isArray(states()), true);
  dispose();
});

// The ABI against the reviewed adapter, call for call.
export function againstAdapter(): void {
  same<Same<ReturnType<ReturnType<typeof api.useQuery<number, Error, number, ["a"]>>>, ReturnType<typeof adapter.useQuery<number, Error, number, ["a"]>>>>();
  const a1 = api.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1, initialData: 1 }))();
  const b1 = adapter.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1, initialData: 1 }));
  same<Same<typeof a1, typeof b1>>();
  const a2 = api.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1 }))();
  const b2 = adapter.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1 }));
  same<Same<typeof a2, typeof b2>>();
  const a3 = api.useInfiniteQuery(() => ({ queryKey: ["i"], queryFn: ({ pageParam }) => pageParam, initialPageParam: 0, getNextPageParam: (last: number) => last + 1 }))();
  const b3 = adapter.useInfiniteQuery(() => ({ queryKey: ["i"], queryFn: ({ pageParam }) => pageParam, initialPageParam: 0, getNextPageParam: (last: number) => last + 1 }));
  same<Same<typeof a3, typeof b3>>();
  const a4 = api.useMutation(() => ({ mutationFn: async (v: number) => v }))();
  const b4 = adapter.useMutation(() => ({ mutationFn: async (v: number) => v }));
  same<Same<typeof a4, typeof b4>>();
  const a5 = api.useQueries(() => ({ queries: [{ queryKey: ["x"], queryFn: () => 1 }, { queryKey: ["y"], queryFn: () => "y" }] }))();
  const b5 = adapter.useQueries(() => ({ queries: [{ queryKey: ["x"], queryFn: () => 1 }, { queryKey: ["y"], queryFn: () => "y" }] }));
  same<Same<typeof a5, typeof b5>>();
  same<Same<ReturnType<typeof api.useIsMutating>, ReturnType<typeof adapter.useIsMutating>>>();
  // a ref parameter: the adapter's getter, or the value it answers (E-9b)
  type Filters = Parameters<typeof adapter.useIsMutating>[0];
  same<Same<Parameters<typeof api.useIsMutating>[0], Filters | ReturnType<NonNullable<Filters>>>>();
}

export function wrong(client: InstanceType<typeof QueryClient>): void {
  // @ts-expect-error a value export is an accessor: call it for the class
  new api.QueryClient();
  // @ts-expect-error the call answers an accessor of the result
  api.useQuery(() => ({ queryKey: ["a"], queryFn: () => 1 })).data;
  // @ts-expect-error a query key is an array
  api.useQuery(() => ({ queryKey: "a", queryFn: () => 1 }));
  // @ts-expect-error a plain options value is checked as the getter's is
  api.useQuery({ queryKey: "a" });
  // @ts-expect-error useIsFetching's filters omit fetchStatus
  api.useIsFetching(() => ({ fetchStatus: "idle" as const }), client);
  // @ts-expect-error a client is a QueryClient, by getter or value
  api.useIsFetching(undefined, () => 1);
  // @ts-expect-error mutate's variables are the mutationFn's
  api.useMutation(() => ({ mutationFn: async (v: number) => v }))().mutate("x");
  // @ts-expect-error useIsRestoring is not instantiating: its call answers the host's reader as projected
  api.useIsRestoring()()();
}
console.log("✓ abi consumer: runtime calls answer as declared");
