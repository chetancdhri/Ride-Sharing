// Login sessions. Each app (traveller, partner, admin) keeps its own token in this browser, so one person can try
// all three side by side. Tokens are signed by trip-service; every service checks them on every request.
import { useEffect, useState } from 'react';
import { appPath } from './demoMode';

export type AppRole = 'rider' | 'driver' | 'admin';

export interface Session {
  token: string;
  /** rider-<phone>, partner-<phone> or admin: the id the services know this person by. */
  subject: string;
  roles: string[];
  expiresAt: string;
  name?: string;
  phone?: string;
}

export const appRole = (): AppRole =>
  appPath().startsWith('/driver') ? 'driver' : appPath().startsWith('/admin') ? 'admin' : 'rider';

const KEY = () => `safar.session.${appRole()}`;
const EVENT = 'safar:session';

export function getSession(): Session | null {
  try {
    const s = JSON.parse(localStorage.getItem(KEY()) ?? 'null') as Session | null;
    if (!s?.token || Date.parse(s.expiresAt) <= Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export function saveSession(s: Session) {
  localStorage.setItem(KEY(), JSON.stringify(s));
  window.dispatchEvent(new Event(EVENT));
}

export function signOut() {
  localStorage.removeItem(KEY());
  window.dispatchEvent(new Event(EVENT));
}

/** The current session; re-renders on sign-in, sign-out and when a service rejects the token. */
export function useSession(): Session | null {
  const [s, set] = useState(getSession);
  useEffect(() => {
    const update = () => set(getSession());
    window.addEventListener(EVENT, update);
    window.addEventListener('storage', update);
    const timer = window.setInterval(update, 60_000); // expiry
    return () => {
      window.removeEventListener(EVENT, update);
      window.removeEventListener('storage', update);
      window.clearInterval(timer);
    };
  }, []);
  return s;
}
