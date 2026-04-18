import type { ScheduledHandler } from "aws-lambda";

// Fallback cascade: cache → TinyFish → Retell → "call to confirm" flag.
// Implementation lands Hour 9-13 per BurnRoute.md roadmap.
export const handler: ScheduledHandler = async () => {
  console.log("[capacity-worker] tick — pipeline scheduled for Hour 9-13");
};
