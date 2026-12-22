// The instances consumer's JavaScript: a memory history at a fixed path, and a Query client of the port's class.
import { createMemoryHistory } from "@tanstack/history";

export const memoryHistory = path => createMemoryHistory({ initialEntries: [path] });
export const makeClient = QueryClient => new QueryClient({ defaultOptions: { queries: { retry: false } } });
