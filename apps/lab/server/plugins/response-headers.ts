import { definePlugin } from "nitro";
import { applyMediaRange } from "../media-ranges";
import { applyResponseHeaders } from "../response-headers";

export default definePlugin((app) => {
	const fetch = app.fetch;
	app.fetch = async (request) => applyMediaRange(await fetch(request), request);
	app.hooks.hook("response", (response, event) => {
		applyResponseHeaders(response, new URL(event.req.url).pathname);
	});
});
