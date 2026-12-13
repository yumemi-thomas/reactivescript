export type Account = { email: string; username: string }
export type Profile = { name: string; city: string }
export type Wizard = { step: number; account: Account; profile: Profile }
export declare function loadWizard(): Wizard
export declare function saveWizard(w: Wizard): void
export declare function clearWizard(): void
