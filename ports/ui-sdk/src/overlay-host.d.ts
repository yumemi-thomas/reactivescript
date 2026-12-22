import type { JSX } from "@solidjs/web"
import type { ToastItem, Toaster } from "@ui-sdk/core/toast"
import type { ConfirmEntry } from "@ui-sdk/core/dialog"
export function liveItem(read: () => ToastItem<JSX.Element>): ToastItem<JSX.Element>
export function regionAttrs(rest: object): Record<string, any>
export function hasRegion(toaster: Toaster<JSX.Element>): boolean
export function openConfirm(entry: ConfirmEntry): VoidFunction
