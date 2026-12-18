import { StreamableFile } from "@nestjs/common";
import type { NestInterceptor } from "@nestjs/common";
import { Readable } from "node:stream";
import { map } from "rxjs";

// v2 omits the default event name. Existing 1.15 web tabs silently skip
// those messages, so restore it only for unnamed data frames.
async function* namedMessages(source: Readable) {
  let pending = "";
  for await (const chunk of source.setEncoding("utf8")) {
    pending += String(chunk);
    let end: number;
    while ((end = pending.indexOf("\n\n")) !== -1) {
      const frame = pending.slice(0, end + 2);
      pending = pending.slice(end + 2);
      yield /^data:/m.test(frame) && !/^event:/m.test(frame) ? "event: message\n" + frame : frame;
    }
  }
  if (pending) yield pending;
}

export const explicitMessageEvents: NestInterceptor<unknown, unknown> = {
  intercept(_context, next) {
    return next.handle().pipe(
      map((value: unknown) => {
        if (!(value instanceof StreamableFile)) return value;
        const { type } = value.getHeaders();
        if (!type.startsWith("text/event-stream")) return value;
        return new StreamableFile(Readable.from(namedMessages(value.getStream())), { type });
      }),
    );
  },
};
