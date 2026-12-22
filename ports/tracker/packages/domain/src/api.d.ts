export type Role = "admin" | "member" | "viewer";
export type Status = "open" | "doing" | "done";
export type User = { name: string; roles: Record<string, Role>; projects: Project[] };
export type Project = { id: string; name: string; role: Role };
export type Issue = { id: number; project: string; title: string; status: Status; version: number };
export type IssuePage = { items: Issue[]; total: number; page: number; pages: number };
export type Change = { title?: string; status?: Status; version?: number };
export declare class Unauthorized extends Error {}
export declare class Forbidden extends Error {}
export declare class NotFound extends Error {}
export declare class Invalid extends Error {}
export declare class ServerError extends Error {}
export declare class Conflict extends Error {}
export declare function fetchMe(): Promise<User | null>;
export declare function fetchProjects(): Promise<Project[]>;
export declare function fetchIssues(project: string, q: string, status: string, page: number): Promise<IssuePage>;
export declare function fetchIssue(id: number): Promise<Issue>;
export declare function login(name: string): Promise<User>;
export declare function logout(): Promise<void>;
export declare function createIssue(project: string, id: number, title: string): Promise<Issue>;
export declare function patchIssue(id: number, change: Change): Promise<Issue>;
export declare function moveIssue(id: number, before: number | null): Promise<Issue>;
export declare function eventsUrl(project: string): string;
export declare function parseId(text: string): number;
