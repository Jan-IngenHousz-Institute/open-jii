// Loaded only by the Playwright server child. No upstream request can leave loopback.
const local = new URL(process.env.OPENJII_FIXTURE_URL);
if (local.protocol !== "https:" || local.hostname !== "127.0.0.1")
	throw new Error("Expected the local HTTPS session fixture");
const upstream = process.env.OPENJII_AUTH_URL;
const fetchLocal = globalThis.fetch;
globalThis.fetch = (input, options) => {
	if (typeof input !== "string" || !input.startsWith(`${upstream}/`))
		throw new Error("Unexpected request from the Playwright server");
	return fetchLocal(local.origin + input.slice(upstream.length), options);
};
