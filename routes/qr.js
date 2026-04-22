const express = require('express');
const QRCode = require('qrcode');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// GET /qr/:campaignId — generate QR PNG for a campaign (owner only)
router.get('/:campaignId', authenticate, async (req, res) => {
  try {
    const result = await query(
      'SELECT id FROM campaigns WHERE id = $1 AND user_id = $2',
      [req.params.campaignId, req.user.id]
    );

    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Campaign not found' });
    }

    const url = `${process.env.BASE_URL}/r/${req.params.campaignId}`;

    const qrBuffer = await QRCode.toBuffer(url, {
      type: 'png',
      width: 400,
      margin: 2,
      color: {
        dark: '#0f0f0f',
        light: '#faf9f6',
      },
      errorCorrectionLevel: 'H',
    });

    res.set('Content-Type', 'image/png');
    res.set('Cache-Control', 'public, max-age=86400');
    return res.send(qrBuffer);
  } catch (err) {
    console.error('QR error:', err);
    return res.status(500).json({ error: 'Failed to generate QR code' });
  }
});

module.exports = router;
