export type FaviconRel = "icon" | "shortcut icon" | "apple-touch-icon";
export type FaviconOptions = {
    rel?: FaviconRel;
};
export type FaviconController = {
    readonly href: string;
    setHref: (href: string) => void;
    dispose: () => void;
};
export declare function resolveFaviconHref(href: string): string;
export declare function bindFaviconLink(rel: FaviconRel, href: string): FaviconController;
