// Mobile-number login shared by the traveller and partner apps: number -> 6-digit code -> signed in.
import { useEffect, useState } from 'react';
import { ApiError, auth, type CodeSent } from './api';
import { saveSession } from './auth';

export const validPhone = (p: string) => /^[6-9]\d{9}$/.test(p);

export function useOtpLogin(role: 'RIDER' | 'DRIVER') {
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [resendIn, setResendIn] = useState(0);
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((n) => n - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const run = async (f: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return {
    /** Set once a code has been sent: show the code field. */
    sent,
    busy,
    error,
    setError,
    sendCode: (phone: string) => run(async () => {
      if (!validPhone(phone)) throw new Error('Enter a valid 10-digit Indian mobile number.');
      setSent(await auth.sendCode(phone, role));
      setResendIn(30);
    }),
    /** Seconds until another code may be asked for (0: now). */
    resendIn,
    resend: (phone: string) => run(async () => {
      setSent(await auth.sendCode(phone, role));
      setResendIn(30);
    }),
    verify: (phone: string, code: string, name: string | undefined, acceptTerms: boolean) => run(async () => {
      if (!/^\d{6}$/.test(code)) throw new Error('Enter the 6-digit code.');
      if (!acceptTerms) throw new Error('Please accept the Terms of Service and Privacy Policy to continue.');
      const issued = await auth.verify(phone, role, code, name, acceptTerms);
      saveSession({ ...issued, name, phone });
    }),
    changeNumber: () => { setSent(null); setError(undefined); },
  };
}
