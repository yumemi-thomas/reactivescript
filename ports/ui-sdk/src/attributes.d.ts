import type { Owner, User } from "./host.js"
import type { JSX } from "@solidjs/web"
export function themed(owner: Owner, name: string, user: () => User): User | null
export function Attributes(props: User): JSX.Element
