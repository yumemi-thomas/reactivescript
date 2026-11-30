import type { Accessor } from "solid-js"
export declare function persisted(init: string, options?: { name?: string }): [Accessor<string>, (v: string) => void]
