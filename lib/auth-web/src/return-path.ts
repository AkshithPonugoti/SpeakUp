export const AUTH_RETURN_PATH_KEY = 'speakup_auth_return_to';
export const DEFAULT_AUTH_RETURN_PATH = '/dashboard';

type SessionStorage = Pick<Storage, 'getItem' | 'removeItem' | 'setItem'>;

function sessionStorage(storage?: SessionStorage): SessionStorage | null {
  if (storage) return storage;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function validateReturnPath(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !value.startsWith('/') ||
    value.startsWith('//') ||
    value.includes('\\') ||
    value.includes('#') ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return null;
  }

  try {
    const base = 'https://speakup.invalid';
    const url = new URL(value, base);
    if (url.origin !== base) return null;

    const decodedPath = decodeURIComponent(url.pathname);
    if (/(?:^|\/)login(?:\/|$)/i.test(decodedPath)) return null;

    return `${url.pathname}${url.search}`;
  } catch {
    return null;
  }
}

export function storeReturnPath(
  value: unknown,
  storage?: SessionStorage,
): boolean {
  const path = validateReturnPath(value);
  const target = sessionStorage(storage);
  if (!path || !target) return false;
  try {
    target.setItem(AUTH_RETURN_PATH_KEY, path);
    return true;
  } catch {
    return false;
  }
}

export function readReturnPath(storage?: SessionStorage): string {
  const target = sessionStorage(storage);
  if (!target) return DEFAULT_AUTH_RETURN_PATH;
  try {
    return (
      validateReturnPath(target.getItem(AUTH_RETURN_PATH_KEY)) ??
      DEFAULT_AUTH_RETURN_PATH
    );
  } catch {
    return DEFAULT_AUTH_RETURN_PATH;
  }
}

export function clearReturnPath(storage?: SessionStorage): boolean {
  const target = sessionStorage(storage);
  if (!target) return false;
  try {
    target.removeItem(AUTH_RETURN_PATH_KEY);
    return true;
  } catch {
    return false;
  }
}

export function consumeReturnPath(storage?: SessionStorage): string {
  const path = readReturnPath(storage);
  clearReturnPath(storage);
  return path;
}
