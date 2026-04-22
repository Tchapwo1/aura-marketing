const express = require('express');
const { query } = require('../db');
const { authenticate } = require('../middleware/auth');

const router = express.Router();

router.use(authenticate);

// GET /analytics/summary
router.get('/summary', async (req, res) => {
  try {
    const userId = req.user.id;

    const stats = await query(`
      SELECT 
        (SELECT COUNT(*) FROM campaigns WHERE user_id = $1) as total_campaigns,
        (SELECT COUNT(*) FROM redemptions r JOIN campaigns c ON c.id = r.campaign_id WHERE c.user_id = $1) as total_scans,
        (SELECT COUNT(*) FROM redemptions r JOIN campaigns c ON c.id = r.campaign_id WHERE c.user_id = $1 AND r.redeemed_at IS NOT NULL) as total_redemptions,
        (SELECT COALESCE(SUM(r.bill_amount), 0) FROM redemptions r JOIN campaigns c ON c.id = r.campaign_id WHERE c.user_id = $1 AND r.redeemed_at IS NOT NULL) as total_revenue
    `, [userId]);

    const activeCampaigns = await query(`
      SELECT c.id, c.name, c.discount_type, c.discount_value, c.active,
             (SELECT COUNT(*) FROM redemptions WHERE campaign_id = c.id) as scans,
             (SELECT COUNT(*) FROM redemptions WHERE campaign_id = c.id AND redeemed_at IS NOT NULL) as redemptions
      FROM campaigns c
      WHERE c.user_id = $1
      ORDER BY c.created_at DESC
      LIMIT 5
    `, [userId]);

    res.json({
      summary: stats.rows[0],
      recent_campaigns: activeCampaigns.rows
    });
  } catch (err) {
    console.error('Analytics error:', err);
    res.status(500).json({ error: 'Failed to fetch analytics' });
  }
});

module.exports = router;
