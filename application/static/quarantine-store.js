import { createQuarantine } from './quarantine.js';
import { createWriter } from './protected-storage.js';

const FILE = 'quarantine';

const openQuarantine = async (state, options = {}) => {
  const stored = await state.read(FILE);
  const snapshot = stored?.quarantine;
  const quarantine = createQuarantine({ ...options, snapshot });
  const save = createWriter(() =>
    state.write(FILE, { quarantine: quarantine.export() }),
  );
  return { quarantine, save };
};

export { FILE, openQuarantine };
