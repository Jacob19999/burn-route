import type { APIGatewayProxyHandlerV2 } from "aws-lambda";
import { ok } from "../lib/response.js";

export const handler: APIGatewayProxyHandlerV2 = async () => {
  return ok({
    status: "ok",
    service: "triaggent-api",
    version: process.env.SERVICE_VERSION ?? "0.1.0",
    now: new Date().toISOString(),
  });
};
