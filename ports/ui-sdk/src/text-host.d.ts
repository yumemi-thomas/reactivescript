import type { Owner, User } from "./host.js"
import type { InputOptions } from "@ui-sdk/core/input"
type Text = () => string | undefined
export declare function isSet(value: unknown): boolean
export declare function textProps(user: User, name: Text, value: Text, defaultValue: Text): User
export declare function keepControlled(value: Text, notify: () => InputOptions["onValueChange"]): {
  change: NonNullable<InputOptions["onValueChange"]>
  attach(owner: Owner): () => void
}
import type { Slot } from "./host.js"
export declare function splitNames(user: User, otp: boolean): { root: User; input: User }
export declare function startingText(slot: Slot, fixed: boolean): Slot
export declare function withInput(slot: Slot, body: User): Slot
export declare function rangeValue(value: unknown): boolean
