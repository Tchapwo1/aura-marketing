const token = localStorage.getItem('aura_token');
const user = JSON.parse(localStorage.getItem('aura_user') || '{}');

if (!token) window.location.href = '/';

document.getElementById('user-display').textContent = user.email;
document.getElementById('restaurant-name-title').textContent = user.restaurant_name;

async function fetchSummary() {
    try {
        const res = await fetch('/analytics/summary', {
            headers: { 'Authorization': `Bearer ${token}` }
        });
        if (res.status === 401) logout();
        const data = await res.json();
        
        document.getElementById('stat-revenue').textContent = `£${data.summary.total_revenue.toFixed(2)}`;
        document.getElementById('stat-scans').textContent = data.summary.total_scans;
        document.getElementById('stat-redemptions').textContent = data.summary.total_redemptions;
        document.getElementById('stat-campaigns').textContent = data.summary.total_campaigns;
        
        renderCampaigns(data.recent_campaigns);
    } catch (err) {
        console.error('Failed to fetch summary:', err);
    }
}

function renderCampaigns(campaigns) {
    const list = document.getElementById('campaign-list');
    if (!campaigns || campaigns.length === 0) {
        list.innerHTML = '<p style="color: var(--aura-muted)">No campaigns found. Create your first one!</p>';
        return;
    }

    list.innerHTML = campaigns.map(c => `
        <div class="campaign-row">
            <div>
                <p style="font-weight: 500;">${c.name}</p>
                <p style="font-size: 0.75rem; color: var(--aura-muted);">${c.discount_type === 'percent' ? c.discount_value + '%' : '£' + c.discount_value} discount</p>
            </div>
            <div style="text-align: right;">
                <p style="font-size: 0.875rem;">${c.scans} scans · ${c.redemptions} redeemed</p>
                <div style="display: flex; gap: 0.5rem; align-items: center; justify-content: flex-end; margin-top: 0.5rem;">
                    <span class="status-badge ${c.active ? 'status-active' : 'status-paused'}">${c.active ? 'Active' : 'Paused'}</span>
                    <button class="btn btn-ghost" style="padding: 0.2rem 0.5rem; font-size: 0.7rem;" onclick="showQr('${c.id}', '${c.name.replace(/'/g, "\\'")}')">View QR</button>
                    <button class="btn btn-ghost" style="padding: 0.2rem 0.5rem; font-size: 0.7rem;" onclick="toggleCampaign('${c.id}', ${c.active})">${c.active ? 'Pause' : 'Resume'}</button>
                </div>
            </div>
        </div>
    `).join('');
}

function openCreateModal() {
    document.getElementById('create-modal').classList.add('open');
}

function closeCreateModal() {
    document.getElementById('create-modal').classList.remove('open');
}

async function createCampaign() {
    const name = document.getElementById('c-name').value;
    const discount_type = document.getElementById('c-type').value;
    const discount_value = parseFloat(document.getElementById('c-value').value);

    try {
        const res = await fetch('/campaigns', {
            method: 'POST',
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ name, discount_type, discount_value })
        });
        if (!res.ok) throw new Error('Failed to create campaign');
        
        closeCreateModal();
        fetchSummary();
    } catch (err) {
        alert(err.message);
    }
}

async function toggleCampaign(id, active) {
    try {
        const res = await fetch(`/campaigns/${id}`, {
            method: 'PATCH',
            headers: { 
                'Authorization': `Bearer ${token}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({ active: !active })
        });
        if (!res.ok) throw new Error('Failed to update campaign');
        fetchSummary();
    } catch (err) {
        alert(err.message);
    }
}

function showQr(id, name) {
    document.getElementById('qr-title').textContent = name;
    document.getElementById('qr-image').src = `/qr/${id}?token=${token}`;
    document.getElementById('qr-modal').classList.add('open');
}

function closeQrModal() {
    document.getElementById('qr-modal').classList.remove('open');
}

function logout() {
    localStorage.removeItem('aura_token');
    localStorage.removeItem('aura_user');
    window.location.href = '/';
}

fetchSummary();
// Poll for updates every 30 seconds
setInterval(fetchSummary, 30000);
