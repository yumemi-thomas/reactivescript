type Mode = "assertive" | "polite";
export function appendMessage(message: string, mode: Mode, timeout: number, style: object | string): void;
export function clearMessages(mode: Mode): void;
export function destroyRegion(): void;
