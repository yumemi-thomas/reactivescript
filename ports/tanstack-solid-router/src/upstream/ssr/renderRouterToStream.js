// packages/solid-router/src/ssr/renderRouterToStream.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "@solidjs/web";
import { isbot } from "isbot";
import { createSsrStreamResponse, getSsrStatus, transformReadableStreamWithRouter, waitForRequest } from "@tanstack/router-core/ssr/server";
import { getSolidRenderOptions } from "./renderOptions.js";
const doctype = new TextEncoder().encode("<!DOCTYPE html>");
const renderRouterToStream = async ({ request, router, responseHeaders, children, manifest }) => {
	const signal = request.signal;
	if (signal.aborted) {
		router.serverSsr?.cleanup();
		throw signal.reason;
	}
	try {
		const stream = Solid.renderToStream(() => children, getSolidRenderOptions(router, manifest));
		let doctypeWritten = false;
		const { readable, writable } = new TransformStream({ 
		// The doctype joins the shell so it stays one renderer record.
transform(chunk, controller) {
			if (doctypeWritten) {
				controller.enqueue(chunk);
				return;
			}
			doctypeWritten = true;
			const out = new Uint8Array(doctype.length + chunk.length);
			out.set(doctype, 0);
			out.set(chunk, doctype.length);
			controller.enqueue(out);
		} });
		const rendererAbort = isbot(request.headers.get("User-Agent")) ? new AbortController() : void 0;
		const responseStream = transformReadableStreamWithRouter(router, readable, {
			rendererSafePoint: "record-end",
			signal,
			onAbort: rendererAbort ? (reason) => rendererAbort.abort(reason) : void 0
		});
		if (rendererAbort) {
			await waitForRequest(stream, rendererAbort.signal);
		}
		void Promise.resolve(stream.pipeTo(writable)).catch((error) => {
			console.error("Error in Solid render stream:", error);
			void writable.abort(error).catch(() => {});
		});
		return createSsrStreamResponse(router, new Response(responseStream, {
			status: getSsrStatus(router),
			headers: responseHeaders
		}));
	} catch (error) {
		router.serverSsr?.cleanup();
		throw error;
	}
};
export { renderRouterToStream };
