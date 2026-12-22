import type { FieldOutsideSlot } from "@ui-sdk/core/renderer"
import type { Owner, Slot, User } from "./host.js"
import type { JSX } from "@solidjs/web"
export { fieldOutsideErrorShown } from "@ui-sdk/core/renderer"
export type { FieldOutsideSlot, Slot }
export type FieldScope = { owner: Owner; name?: string; disabled?: boolean }
export type FieldView = { field: FieldScope | null; slot: Slot; children?: JSX.Element }
export declare function outside(slot: FieldOutsideSlot, user: User): Slot
export declare function errorProps(user: User): User
export declare function nativeName(user: User, name: () => string | undefined): User
export declare function fieldUser(element: User, user: () => User): User
export declare function fieldAttrs(attrs: User, element: User): User

export declare function controlBindings(scope: () => FieldScope | null, own: User | undefined, tick: () => number): (props: User) => User
export declare function controlId(field: FieldScope | null): string | undefined
