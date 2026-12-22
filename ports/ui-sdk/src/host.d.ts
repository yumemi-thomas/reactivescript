import type { Feature, Part, Primitive, PrimitiveInstance } from "@ui-sdk/core"
import type { JSX } from "@solidjs/web"
export type { Feature, Part, Primitive }
export type Named = Record<string, unknown>
export type User = Record<string, any>
export type Owner = { instance: PrimitiveInstance; current: () => object; initial?: object }
export type Slot = { part: Part | null; attrs: User; state: User; user: User; present: boolean }
export type ElementView = { slot: Slot; children?: JSX.Element }
export type Group = { owner: Owner; value?: readonly string[] }
export declare function create(primitive: Primitive, options: () => object): Owner
export declare function optionsOf(owner: Owner): object
export declare function partOptions(owner: Owner, part: Part, named: Named): object
export declare function deliver(owner: Owner, options: object): void
export declare function apiOf(owner: Owner): any
export declare function withFeature(owner: Owner, feature: Feature): Owner
export declare function uniqueId(): string
export declare function partOf(owner: Owner, slot: string, named: Named, options: object): Part
export declare function selectionOf(part: Part, named: Named): string
export declare function listen(part: Part, changed: (live: boolean) => void): () => void
export declare function presentOf(part: Part, named: Named, options: object, tick: number): boolean
export declare function attrsOf(part: Part, named: Named, user: User, options: object, tick: number): User
export declare function stateOf(part: () => Part, named: () => Named, options: () => object, tick: () => number): User
export declare function elementProps(part: () => Part | null, attrs: () => User, user: () => User, state: () => User): User
export declare function buttonAction(handler: () => unknown): (event: Event, details: unknown) => unknown

export declare function childrenView(value: unknown, state: User): JSX.Element
export declare function toolbarScope(owner: Owner, disabled: boolean): () => unknown

export declare function formattedProps(props: User): User

export declare function fallbackProps(props: User, fallback: unknown): User
export declare function stableAttributes(read: () => User): { readonly value: User }
