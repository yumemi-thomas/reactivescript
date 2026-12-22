import type { QueryClient } from "@tanstack/solid-query";
export type Tag = "all" | "home" | "work";
export type Todo = { id: number; title: string; done: boolean; tag: "home" | "work" };
export declare class NotFound extends Error { id: number; constructor(id: number); }
export declare class Refused extends Error { constructor(msg: string); }
export declare function fetchTodos(tag: Tag): Promise<Todo[]>;
export declare function fetchTodo(id: number): Promise<Todo>;
export declare function addTodo(input: { title: string; tag: "home" | "work" }): Promise<Todo>;
export declare function renameTodo(input: { id: number; title: string }): Promise<Todo>;
export declare function toggleTodo(id: number): Promise<Todo>;
export declare function makeClient(): QueryClient;
export declare const sharedClient: QueryClient;
export declare function track(line: string): void;
export declare function inBrowser(): boolean;
export declare function clockLabel(): string;
