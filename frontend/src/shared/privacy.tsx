// Consent at sign-up, links to the legal pages, and the "Your data and privacy" panel (download, delete account)
// shared by the traveller and partner apps.
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ApiError, api, logOut, type Legal } from './api';
import { Icon } from './Icon';
import { appUrl } from './demoMode';

export const TERMS_URL = appUrl('legal/terms.html');
export const PRIVACY_URL = appUrl('legal/privacy.html');

export function TermsCheck({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label className="terms-check">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        I am 18 or older and agree to the <a href={TERMS_URL} target="_blank" rel="noopener">Terms of Service</a> and
        the <a href={PRIVACY_URL} target="_blank" rel="noopener">Privacy Policy</a>, including the use of my mobile number
        and location to arrange rides.
      </span>
    </label>
  );
}

export function LegalLinks({ className = '' }: { className?: string }) {
  return (
    <nav className={`legal-links ${className}`} aria-label="Legal">
      <a href={TERMS_URL} target="_blank" rel="noopener">Terms</a>
      <a href={PRIVACY_URL} target="_blank" rel="noopener">Privacy</a>
      <a href={`${PRIVACY_URL}#grievance`} target="_blank" rel="noopener">Grievances</a>
    </nav>
  );
}

function download(name: string, data: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * @param extra      more data this browser holds about the person (e.g. saved places), added to the download
 * @param beforeDelete partner app: delete the partner profile first (it refuses during a ride)
 * @param forgetLocal  remove what this browser stores about the person once the account is gone
 */
export function AccountPanel({ who, onClose, extra, beforeDelete, forgetLocal }: {
  who: 'Traveller' | 'Partner';
  onClose: () => void;
  extra?: () => Promise<Record<string, unknown>> | Record<string, unknown>;
  beforeDelete?: () => Promise<void>;
  forgetLocal?: () => void;
}) {
  const [legal, setLegal] = useState<Legal | null>(null);
  const [busy, setBusy] = useState<'download' | 'delete' | null>(null);
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState('');
  const [deleting, setDeleting] = useState(false);
  useEffect(() => { api.legal().then(setLegal).catch(() => {}); }, []);
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onClose]);

  const run = async (kind: 'download' | 'delete', f: () => Promise<void>) => {
    setBusy(kind);
    setError(undefined);
    try {
      await f();
    } catch (e) {
      setError(e instanceof ApiError || e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const downloadData = () => run('download', async () => {
    const data = await api.myData();
    download('safar-my-data.json', { ...data, ...(extra ? { thisDevice: await extra() } : {}) });
  });

  const deleteAccount = () => run('delete', async () => {
    if (beforeDelete) await beforeDelete();
    await api.deleteAccount();
    forgetLocal?.();
    await logOut();
  });

  return createPortal(
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Your data and privacy" onClick={onClose}>
      <div className="modal privacy-panel" onClick={(e) => e.stopPropagation()}>
        <header className="modal-head">
          <h2><Icon name="shield" size={18} />Your data and privacy</h2>
          <button className="btn btn-ghost" onClick={onClose} aria-label="Close"><Icon name="x" size={18} /></button>
        </header>
        <section>
          <h3>What we keep</h3>
          <p className="muted small">
            Your mobile number and name, your rides (pickup, drop, fare, payment method){who === 'Partner'
              ? ', your vehicle, rating and your location while you are on duty' : ''}. Rides are deleted
            {' '}{legal?.retentionDays ?? 90} days after they end. Read the <a href={PRIVACY_URL} target="_blank" rel="noopener">Privacy Policy</a>.
          </p>
          <button className="btn btn-secondary" onClick={downloadData} disabled={!!busy}>
            <Icon name="list" size={16} />{busy === 'download' ? 'Preparing…' : 'Download my data'}
          </button>
        </section>
        <section>
          <h3>Delete account</h3>
          {!deleting ? (
            <>
              <p className="muted small">
                Removes your account and signs you out on every device. Past rides stay in the records without your
                name or number{who === 'Traveller' ? ', with pickup and drop reduced to the area' : ''}.
              </p>
              <button className="btn btn-danger" onClick={() => setDeleting(true)} disabled={!!busy}>
                <Icon name="xCircle" size={16} />Delete my account
              </button>
            </>
          ) : (
            <div className="privacy-confirm">
              <label className="field">Type DELETE to confirm
                <input value={confirm} onChange={(e) => setConfirm(e.target.value)} autoFocus placeholder="DELETE" />
              </label>
              <div className="privacy-actions">
                <button className="btn btn-ghost" onClick={() => { setDeleting(false); setConfirm(''); }}>Keep my account</button>
                <button className="btn btn-danger" disabled={confirm.trim().toUpperCase() !== 'DELETE' || !!busy} onClick={deleteAccount}>
                  {busy === 'delete' ? 'Deleting…' : 'Delete permanently'}
                </button>
              </div>
            </div>
          )}
        </section>
        {error && <p className="error"><Icon name="alert" size={16} />{error}</p>}
        <section className="privacy-contact">
          <h3>Questions or complaints</h3>
          {legal?.grievanceEmail ? (
            <p className="muted small">
              Grievance Officer{legal.grievanceName ? `: ${legal.grievanceName}` : ''}, <a href={`mailto:${legal.grievanceEmail}`}>{legal.grievanceEmail}</a>
              {legal.grievancePhone ? `, ${legal.grievancePhone}` : ''}. We acknowledge within 24 hours and resolve within 15 days.
            </p>
          ) : <p className="muted small">See the grievance section of the <a href={`${PRIVACY_URL}#grievance`} target="_blank" rel="noopener">Privacy Policy</a>.</p>}
          <LegalLinks />
        </section>
      </div>
    </div>,
    document.body,
  );
}
