import { objectKey } from './storage.mjs';
import { requireThat } from './config.mjs';

// Internal caller only. Freeze commits before network I/O. Retrying purging is safe.
export async function cleanup({ owner, db, storage }, file, generation) {
  const key = objectKey(owner, file, generation);
  requireThat((await db.freeze(file, generation)) === key, 409, 'GENERATION_CONFLICT');
  const present = async () => {
    const stream = await storage.read(key);
    if (stream === null) return false;
    await stream.cancel();
    return true;
  };
  if (await present()) await storage.remove(key);
  requireThat(!(await present()), 503, 'REMOVAL_UNCONFIRMED');
  await db.removed(generation);
}
