import type { JSX } from "@solidjs/web"
import type { Owner, User } from "./host.js"
export type Container = Element | DocumentFragment | null | undefined
export type Popup = { owner: Owner; container?: Container }
export type Hint = { owner: Owner | null; shortcut?: string }
export declare function register(controller: object | undefined, owner: Owner): void | (() => void)
export declare function targetOf(controller: object | undefined): Owner | undefined
export declare function portalTarget(container: Container): Element | DocumentFragment | null
export declare function PopupPortal(props: { mount: Element | DocumentFragment; children?: JSX.Element }): JSX.Element
export type SheetTarget = { element: HTMLElement | null; ref: (node: HTMLElement) => void; clear: () => void }
export declare function sheetTarget(): SheetTarget
export { Portal as SheetPortal } from "@solidjs/web"
