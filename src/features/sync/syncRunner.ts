import { retrySchedule } from './syncJournal';
import { retryReason, type RpcCaller } from './protocolTransport';
import type { createSyncReconciler } from './syncReconciler';

export async function runSync(
  engine: ReturnType<typeof createSyncReconciler>,
  rpc: RpcCaller,
  signal: AbortSignal,
  report: (message: string) => void,
  subscribe: (refresh: () => void) => void,
) {
  let timer: number | undefined;
  let running = false,
    refresh = true,
    failures = 0;
  const cancel = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };
  signal.addEventListener('abort', cancel, { once: true });
  function schedule(at: number | null) {
    cancel();
    if (at === null || signal.aborted) return;
    const delay = at - Date.now();
    timer = window.setTimeout(
      () => {
        if (Date.now() < at) schedule(at);
        else void run();
      },
      Math.max(0, Math.min(delay, 2147483647)),
    );
  }
  async function run() {
    if (running || signal.aborted) return;
    cancel();
    if (!navigator.onLine) {
      report('Offline. Waiting for a connection.');
      return;
    }
    running = true;
    try {
      if (refresh) {
        refresh = false;
        await engine.journal.sessionRefreshed();
      }
      report('Checking staging records...');
      await engine.pullAll(rpc);
      let changed = false;
      while (!signal.aborted && navigator.onLine) {
        const op = await engine.journal.claim(Date.now(), true);
        if (!op || signal.aborted) break;
        try {
          await engine.reconcileClaim(rpc, op.request.op_id, op.attempt_count);
          changed = true;
        } catch (error) {
          if (signal.aborted) return;
          const reason = retryReason(error);
          await engine.journal.fail(op.request.op_id, op.attempt_count, reason, Date.now());
          const state = await engine.journal.inspect();
          const failed = state.operations.find((x) => x.request.op_id === op.request.op_id);
          if (failed?.status === 'blocked') continue;
          schedule(failed?.next_retry_at ?? null);
          report(
            failed?.last_error === 'expired_auth'
              ? 'Waiting for session refresh.'
              : 'Staging check interrupted. Waiting to retry.',
          );
          return;
        }
      }
      if (changed && !signal.aborted) await engine.pullAll(rpc);
      const { operations } = await engine.journal.inspect();
      const due = operations
        .map((op) => op.next_retry_at ?? op.lease_until)
        .filter((v): v is number => v !== null);
      if (due.length) schedule(Math.min(...due));
      failures = 0;
      report(
        operations.some((op) => op.status === 'blocked')
          ? 'Some staging edits need attention.'
          : 'Staging check complete.',
      );
    } catch (error) {
      if (signal.aborted) return;
      const next = retrySchedule(retryReason(error), ++failures, Date.now());
      schedule(next.next_retry_at);
      report(
        next.last_error === 'expired_auth'
          ? 'Waiting for session refresh.'
          : 'Staging check failed. Local records are unchanged.',
      );
    } finally {
      running = false;
      if (refresh && !signal.aborted) void run();
    }
  }
  subscribe(() => {
    refresh = true;
    void run();
  });
  window.addEventListener('online', run, { signal });
  await run();
}
