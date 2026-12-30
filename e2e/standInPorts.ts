// Task U34a (M49-D3 (a)): the ports of the e2e stand-ins (local servers
// that answer in place of Anthropic and OpenAI).
//
// Every port is below 32768, outside the ranges the operating system hands
// out for outgoing connections (Linux 32768 to 60999, macOS 49152 to
// 65535). Before, the stand-ins used 54390 to 55101, inside both ranges,
// and once an outgoing socket already held a stand-in's port (EADDRINUSE,
// main after #25). 21000 to 21269 is also clear of the app (3000),
// local Supabase (54320 to 54329) and its inspector (8083).
//
// Each stand-in has its own block of ten ports, and the worker's
// parallelIndex (0 to workers - 1, kept when a worker is replaced) picks
// the port in the block. workerIndex is not used: it grows with every new
// worker, so it could run into the next block.

const BASE = 21000;
const BLOCK = 10;

const STAND_INS = [
  "history-cap-note",
  "llm-label anthropic",
  "llm-label openai",
  "chatgpt-provider",
  "compare-meaning",
  "ipad-compare-meaning",
  "refine-settings anthropic",
  "refine-settings openai",
  "ipad-refine-settings",
  "refine-reopen",
  "refine-markers anthropic",
  "refine-markers openai",
  "key-recovery anthropic",
  "key-recovery openai",
  "ipad-key-recovery anthropic",
  "ipad-key-recovery openai",
  "run-key-recovery anthropic",
  "run-key-recovery openai",
  "ipad-run-key-recovery anthropic",
  "ipad-run-key-recovery openai",
  "account-api-keys",
  "context-view",
  "quick-questions",
  "p11-quick-threads",
  "p12-name-line",
  "p13-run-dot",
  "p14-proper-name",
  "p16-one-run",
] as const;

export type StandInName = (typeof STAND_INS)[number];

export function standInPort(
  name: StandInName,
  workerInfo: { parallelIndex: number },
): number {
  if (workerInfo.parallelIndex >= BLOCK) {
    throw new Error(
      `standInPort: at most ${BLOCK} workers (parallelIndex ${workerInfo.parallelIndex})`,
    );
  }
  return BASE + STAND_INS.indexOf(name) * BLOCK + workerInfo.parallelIndex;
}
