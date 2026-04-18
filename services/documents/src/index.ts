import type { APIGatewayProxyHandlerV2 } from "aws-lambda";

// Transfer-document generation (Claude structured output → @react-pdf/renderer → S3).
// Lands Hour 13-17 per BurnRoute.md roadmap.
export const handler: APIGatewayProxyHandlerV2 = async () => ({
  statusCode: 501,
  body: JSON.stringify({ error: "not implemented — Hour 13-17" }),
});
