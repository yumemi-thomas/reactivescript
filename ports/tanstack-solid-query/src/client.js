// The query-core client under Solid's config type (upstream QueryClient.ts,
// TanStack/query@8bd6698, MIT): the same constructor, a distinct class.
import { QueryClient as QueryCoreClient } from "@tanstack/query-core";

export class QueryClient extends QueryCoreClient {
  constructor(config = {}) {
    super(config);
  }
}
