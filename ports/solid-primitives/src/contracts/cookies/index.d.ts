import { type Signal } from "solid-js";
export declare function parseCookie(cookie: string, key: string): string | undefined;
export declare function getCookiesString(): string;
export type MaxAgeOptions = {
    cookieMaxAge?: number;
};
export type ServerCookieOptions<T = string> = MaxAgeOptions & {
    deserialize?: (str: string | undefined) => T;
    serialize?: (value: T) => string;
};
export declare function createServerCookie<T>(name: string, options: ServerCookieOptions<T> & {
    deserialize: (str: string | undefined) => T;
    serialize: (value: T) => string;
}): Signal<T>;
export declare function createServerCookie(name: string, options?: ServerCookieOptions): Signal<string | undefined>;
export type Theme = "light" | "dark";
export type UserThemeOptions = MaxAgeOptions & {
    defaultValue?: Theme;
};
export declare function createUserTheme(name: string | undefined, options: UserThemeOptions & {
    defaultValue: Theme;
}): Signal<Theme>;
export declare function createUserTheme(name?: string, options?: UserThemeOptions): Signal<Theme | undefined>;
