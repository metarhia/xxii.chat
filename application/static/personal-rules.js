import { checkRetire, isRetireOp } from './device-gc.js';
import { validateDelta } from './personal-registry.js';

const valuesOf = (data) => {
  const fields = {};
  for (const [name, register] of Object.entries(data)) {
    fields[name] = register?.$lww?.value;
  }
  return fields;
};

const validateRules = (input) => {
  const { delta, header, sender } = input;
  const fields = valuesOf(delta.data);
  if (!isRetireOp(fields)) return validateDelta(input);
  if (!delta.target.startsWith(`${delta.entity}:`)) return 'target';
  if (sender === undefined) return true;
  const state = sender.state;
  const isValid = checkRetire({
    entity: delta.entity,
    fields,
    state,
    sender: header.deviceId,
  });
  return isValid ? true : 'retire';
};

export { validateRules };
