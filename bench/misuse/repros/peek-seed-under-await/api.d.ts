export type Tag = { label: string };
export type Profile = { name: string; email: string; tags: Tag[] };
export declare class Taken extends Error { constructor(email: string); }
export declare function fetchProfile(id: number): Promise<Profile>;
export declare function fetchSlow(id: number): Promise<Profile>;
export declare function saveProfile(id: number, data: Profile): Promise<Profile>;
export declare function initials(name: string): string;
export declare const blankProfile: Profile;
export declare function makeBox<T>(init: T): { value: T };
export declare function makeCell(init: string): { current: () => string; label: () => string };
