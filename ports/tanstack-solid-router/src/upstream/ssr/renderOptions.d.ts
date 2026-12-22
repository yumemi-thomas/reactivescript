import type { renderToStream } from '@solidjs/web';
import type { AnyRouter } from '@tanstack/router-core';
/** Solid renderer options shared by the stream and string paths. */
export declare function getSolidRenderOptions(router: AnyRouter, manifest?: unknown): Parameters<typeof renderToStream>[1];
