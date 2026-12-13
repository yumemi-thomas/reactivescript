// a primitive that wraps a Solid signal: make the signal here (as guide/libraries.md says)
import { createSignal } from "solid-js"
import { makePersisted } from "@solid-primitives/storage"
export const persisted = (init, options) => makePersisted(createSignal(init), options)
export const applyTheme = (theme, size) => { document.documentElement.dataset.theme = theme; document.documentElement.style.fontSize = size + "px" }
