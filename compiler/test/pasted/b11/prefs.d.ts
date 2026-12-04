export type Prefs = { theme: "light" | "dark" | "system"; fontSize: number; lang: string; emails: boolean }
export declare function persisted<T>(init: T, options?: { name?: string }): [() => T, (v: T) => void]
export declare function applyTheme(theme: string, size: number): void
