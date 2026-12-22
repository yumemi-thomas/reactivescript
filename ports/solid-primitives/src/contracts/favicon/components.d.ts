import type { Component } from "solid-js";
import type { FaviconOptions } from "./link.js";
export type FaviconLinkProps = {
    href: string;
} & FaviconOptions;
export declare const FaviconLink: Component<FaviconLinkProps>;
