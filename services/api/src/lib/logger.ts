import { Logger } from "@aws-lambda-powertools/logger";

// Shared Powertools logger per Triaggent.md L569 ("CloudWatch structured
// logging"). Emits JSON with serviceName + caseId context so CloudWatch
// Insights queries on caseId Just Work.
export const logger = new Logger({
  serviceName: "triaggent-api",
  logLevel: (process.env.LOG_LEVEL as "INFO" | "DEBUG" | "WARN" | "ERROR") ?? "INFO",
});
