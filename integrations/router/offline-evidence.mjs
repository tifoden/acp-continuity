// Run locally against a single trial. The host supplies observations, never credentials.
export function assessTrial({
  sentMs,
  samples,
  reopenedMs,
  jobs,
  message,
  thread,
}) {
  const require = (v) => {
    if (!v) throw Error("Insufficient offline evidence");
  };
  const time = (n) => Number.isSafeInteger(n) && n > 0;
  require(
    time(sentMs) &&
      time(reopenedMs) &&
      Array.isArray(samples) &&
      samples.length >= 2,
  );
  const start = samples[0].ms;
  require(start >= sentMs && start - sentMs <= 5000);
  let end = start;
  for (const { ms, offline } of samples) {
    require(
      time(ms) &&
        offline === true &&
        ms >= end &&
        ms - end <= 3000 &&
        ms < reopenedMs,
    );
    end = ms;
  }
  require(
    typeof thread === "string" &&
      thread &&
      thread === message.thread &&
      time(message.ms) &&
      message.ms <= end,
  );
  require(
    Array.isArray(jobs) &&
      jobs.length >= 2 &&
      Array.isArray(message.receipts) &&
      message.receipts.length === jobs.length,
  );
  const ids = new Set();
  for (const j of jobs) {
    const times = [j.queuedMs, j.claimedMs, j.completedMs, j.firstVerifiedMs];
    require(
      times.every(
        (n, i) => time(n) && n >= (i ? times[i - 1] : start) && n <= message.ms,
      ),
    );
    require(
      j.status === "completed" &&
        typeof j.receipt === "string" &&
        j.receipt &&
        !ids.has(j.receipt),
    );
    require(message.receipts.includes(j.receipt));
    ids.add(j.receipt);
  }
  const overlapMs =
    Math.min(...jobs.map((j) => j.completedMs)) -
    Math.max(...jobs.map((j) => j.claimedMs));
  require(overlapMs > 0);
  return {
    branches: jobs.length,
    overlapMs,
    beforeReopenMs: reopenedMs - message.ms,
  };
}
