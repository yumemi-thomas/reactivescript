import { QueryClient as QueryCoreClient } from "@tanstack/query-core";
import type { QueryClientConfig } from "./types.js";
export declare class QueryClient extends QueryCoreClient {
  constructor(config?: QueryClientConfig);
}
