export type Note = { id: number; title: string; body: string };
export declare class Conflict extends Error { constructor(message: string); }
export declare function fetchNotes(query: string, limit: number): Promise<Note[]>;
export declare function saveNote(id: number, body: string): Promise<Note>;
export declare const bus: EventTarget & { listeners: number };
