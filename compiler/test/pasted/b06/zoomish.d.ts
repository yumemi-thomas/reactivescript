export type ZoomEvent = { transform: { k: number; x: number; y: number } }
export type Zoom = { on(type: string, f: (e: ZoomEvent) => void): Zoom }
export declare function zoomish(): Zoom
export declare function zoomTo(z: Zoom, k: number): void
