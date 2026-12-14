import { Body, Controller, Post } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { Test } from "@nestjs/testing";
import { randomUUID } from "node:crypto";

import { RUN_RESULT_BODY_LIMIT_BYTES } from "@repo/api/domains/agent-change/run-result.schema";

import { configureJsonBodyParser } from "../common/config/body-parser";
import { requestsTo } from "./local-requests";

const path = "/api/v1/agent-changes/workbooks/";

@Controller()
class ParserProbe {
  @Post([path + ":workbookId/run-results", "/ordinary"])
  echo(@Body() body: { data: string }) {
    return { length: body.data.length };
  }
}

it("enforces the run route's 512 KiB limit before the ordinary 10 MiB JSON parser", async () => {
  const module = await Test.createTestingModule({ controllers: [ParserProbe] }).compile();
  const app = module.createNestApplication<NestExpressApplication>({
    bodyParser: false,
    logger: false,
  });
  configureJsonBodyParser(app);
  try {
    const request = await requestsTo(app);
    const url = path + randomUUID() + "/run-results";
    const data = "x".repeat(RUN_RESULT_BODY_LIMIT_BYTES - JSON.stringify({ data: "" }).length);
    await request.post(url).send({ data }).expect(201, { length: data.length });
    await request
      .post(url)
      .send({ data: data + "x" })
      .expect(413);
    await request
      .post(url + "/?retry=1")
      .send({ data: data + "x" })
      .expect(413);
    await request
      .post("/ordinary")
      .send({ data: data + "x" })
      .expect(201, { length: data.length + 1 });
  } finally {
    await app.close();
  }
});
