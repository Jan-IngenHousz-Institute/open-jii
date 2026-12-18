export function operationToolName(name: string): string {
  const wire = name.replaceAll(".", "_");
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(wire))
    throw new Error("Unsupported MCP operation name: " + name);
  return wire;
}
