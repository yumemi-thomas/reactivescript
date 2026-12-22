import type { Owner, Slot } from "./host.js"
import type { JSX } from "@solidjs/web"

export declare function keyOf(owner: Owner, value: unknown): string
export declare function serialized(owner: Owner, value: unknown): string[]
export declare function listContent(slot: Slot, body: { content?: unknown; children?: JSX.Element }): Slot

import type { ListGroup, ListSeparator, ListData } from "@ui-sdk/core/listbox"
export declare function isString(entry: unknown): entry is string
import type { CommandData, CommandDataGroup } from "@ui-sdk/core/command"
export declare function hasType(entry: CommandData[number]): entry is CommandDataGroup | ListSeparator
export declare function hasType(entry: ListData<unknown>[number]): entry is ListGroup<unknown> | ListSeparator

import type { User } from "./host.js"
export declare function pageList(props: User): User
export declare function starIndices(max?: number): number[]
export function monthOffsets(count?: number): number[]
export { NoHydration } from "@solidjs/web"
export function itemFile(file: File | undefined): File
export function groupListener(callback: (value: boolean) => void): (value: boolean) => void
export function itemPart(owner: Owner, item: { value: string }): { value: string }
export { Portal as TokenPortal } from "@solidjs/web"
export function prepareEditor(owner: Owner, custom: boolean): Owner
export function editorHTML(owner: Owner): import("@ui-sdk/core/token-input").TokenInputValue
export function tokenHosts(owner: Owner, changed: (hosts: import("./parts.js").TokenHost[]) => void): VoidFunction
export declare function panelLocation(owner: Owner, value: string, revision: number): Element | "inline" | "popup"
export declare function presetId(value: unknown): string
export type ChildCount = { present(): boolean; add(): void }
export declare function childCount(): ChildCount
export declare function markChild(count: ChildCount | null): void
export { selectAllKey } from "@ui-sdk/core/renderer"
export declare function prepareSelection(owner: Owner): void
export declare function placeholderOf(owner: Owner): string | undefined
export declare function hasChildren(props: object): boolean
