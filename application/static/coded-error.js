import { t } from './locale.js';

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

export { codedError, textError, shownError };
