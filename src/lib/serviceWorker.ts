import { flushProfile, getActiveStorageProfile, profileGeneration } from './safeStorage';

const available = 'studydesk:update-available';
const failed = 'studydesk:offline-unavailable';
let offlineUnavailable = false;

export async function registerShell(base: string) {
  const workers = navigator.serviceWorker;
  if (!workers) return;
  try {
    const registration = await workers.register(base + 'sw.js', {
      scope: base,
      updateViaCache: 'none',
    });
    const announce = () => {
      if (registration.waiting && workers.controller) window.dispatchEvent(new Event(available));
    };
    const observe = () => {
      const installing = registration.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'redundant' && !registration.active) {
          offlineUnavailable = true;
          window.dispatchEvent(new Event(failed));
        }
        announce();
      });
      announce();
    };
    observe();
    registration.addEventListener('updatefound', observe);
    if (registration.active && !registration.installing)
      await registration
        .update()
        .catch(() => console.warn('[studydesk] Update check unavailable.'));
  } catch {
    offlineUnavailable = true;
    window.dispatchEvent(new Event(failed));
  }
}

export function watchShell(onUpdate: () => void, onFailure: () => void) {
  let active = true;
  const workers = navigator.serviceWorker;
  if (!workers || import.meta.env.BASE_URL === './') return;
  window.addEventListener(available, onUpdate);
  window.addEventListener(failed, onFailure);
  if (offlineUnavailable) onFailure();
  void workers
    .getRegistration()
    .then((registration) => {
      if (active && registration?.waiting && workers.controller) onUpdate();
    })
    .catch(() => {
      if (active) onFailure();
    });
  return () => {
    active = false;
    window.removeEventListener(available, onUpdate);
    window.removeEventListener(failed, onFailure);
  };
}

let pending: Promise<void> | undefined;
export function applyShellUpdate(reload = () => window.location.reload()) {
  if (!pending)
    pending = activate(reload).finally(() => {
      pending = undefined;
    });
  return pending;
}

async function activate(reload: () => void) {
  const workers = navigator.serviceWorker;
  const profile = getActiveStorageProfile(),
    generation = profileGeneration();
  const flush = () => {
    if (profileGeneration() !== generation || profile !== getActiveStorageProfile())
      throw new Error('Profile changed');
    flushProfile(profile);
  };
  const waiting = (await workers.getRegistration())?.waiting;
  if (!waiting) return;
  flush();
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timeout);
      workers.removeEventListener('controllerchange', changed);
    };
    const changed = () => {
      if (workers.controller !== waiting) return;
      cleanup();
      resolve();
    };
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Activation timed out'));
    }, 15000);
    workers.addEventListener('controllerchange', changed);
    try {
      waiting.postMessage({ type: 'SKIP_WAITING' });
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
  // Catch edits or a restore begun while the new worker activated.
  flush();
  reload();
}
