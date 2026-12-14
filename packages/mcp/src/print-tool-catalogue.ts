import { renderToolCatalogue } from "./render-tool-catalogue.ts";
import { TOOL_REGISTRY } from "./tool-registry.ts";

process.stdout.write(renderToolCatalogue(Object.values(TOOL_REGISTRY)));
