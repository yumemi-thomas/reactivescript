import { type MemoOptions, type SourceAccessor } from "solid-js";
import { type DocumentNode } from "graphql";
import type { TypedDocumentNode } from "@graphql-typed-document-node/core";
import { type MaybeAccessor, type Modify } from "../../utils.js";
export type RequestHeaders = {
    [key: string]: string;
};
export type RequestOptions<V extends object = {}> = Modify<Omit<RequestInit, "body">, {
    headers?: RequestHeaders;
    variables?: V;
    fetcher?: typeof fetch;
}>;
export declare class GraphQLError extends Error {
    locations?: {
        line: number;
        column: number;
    }[] | undefined;
    extensions?: Record<string, any> | undefined;
    constructor(message: string, locations?: {
        line: number;
        column: number;
    }[] | undefined, extensions?: Record<string, any> | undefined);
}
export type GraphQLQueryOptions<TResult> = Pick<MemoOptions<TResult | undefined>, "name" | "loadingValue" | "ssrSource" | "deferStream" | "equals">;
export type GraphQLClientQuery = <TResult = unknown, TVariables extends object = {}>(query: string | DocumentNode | TypedDocumentNode<TResult, TVariables>, variables?: MaybeAccessor<TVariables | false | undefined | null>, options?: GraphQLQueryOptions<TResult>) => SourceAccessor<TResult | undefined>;
export declare const createGraphQLClient: (url: MaybeAccessor<string>, options?: MaybeAccessor<Omit<RequestOptions, "variables">>) => GraphQLClientQuery;
export type GraphQLMutationOptions<TVariables extends object = {}> = {
    optimistic?: (variables: TVariables) => void;
    refresh?: SourceAccessor<any>[];
    multipart?: boolean;
    signal?: AbortSignal;
};
export type GraphQLClientMutation = <TResult = unknown, TVariables extends object = {}>(mutation: string | DocumentNode | TypedDocumentNode<TResult, TVariables>, variables?: TVariables, options?: GraphQLMutationOptions<TVariables>) => Promise<TResult>;
export declare const createGraphQLMutation: (url: MaybeAccessor<string>, options?: MaybeAccessor<Omit<RequestOptions, "variables">>) => GraphQLClientMutation;
export declare function request<T = any, V extends object = {}>(url: string, query: string | DocumentNode | TypedDocumentNode<T, V>, options?: RequestOptions<V>): Promise<T>;
export declare function multipartRequest<T = any, V extends object = {}>(url: string, query: string | DocumentNode | TypedDocumentNode<T, V>, options?: Omit<RequestOptions<V>, "method">): Promise<T>;
export declare function makeMultipartBody(query: string, variables: object): FormData;
export declare const gql: (query: TemplateStringsArray, ...expressions: any[]) => string;
