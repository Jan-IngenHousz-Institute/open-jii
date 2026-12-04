import { Injectable } from "@nestjs/common";
import type { NestMiddleware } from "@nestjs/common";
import type { NextFunction, Request, Response } from "express";

export interface TimedRequest extends Request {
  startedAt: number;
}

@Injectable()
export class RequestStartMiddleware implements NestMiddleware {
  use(request: TimedRequest, _response: Response, next: NextFunction): void {
    request.startedAt = performance.now();
    next();
  }
}
