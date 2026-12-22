export type Person = { id: string; name: string; role: string };
export declare class NotFound extends Error { constructor(id: string); }
export declare class Denied extends Error { constructor(); }
export declare function fetchPeople(q: string): Promise<Person[]>;
export declare function fetchPerson(id: string): Promise<Person>;
export declare function savePerson(input: { id: string; name: string }): Promise<Person>;
export declare function currentUser(): string | null;
export declare function signIn(name: string): Promise<string>;
export declare function signOut(): void;
export declare function track(line: string): void;
export declare function onHistory(run: () => void): () => void;
