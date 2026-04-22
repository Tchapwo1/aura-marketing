const express = require('express');
const crypto = require('crypto');
const { z } = require('zod');
const { query } = require('../db');

const scanRouter = express.Router();
const redeemRouter = express.Router();

// ── Helpers ──────────────────────────────────────────────────────────────────

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I, O, 0, 1

function generateCode() {
  const bytes = crypto.randomBytes(8);
  let code = '';
  for (let i = 0; i < 8; i++) {
    code += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return code;
}

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function discountText(type, value) {
  if (type === 'percent') return `${value}% off`;
  return `£${value.toFixed(2)} off`;
}

// ── Scan Route: GET /r/:campaignId ───────────────────────────────────────────
// Public. Generates a redemption code and serves the guest page.

scanRouter.get('/:campaignId', async (req, res) => {
  const { campaignId } = req.params;

  try {
    const campResult = await query(
      'SELECT id, discount_type, discount_value, active FROM campaigns WHERE id = $1',
      [campaignId]
    );

    if (campResult.rowCount === 0) {
      return res.status(404).send(errorPage('Campaign not found', 'This QR code is no longer valid.'));
    }

    const campaign = campResult.rows[0];
    if (!campaign.active) {
      return res.status(410).send(errorPage('Campaign ended', 'This promotion has ended.'));
    }

    // Generate collision-resistant code with retry
    let code;
    let attempts = 0;
    while (attempts < 5) {
      code = generateCode();
      const existing = await query('SELECT id FROM redemptions WHERE redemption_code = $1', [code]);
      if (existing.rowCount === 0) break;
      attempts++;
    }
    if (!code) return res.status(500).send(errorPage('Error', 'Please try scanning again.'));

    const now = Math.floor(Date.now() / 1000);
    const expiresAt = now + 900; // 15 minutes

    await query(
      'INSERT INTO redemptions (campaign_id, redemption_code, scanned_at, expires_at) VALUES ($1, $2, $3, $4)',
      [campaign.id, code, now, expiresAt]
    );

    const safeName = escapeHtml(discountText(campaign.discount_type, campaign.discount_value));
    const safeCode = escapeHtml(code);

    return res.send(guestPage(safeName, safeCode, expiresAt));
  } catch (err) {
    console.error('Scan error:', err);
    return res.status(500).send(errorPage('Error', 'Something went wrong. Please try again.'));
  }
});

// ── Redeem Route: POST /redeem ────────────────────────────────────────────────
// Public but CSRF-protected + rate-limited.

const redeemSchema = z.object({
  code: z.string().length(8).regex(/^[A-Z2-9]+$/, 'Invalid code format'),
  bill_amount: z.number().positive().max(100000).optional(),
});

redeemRouter.post('/', async (req, res) => {
  const parsed = redeemSchema.safeParse({
    ...req.body,
    code: typeof req.body.code === 'string' ? req.body.code.trim().toUpperCase() : req.body.code,
  });

  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid code format' });
  }

  const { code, bill_amount } = parsed.data;
  const now = Math.floor(Date.now() / 1000);

  try {
    // Fetch redemption with campaign info in one query
    const result = await query(
      `SELECT r.id, r.expires_at, r.redeemed_at, r.campaign_id,
              c.discount_type, c.discount_value, c.active
       FROM redemptions r
       JOIN campaigns c ON c.id = r.campaign_id
       WHERE r.redemption_code = $1`,
      [code]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Code not found' });
    }

    const r = result.rows[0];

    if (!r.active) {
      return res.status(410).json({ error: 'This campaign has ended' });
    }
    if (r.redeemed_at) {
      return res.status(409).json({ error: 'This code has already been used' });
    }
    if (now > r.expires_at) {
      return res.status(410).json({ error: 'This code has expired' });
    }

    // Mark as redeemed
    await query(
      'UPDATE redemptions SET redeemed_at = $1, bill_amount = $2 WHERE id = $3',
      [now, bill_amount ?? null, r.id]
    );

    // Calculate discount
    let discount_applied = null;
    if (bill_amount != null) {
      discount_applied = r.discount_type === 'percent'
        ? parseFloat((bill_amount * r.discount_value / 100).toFixed(2))
        : Math.min(r.discount_value, bill_amount);
    }

    return res.json({
      success: true,
      discount_type: r.discount_type,
      discount_value: r.discount_value,
      discount_applied,
    });
  } catch (err) {
    console.error('Redeem error:', err);
    return res.status(500).json({ error: 'Redemption failed. Please try again.' });
  }
});

// ── HTML Templates ────────────────────────────────────────────────────────────

function guestPage(discountTxt, code, expiresAt) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Aura · Your Reward</title>
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@300;400;500;600&family=Outfit:wght@400;700&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    :root {
      --aura-black: oklch(15% 0 0);
      --aura-dark: oklch(20% 0.01 260);
      --aura-surface: oklch(25% 0.01 260);
      --aura-muted: oklch(45% 0.01 260);
      --aura-accent: oklch(70% 0.18 45);
      --aura-white: oklch(98% 0 0);
      --aura-border: oklch(35% 0.01 260 / 0.5);
    }
    body {
      font-family: 'Inter', sans-serif;
      background: var(--aura-black);
      color: var(--aura-white);
      display: flex;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      padding: 1.5rem;
      background: radial-gradient(circle at center, oklch(25% 0.05 260 / 0.5) 0%, var(--aura-black) 100%);
    }
    .card {
      background: var(--aura-surface);
      border: 1px solid var(--aura-border);
      border-radius: 12px;
      padding: 3rem 2rem;
      max-width: 400px;
      width: 100%;
      text-align: center;
      box-shadow: 0 0 40px rgba(0,0,0,0.5);
      backdrop-filter: blur(20px);
      position: relative;
      overflow: hidden;
    }
    .card::before {
      content: '';
      position: absolute;
      top: 0; left: 0; right: 0;
      height: 4px;
      background: var(--aura-accent);
    }
    .eyebrow {
      font-size: 0.7rem;
      font-weight: 600;
      letter-spacing: 0.15em;
      text-transform: uppercase;
      color: var(--aura-accent);
      margin-bottom: 1rem;
    }
    h1 {
      font-family: 'Outfit', sans-serif;
      font-size: 2.5rem;
      line-height: 1.1;
      margin-bottom: 0.5rem;
    }
    .sub {
      font-size: 0.9rem;
      color: var(--aura-muted);
      margin-bottom: 2.5rem;
    }
    .code-box {
      background: var(--aura-dark);
      border: 1px dashed var(--aura-border);
      padding: 2rem 1rem;
      border-radius: 8px;
      margin-bottom: 1.5rem;
    }
    .code-label {
      font-size: 0.7rem;
      text-transform: uppercase;
      letter-spacing: 0.1em;
      color: var(--aura-muted);
      margin-bottom: 0.75rem;
    }
    .code {
      font-family: 'Outfit', sans-serif;
      font-size: 2.8rem;
      letter-spacing: 0.15em;
      font-weight: 700;
      color: var(--aura-white);
      line-height: 1;
    }
    .timer-wrap {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 0.5rem;
      font-size: 0.875rem;
      color: var(--aura-muted);
      margin-bottom: 2rem;
    }
    .timer {
      font-weight: 600;
      color: var(--aura-white);
    }
    .timer.urgent { color: oklch(70% 0.18 20); }
    .instruction {
      font-size: 0.85rem;
      color: var(--aura-muted);
      line-height: 1.6;
      border-top: 1px solid var(--aura-border);
      padding-top: 1.5rem;
    }
    .instruction strong { color: var(--aura-white); }
  </style>
</head>
<body>
  <div class="card">
    <p class="eyebrow">Aura Reward</p>
    <h1>${discountTxt}</h1>
    <p class="sub">Valid for one use today</p>
    
    <div class="code-box">
      <p class="code-label">Redemption Code</p>
      <p class="code" id="code-val">${code}</p>
    </div>

    <div class="timer-wrap">
      <span>Expires in</span>
      <span class="timer" id="timer-val">15:00</span>
    </div>

    <div class="instruction">
      Show this screen to your server.<br>
      <strong>Valid for 15 minutes.</strong>
    </div>
  </div>

  <script>
    const expiresAt = ${expiresAt} * 1000;
    const timerEl = document.getElementById('timer-val');
    const codeEl = document.getElementById('code-val');

    function tick() {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) {
        timerEl.textContent = 'EXPIRED';
        codeEl.style.opacity = '0.3';
        codeEl.style.textDecoration = 'line-through';
        return;
      }
      const m = Math.floor(remaining / 60000);
      const s = Math.floor((remaining % 60000) / 1000);
      timerEl.textContent = m + ':' + String(s).padStart(2, '0');
      if (remaining < 120000) timerEl.classList.add('urgent');
      requestAnimationFrame(() => setTimeout(tick, 1000));
    }
    tick();
  </script>
</body>
</html>`;
}

function errorPage(title, message) {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Aura · ${escapeHtml(title)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Outfit:wght@400;600&display=swap" rel="stylesheet">
  <style>
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Outfit', sans-serif; background: oklch(15% 0 0); display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 1.5rem; text-align: center; color: oklch(98% 0 0); }
    h1 { font-size: 2rem; margin-bottom: 0.75rem; color: oklch(70% 0.18 45); }
    p { color: oklch(45% 0.01 260); font-size: 1rem; }
  </style>
</head>
<body>
  <div>
    <h1>${escapeHtml(title)}</h1>
    <p>${escapeHtml(message)}</p>
  </div>
</body>
</html>`;
}

module.exports = { scanRouter, redeemRouter };
