import { ExpressAdapter } from "@nestjs/platform-express";
import { IncomingMessage, ServerResponse } from "http";
import { Socket } from "net";

import { SingleReplyExpressAdapter } from "./single-reply-express.adapter";

function responseThat({ hasEnded }: { hasEnded: boolean }): ServerResponse {
  const response = new ServerResponse(new IncomingMessage(new Socket()));
  if (hasEnded) {
    response.end();
  }
  return response;
}

describe("SingleReplyExpressAdapter", () => {
  const adapter = new SingleReplyExpressAdapter();
  let parentReply: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    parentReply = vi.spyOn(ExpressAdapter.prototype, "reply").mockReturnValue(undefined);
  });

  it("does not reply again to an ended response with nothing to send", () => {
    adapter.reply(responseThat({ hasEnded: true }), undefined);

    expect(parentReply).not.toHaveBeenCalled();
  });

  it("passes an ended response with a body on to Express's reply", () => {
    const response = responseThat({ hasEnded: true });

    adapter.reply(response, { id: "1" }, 200);

    expect(parentReply).toHaveBeenCalledWith(response, { id: "1" }, 200);
  });

  it("passes an open response on to Express's reply", () => {
    const response = responseThat({ hasEnded: false });

    adapter.reply(response, undefined, 204);

    expect(parentReply).toHaveBeenCalledWith(response, undefined, 204);
  });
});
