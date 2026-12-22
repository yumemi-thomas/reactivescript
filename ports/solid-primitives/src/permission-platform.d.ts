type Request = PermissionDescriptor | PermissionName | "microphone" | "camera";
export function descriptor(name: Request): { name: Request } | PermissionDescriptor;
export function query(request: object, fallback: (error: string) => string | undefined, update: (state: PermissionState) => void): void;
