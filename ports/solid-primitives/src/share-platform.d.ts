import type { SocialShareOptions } from "./share.js";
export function encode(value: string): string;
export function sender(denial: Function): (data: ShareData) => Promise<void>;
export function web(send: (data: ShareData) => Promise<void>): { share: (data: ShareData) => Promise<void>; pending: () => boolean; status: () => boolean | undefined; message: () => string | undefined };
export function popup(read: () => SocialShareOptions, host: Window | undefined, rules: object): { share: (network?: string) => void; close: () => void; isSharing: () => boolean };
