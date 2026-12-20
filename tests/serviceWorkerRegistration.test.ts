import { afterEach, it, expect, vi } from 'vitest';
import { applyShellUpdate, registerShell, watchShell } from '../src/lib/serviceWorker';
import { flushProfile } from '../src/lib/safeStorage';

vi.mock('../src/lib/safeStorage', () => ({
  getActiveStorageProfile: () => 'test',
  profileGeneration: () => 1,
  flushProfile: vi.fn(),
}));

function setup() {
  const worker = { postMessage: vi.fn() };
  const registration = Object.assign(new EventTarget(), {
    installing: new EventTarget(),
    active: worker,
    waiting: worker as typeof worker | null,
    update: vi.fn(async () => {}),
  });
  const workers = Object.assign(new EventTarget(), {
    register: vi.fn(async () => registration),
    getRegistration: vi.fn(async () => registration),
    controller: {} as object | null,
  });
  vi.stubGlobal('navigator', { serviceWorker: workers });
  return {
    workers,
    registration,
    worker,
    activate: () => {
      workers.controller = worker;
      workers.dispatchEvent(new Event('controllerchange'));
    },
  };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});
it('T36 skips unsupported environments and reports registration errors', async () => {
  vi.stubGlobal('navigator', {});
  await registerShell('/');
  const { workers } = setup();
  const failure = vi.fn();
  const stop = watchShell(vi.fn(), failure);
  workers.register.mockRejectedValueOnce(new Error('blocked'));
  await registerShell('/');
  expect(failure).toHaveBeenCalled();
  stop?.();
});
it('T37 T38 announces a waiting update after first control and observes installation', async () => {
  const { workers, registration, worker } = setup();
  workers.controller = null;
  registration.waiting = null;
  const alert = vi.fn();
  const stop = watchShell(alert, vi.fn());
  await registerShell('/StudyDesk/');
  expect(workers.register).toHaveBeenCalledWith('/StudyDesk/sw.js', {
    scope: '/StudyDesk/',
    updateViaCache: 'none',
  });
  expect(alert).not.toHaveBeenCalled();
  workers.controller = {};
  registration.dispatchEvent(new Event('updatefound'));
  registration.waiting = worker;
  registration.installing.dispatchEvent(new Event('statechange'));
  expect(alert).toHaveBeenCalled();
  stop?.();
  const late = vi.fn();
  const close = watchShell(late, vi.fn());
  await Promise.resolve();
  expect(late).toHaveBeenCalledOnce();
  close?.();
});
it('T39 defers activation while an update is waiting', async () => {
  const { worker } = setup();
  await registerShell('/');
  expect(worker.postMessage).not.toHaveBeenCalled();
});
it('T40 T42 flushes before activation and reloads only once after control changes', async () => {
  const { worker, activate } = setup();
  const reload = vi.fn();
  const result = applyShellUpdate(reload);
  expect(applyShellUpdate(reload)).toBe(result);
  await Promise.resolve();
  expect(flushProfile).toHaveBeenCalledWith('test');
  expect(worker.postMessage).toHaveBeenCalledExactlyOnceWith({ type: 'SKIP_WAITING' });
  expect(reload).not.toHaveBeenCalled();
  activate();
  await result;
  activate();
  expect(reload).toHaveBeenCalledOnce();
  expect(flushProfile).toHaveBeenCalledTimes(2);
});
it('T41 cleans up on post failure and timeout and permits retry', async () => {
  vi.useFakeTimers();
  const { worker, activate } = setup();
  const reload = vi.fn();
  worker.postMessage.mockImplementationOnce(() => {
    throw new Error('post');
  });
  await expect(applyShellUpdate(reload)).rejects.toThrow('post');
  const result = expect(applyShellUpdate(reload)).rejects.toThrow('timed out');
  await vi.advanceTimersByTimeAsync(16000);
  await result;
  activate();
  expect(reload).not.toHaveBeenCalled();
  const retry = applyShellUpdate(reload);
  await Promise.resolve();
  activate();
  await retry;
  expect(reload).toHaveBeenCalledOnce();
});
it('T42 cancels when a restore or failed save blocks the flush', async () => {
  const { worker, activate } = setup();
  const reload = vi.fn();
  const fail = () => {
    throw new Error('restore');
  };
  vi.mocked(flushProfile).mockImplementationOnce(fail);
  await expect(applyShellUpdate(reload)).rejects.toThrow('restore');
  expect(worker.postMessage).not.toHaveBeenCalled();
  const next = applyShellUpdate(reload);
  await Promise.resolve();
  vi.mocked(flushProfile).mockImplementationOnce(fail);
  activate();
  await expect(next).rejects.toThrow('restore');
  expect(reload).not.toHaveBeenCalled();
});
