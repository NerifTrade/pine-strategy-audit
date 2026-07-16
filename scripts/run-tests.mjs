import { runAuditTests } from "../packages/audit-core/test/audit.test.mjs";
import { runMarketDataTests } from "../packages/market-data/test/sync.test.mjs";
import { runPerformanceTests } from "../packages/performance/test/performance.test.mjs";
import { runPineRunnerTests } from "../packages/pine-runner/test/runner.test.mjs";

await runAuditTests();
await runMarketDataTests();
await runPerformanceTests();
await runPineRunnerTests();

console.log("All tests passed.");
