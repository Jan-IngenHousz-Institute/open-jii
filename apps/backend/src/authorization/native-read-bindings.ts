import { RequestMethod } from "@nestjs/common";
import {
  GUARDS_METADATA,
  INTERCEPTORS_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from "@nestjs/common/constants";
import { ModulesContainer } from "@nestjs/core";
import { ImplementInterceptor } from "@orpc/nest";
import { Session } from "@thallesp/nestjs-better-auth";

import { MCP_READ_BINDINGS } from "../common/modules/mcp/services/auth/mcp-tokens";
import { CAN_ACCESS_KEY, CanAccessGuard } from "./can-access.guard";
import type { CanAccessMetadata } from "./can-access.guard";

// Nest generates a unique key per custom parameter decorator. Compare the
// factory itself so @Req(), cookies or another custom parameter never qualify.
function parameters(controller: object, key: string): unknown[] {
  const values: unknown = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, key);
  return values && typeof values === "object" ? Object.values(values) : [];
}
class SessionParameter {
  sample(@Session() value: unknown) {
    return value;
  }
}
function factory(value: unknown) {
  return value && typeof value === "object" && "factory" in value ? value.factory : undefined;
}
const sessionFactory = factory(parameters(SessionParameter, "sample")[0]);

function readGuard(access: unknown, guards: unknown, template: string) {
  if (!access || typeof access !== "object" || !("action" in access) || access.action !== "read")
    return false;
  const param = "param" in access ? access.param : "id";
  return (
    typeof param === "string" &&
    template.includes("{" + param + "}") &&
    (!("source" in access) || access.source === "params") &&
    Array.isArray(guards) &&
    guards.includes(CanAccessGuard)
  );
}

/** Every route of the API, with its path as the contract writes it. */
function* apiRoutes(modules: ModulesContainer) {
  for (const module of modules.values()) {
    for (const { metatype: controller } of module.controllers.values()) {
      if (!controller) continue;
      const prefix: unknown = Reflect.getMetadata(PATH_METADATA, controller);
      if (typeof prefix !== "string") continue;
      for (const key of Object.getOwnPropertyNames(controller.prototype)) {
        const handler: unknown = Object.getOwnPropertyDescriptor(controller.prototype, key)?.value;
        if (typeof handler !== "function") continue;
        const method = Reflect.getMetadata(METHOD_METADATA, handler) as RequestMethod | undefined;
        const path: unknown = Reflect.getMetadata(PATH_METADATA, handler);
        if (method === undefined || typeof path !== "string") continue;
        const template = ("/" + prefix + "/" + path)
          .replace(/\/+/g, "/")
          .replace(/:(\w+)/g, "{$1}");
        yield { controller, key, handler, method, template };
      }
    }
  }
}

/** Only API handlers accepting the bridged researcher can be called. This is
 * shape information only. The native guard or use case still runs per call. */
export function nativeReadBindings(modules: ModulesContainer) {
  const paths = new Map<string, boolean>();
  for (const { controller, key, handler, method, template } of apiRoutes(modules)) {
    if (method !== RequestMethod.GET) continue;
    const access: unknown = Reflect.getMetadata(CAN_ACCESS_KEY, handler);
    const interceptors: unknown = Reflect.getMetadata(INTERCEPTORS_METADATA, handler);
    const guards: unknown = Reflect.getMetadata(GUARDS_METADATA, handler);
    const args = parameters(controller, key);
    const session = sessionFactory && args.length === 1 && factory(args[0]) === sessionFactory;
    const authenticated = ![
      "PUBLIC",
      "OPTIONAL",
      "ROLES",
      "ORG_ROLES",
      "REQUIRE_ACTIVE_ORG",
      "USER_HAS_PERMISSION",
      "MEMBER_HAS_PERMISSION",
    ].some((k) => Reflect.hasMetadata(k, handler) || Reflect.hasMetadata(k, controller));
    const authorized = access === undefined ? session : readGuard(access, guards, template);
    paths.set(
      template,
      Boolean(
        !paths.has(template) &&
          Array.isArray(interceptors) &&
          interceptors.includes(ImplementInterceptor) &&
          authenticated &&
          authorized &&
          (args.length === 0 || session),
      ),
    );
  }
  return paths;
}

export const readBindingsProvider = {
  provide: MCP_READ_BINDINGS,
  inject: [ModulesContainer],
  useFactory: nativeReadBindings,
};

export const ROUTE_ACCESS = Symbol("ROUTE_ACCESS");
/** What `@CanAccess` asks for on each route that has it, by method and path. */
export type RouteAccess = ReadonlyMap<string, CanAccessMetadata>;

export const routeAccessProvider = {
  provide: ROUTE_ACCESS,
  inject: [ModulesContainer],
  useFactory(modules: ModulesContainer): RouteAccess {
    const routes = new Map<string, CanAccessMetadata>();
    for (const { handler, method, template } of apiRoutes(modules)) {
      const access = Reflect.getMetadata(CAN_ACCESS_KEY, handler) as CanAccessMetadata | undefined;
      if (access) routes.set(`${RequestMethod[method]} ${template}`, access);
    }
    return routes;
  },
};
