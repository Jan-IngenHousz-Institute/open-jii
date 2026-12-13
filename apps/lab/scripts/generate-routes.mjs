import { resolveConfig } from "vite";

// The Start plugin generates routes in configResolved, including its Register
// footer. Resolve the same build configuration without bundling the application.
await resolveConfig({}, "build");
