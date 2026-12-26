import { codeOf } from './canonical.js';
import { t } from './locale.js';

const REFUSAL = /^[a-z][a-z0-9-]*[/.]/;

const codedError = (code, message, params) => {
  const error = new Error(message);
  error.code = code;
  if (params) error.params = params;
  return error;
};

const textError = (key, params) => codedError(key, t(key, params), params);

const shownError = (error) => {
  const code = error?.code;
  if (typeof code === 'string' && code.includes('.')) {
    const text = t(code, error.params);
    if (text !== code) return text;
  }
  return error?.message ?? '';
};

const workerError = ({ code, error }, key) =>
  typeof code === 'string' ? codedError(code, error) : textError(key);

const answered = (methods) => {
  const served = {};
  for (const [name, method] of Object.entries(methods)) {
    served[name] = async (args, context) => {
      try {
        return await method(args, context);
      } catch (error) {
        if (REFUSAL.test(codeOf(error))) return error;
        throw error;
      }
    };
  }
  return served;
};

export { codedError, textError, shownError, workerError, answered };
