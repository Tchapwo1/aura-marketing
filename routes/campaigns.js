const express = require('express');
const { z } = require('zod');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

// All campaign routes require authentication
router.use(authenticate);

const campaignSchema = z.object({
  name: z.string().min(1).max(100).default('Untitled Campaign'),
  discount_type: z.enum(['percent', 'fixed'], { errorMap: () => ({ message: "discount_type must be 'percent' or 'fixed'" }) }),
  discount_value: z.number().positive('Discount value must be greater than 0').max(100, 'Percent discount cannot exceed 100').refine(
    (val) => Number.isFinite(val),
    'Discount value must be a valid number'
  ),
});

// GET /campaigns — list all campaigns for authenticated user
router.get('/', async (req, res) => {
  try {
    const result = await query(
      `SELECT c.id, c.name, c.discount_type, c.discount_value, c.active, c.created_at,
              COUNT(r.id) AS total_scans,
              COUNT(r.redeemed_at) AS total_redemptions
       FROM campaigns c
       LEFT JOIN redemptions r ON r.campaign_id = c.id
       WHERE c.user_id = $1
       GROUP BY c.id
       ORDER BY c.created_at DESC`,
      [req.user.id]
    );
    return res.json({ campaigns: result.rows });
  } catch (err) {
    console.error('List campaigns error:', err);
    return res.status(500).json({ error: 'Failed to fetch campaigns' });
  }
});

// POST /campaigns — create a new campaign
router.post('/', async (req, res) => {
  const parsed = campaignSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.errors[0].message });
  }

  // Extra validation: percent discount must be <= 100
  if (parsed.data.discount_type === 'percent' && parsed.data.discount_value > 100) {
    return res.status(400).json({ error: 'Percent discount cannot exceed 100' });
  }

  const { name, discount_type, discount_value } = parsed.data;
  const now = Math.floor(Date.now() / 1000);

  try {
    const result = await query(
      'INSERT INTO campaigns (user_id, name, discount_type, discount_value, created_at) VALUES ($1, $2, $3, $4, $5) RETURNING *',
      [req.user.id, name, discount_type, discount_value, now]
    );
    return res.status(201).json({ campaign: result.rows[0] });
  } catch (err) {
    console.error('Create campaign error:', err);
    return res.status(500).json({ error: 'Failed to create campaign' });
  }
});

// GET /campaigns/:id — get single campaign (ownership enforced in query)
router.get('/:id', async (req, res) => {
  try {
    const result = await query(
      `SELECT c.*, 
              COUNT(r.id) AS total_scans,
              COUNT(r.redeemed_at) AS total_redemptions,
              COALESCE(SUM(r.bill_amount) FILTER (WHERE r.redeemed_at IS NOT NULL), 0) AS total_bill_value
       FROM campaigns c
       LEFT JOIN redemptions r ON r.campaign_id = c.id
       WHERE c.id = $1 AND c.user_id = $2
       GROUP BY c.id`,
      [req.params.id, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Campaign not found' });
    return res.json({ campaign: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch campaign' });
  }
});

// PATCH /campaigns/:id — update campaign (ownership enforced in query)
router.patch('/:id', async (req, res) => {
  const parsed = campaignSchema.partial().safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: parsed.error.errors[0].message });
  }

  const fields = parsed.data;
  if (Object.keys(fields).length === 0) {
    return res.status(400).json({ error: 'No fields to update' });
  }

  // Build dynamic SET clause
  const setClauses = [];
  const values = [];
  let idx = 1;
  for (const [key, val] of Object.entries(fields)) {
    setClauses.push(`${key} = $${idx++}`);
    values.push(val);
  }
  values.push(req.params.id, req.user.id);

  try {
    const result = await query(
      `UPDATE campaigns SET ${setClauses.join(', ')} WHERE id = $${idx} AND user_id = $${idx + 1} RETURNING *`,
      values
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Campaign not found' });
    return res.json({ campaign: result.rows[0] });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to update campaign' });
  }
});

// DELETE /campaigns/:id — delete campaign (ownership enforced in query)
router.delete('/:id', async (req, res) => {
  try {
    const result = await query(
      'DELETE FROM campaigns WHERE id = $1 AND user_id = $2 RETURNING id',
      [req.params.id, req.user.id]
    );
    if (result.rowCount === 0) return res.status(404).json({ error: 'Campaign not found' });
    return res.json({ success: true });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to delete campaign' });
  }
});

// GET /campaigns/:id/redemptions — paginated redemption history
router.get('/:id/redemptions', async (req, res) => {
  const limit = Math.min(parseInt(req.query.limit) || 50, 200);
  const offset = parseInt(req.query.offset) || 0;

  try {
    // Verify ownership first
    const own = await query('SELECT id FROM campaigns WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
    if (own.rowCount === 0) return res.status(404).json({ error: 'Campaign not found' });

    const result = await query(
      `SELECT id, redemption_code, scanned_at, expires_at, redeemed_at, bill_amount
       FROM redemptions WHERE campaign_id = $1
       ORDER BY scanned_at DESC LIMIT $2 OFFSET $3`,
      [req.params.id, limit, offset]
    );
    return res.json({ redemptions: result.rows });
  } catch (err) {
    return res.status(500).json({ error: 'Failed to fetch redemptions' });
  }
});

module.exports = router;
