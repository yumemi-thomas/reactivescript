import type { Mutation, QueryClient } from "@tanstack/query-core";
export { clientOf } from "./context.js";
export declare function mutationTracker(): {
  begin(client: QueryClient, mutation: Mutation<any, any, any, any>): void;
  end(mutation: Mutation<any, any, any, any>): void;
  clear(): void;
  readonly failureCount: number;
  readonly failureReason: any;
  readonly isPaused: boolean;
  readonly submittedAt: number;
};
export declare function buildMutation(client: QueryClient, options: any): Mutation<any, any, any, any>;
export declare function execute(mutation: Mutation<any, any, any, any>, variables: any): Promise<any>;
export declare function submittedAt(mutation: Mutation<any, any, any, any>): number;
export declare function report(error: unknown): void;
export declare function rejecting<V, D>(run: (variables: V) => Promise<D>, client: () => import("@tanstack/query-core").QueryClient, options: () => any): (variables?: V) => Promise<D>;
export declare function throwOnError(state: () => { status: string; error: unknown }, options: () => { throwOnError?: unknown }): void;
