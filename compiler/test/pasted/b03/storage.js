// a primitive that wraps a Solid signal: the signal is made here (guide/libraries.md, "A few lines of your own JavaScript")
import { createSignal } from "solid-js"
import { makePersisted } from "@solid-primitives/storage"
export const persisted = (init, options) => makePersisted(createSignal(init), options)
