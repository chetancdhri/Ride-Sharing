// Fills in who runs this Safar service (operator, address, grievance officer) from the server's settings.
(async () => {
  let d = {};
  // The GitHub Pages demo has no server: keep the placeholders.
  if (location.hostname.endsWith('github.io')) return;
  try {
    const r = await fetch('../api/v1/legal');
    if (r.ok) d = await r.json();
  } catch { /* offline: the placeholders stay */ }
  const text = {
    operator: d.operator, address: d.address, supportEmail: d.supportEmail, grievanceName: d.grievanceName,
    grievanceEmail: d.grievanceEmail, grievancePhone: d.grievancePhone, jurisdiction: d.jurisdiction,
    retentionDays: d.retentionDays, policyVersion: d.policyVersion,
  };
  for (const el of document.querySelectorAll('[data-legal]')) {
    const v = text[el.dataset.legal];
    if (v === undefined || v === null || v === '') continue;
    if (el.tagName === 'A' && /email/i.test(el.dataset.legal)) el.href = `mailto:${v}`;
    el.textContent = String(v);
  }
  for (const el of document.querySelectorAll('[data-if]')) {
    if (!text[el.dataset.if]) el.hidden = true;
  }
})();
