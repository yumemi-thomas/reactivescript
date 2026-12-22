export type Role = { id: string; label: string };
export type Member = { id: number; name: string; role: string };
export type Settings = { notify: boolean };
export declare class Refused extends Error { constructor(message: string); }
export declare function fetchMembers(): Promise<Member[]>;
export declare function saveMember(id: number, patch: { name: string; role: string }): Promise<Member>;
export declare function fetchSettings(): Promise<Settings>;
export declare function saveSettings(next: Settings): Promise<Settings>;
export declare const roles: Role[];
export declare function roleOf(id: string): Role | null;
