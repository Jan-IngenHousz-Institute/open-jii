import nock from "nock";

import { DatabricksAuthService } from "../common/modules/databricks/services/auth/auth.service";
import { DatabricksGatewayService } from "../common/modules/databricks/services/gateway/gateway.service";

/** Texts that share words get similar vectors, which is all these tests need from a model. */
export function fakeEmbedding(text: string): number[] {
  const vector = new Array<number>(DatabricksGatewayService.EMBEDDING_DIMENSIONS).fill(0);
  vector[0] = 0.01;
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    let hash = 7;
    for (const letter of word) hash = (hash * 31 + letter.charCodeAt(0)) % 1021;
    vector[hash + 1] += 1;
  }
  return vector;
}

/** Answers every embedding request and returns the batches of texts it was sent. */
export function mockGatewayEmbeddings(): string[][] {
  const batches: string[][] = [];
  const host = nock(`${process.env.DATABRICKS_HOST}`).persist();
  host
    .post(DatabricksAuthService.TOKEN_ENDPOINT)
    .reply(200, { access_token: "mock-token", expires_in: 3600, token_type: "Bearer" });
  host.post(`${DatabricksGatewayService.GATEWAY_ENDPOINT}/embeddings`).reply(200, (_uri, body) => {
    const { input } = body as { input: string[] };
    batches.push(input);
    return { data: input.map((text, index) => ({ index, embedding: fakeEmbedding(text) })) };
  });
  return batches;
}
