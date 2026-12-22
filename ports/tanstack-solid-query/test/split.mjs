import { checkSplit } from "../../check-split.mjs";

checkSplit(import.meta.url, pkg => {
  const values = ["useQuery", "QueryClient", "queryOptions"];
  const type = "UseQueryResult<number>";
  const dependent = `import { queryOptions } from "${pkg.name}"
export { queryOptions, QueryClient } from "${pkg.name}"
export fn keyOf(k: string): string => k + "!"
export opts = queryOptions({ queryKey: ["dep"], queryFn: () => 1 })
`;
  const rxModule = `import { useQuery, QueryClient } from "${pkg.name}"
import { keyOf } from "dep"
export fn same(c: QueryClient): QueryClient => c
export component Show() {
  q = useQuery({ queryKey: [keyOf("a")], queryFn: () => 1 })
  errored fallback(e) { <p>x</p> } { <p>{q.data}</p> }
}
`;
  const runFactory = `eq("factory member", typeof api.useQuery, "function");
eq("value accessor", typeof api.queryOptions(), "function");
eq("dep factory", d.keyOf("k"), "k!");
eq("dep re-export", d.opts().queryKey[0], "dep");`;
  return { values, type, dependent, rxModule, runFactory };
});
