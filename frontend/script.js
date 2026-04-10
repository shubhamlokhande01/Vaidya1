// script.js - Aarogya AI Dashboard JavaScript

// Initialize the map when the page loads
document.addEventListener('DOMContentLoaded', function() {
    // --- Enhancement: global loading overlay + alert UI + refresh wiring ---
    // (Additive only; does not remove existing functionality.)
    createLoadingOverlay();
    enhanceAlertsUI();
    initRefreshButton();
    initTopbarMenu();
    initAlertsCollapse();
    initHealthPredictionForm();

    initMap();
    initCharts();
    initChatWidget();
    initCitySearch();
});

const CHAT_API_BASE = window.__AAROGYA_CHAT_API_BASE__ || 'http://127.0.0.1:8000';
const CHAT_API_URL = `${CHAT_API_BASE}/chat`;
const CHAT_HEALTH_URL = `${CHAT_API_BASE}/health`;
const HOTSPOTS_API_URL = `${CHAT_API_BASE}/hotspots`;
const CITY_SEARCH_API_URL = `${CHAT_API_BASE}/search`;
let cityTrendChart = null;

function initChatWidget() {
    const toggleBtn = document.getElementById('chat-toggle-btn');
    const closeBtn = document.getElementById('chat-close-btn');
    const panel = document.getElementById('chat-panel');
    const form = document.getElementById('chat-form');
    const input = document.getElementById('chat-input');
    const sendBtn = document.getElementById('chat-send-btn');
    const messages = document.getElementById('chat-messages');

    if (!toggleBtn || !closeBtn || !panel || !form || !input || !sendBtn || !messages) return;

    const openPanel = () => {
        panel.classList.add('open');
        panel.setAttribute('aria-hidden', 'false');
        input.focus();
    };
    const closePanel = () => {
        panel.classList.remove('open');
        panel.setAttribute('aria-hidden', 'true');
    };

    toggleBtn.addEventListener('click', () => {
        const isOpen = panel.classList.contains('open');
        if (isOpen) closePanel();
        else openPanel();
    });
    closeBtn.addEventListener('click', closePanel);

    addChatMessage('bot', 'Hello. Ask me about diseases, symptoms, and prevention. I will include local outbreak risk when available.');
    checkChatBackendStatus();

    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        const text = (input.value || '').trim();
        if (!text) return;

        addChatMessage('user', text);
        input.value = '';
        setChatLoading(true);
        const loadingEl = addChatMessage('bot', 'Thinking...');

        try {
            const outbreakContext = buildOutbreakContext(text);
            const resp = await fetch(CHAT_API_URL, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    message: text,
                    outbreak_context: outbreakContext
                })
            });

            if (!resp.ok) {
                let detail = '';
                try {
                    const errData = await resp.json();
                    detail = errData && errData.detail ? String(errData.detail) : '';
                } catch (e) {
                    // no-op: keep fallback message
                }
                throw new Error(detail || `Request failed with status ${resp.status}`);
            }

            const data = await resp.json();
            if (!data || typeof data.response !== 'string') {
                throw new Error('Invalid response from server');
            }
            loadingEl.textContent = data.response;
        } catch (error) {
            // Safe local fallback so chat remains usable if backend is down.
            const fallback = generateLocalHealthFallback(text, buildOutbreakContext(text));
            loadingEl.textContent = `${fallback}\n\n(Offline fallback mode: backend unavailable)`;
            console.error(error);
        } finally {
            setChatLoading(false);
            scrollChatToBottom();
        }
    });

    function setChatLoading(isLoading) {
        sendBtn.disabled = isLoading;
        input.disabled = isLoading;
        sendBtn.textContent = isLoading ? '...' : 'Send';
    }

    function addChatMessage(role, text) {
        const msg = document.createElement('div');
        msg.className = `chat-msg ${role === 'user' ? 'user' : 'bot'}`;
        msg.textContent = text;
        messages.appendChild(msg);
        scrollChatToBottom();
        return msg;
    }

    function scrollChatToBottom() {
        messages.scrollTop = messages.scrollHeight;
    }

    async function checkChatBackendStatus() {
        try {
            const resp = await fetch(CHAT_HEALTH_URL, { method: 'GET' });
            if (!resp.ok) throw new Error('Assistant backend is offline');
        } catch (e) {
            addChatMessage('bot', 'Assistant backend is not running. Chat will use offline fallback answers until backend starts.');
        }
    }
}

function generateLocalHealthFallback(userMessage, outbreakContext) {
    const msg = (userMessage || '').toLowerCase();
    const symptomWords = ['fever', 'cough', 'rash', 'vomit', 'diarrhea', 'headache', 'fatigue', 'pain', 'sore throat'];
    const diseaseWords = ['dengue', 'cholera', 'malaria', 'flu', 'covid', 'typhoid', 'infection'];

    const hasSymptoms = symptomWords.some((w) => msg.includes(w));
    const hasDisease = diseaseWords.some((w) => msg.includes(w));
    const highRisk = outbreakContext?.risk_summary?.high || [];
    const mediumRisk = outbreakContext?.risk_summary?.medium || [];

    const riskLine = highRisk.length
        ? `Current local risk: High in ${highRisk.join(', ')}.`
        : mediumRisk.length
            ? `Current local risk: Medium in ${mediumRisk.join(', ')}.`
            : 'Current local risk data is limited.';

    if (hasSymptoms) {
        return [
            'Based on your symptoms, monitor hydration, rest, and temperature, and avoid close contact with others.',
            'Seek urgent medical care if you have breathing difficulty, persistent high fever, confusion, severe weakness, or worsening symptoms.',
            riskLine,
            'This is not a medical diagnosis'
        ].join('\n');
    }

    if (hasDisease) {
        return [
            'This disease can spread through infected vectors, contaminated food/water, or close contact depending on the infection type.',
            'Prevention: frequent handwashing, clean water, mosquito/vector control, mask in crowded settings when needed, and early medical consultation.',
            riskLine,
            'This is not a medical diagnosis'
        ].join('\n');
    }

    return [
        'For prevention, keep hygiene strong, avoid unsafe food/water, reduce mosquito exposure, and watch for persistent symptoms.',
        riskLine,
        'If symptoms become severe or continue, consult a doctor promptly.',
        'This is not a medical diagnosis'
    ].join('\n');
}

function buildOutbreakContext(userMessage) {
    const districts = window.__AAROGYA_DISTRICTS__ || [];
    const text = (userMessage || '').toLowerCase();

    const symptomKeywords = ['fever', 'cough', 'rash', 'vomit', 'diarrhea', 'headache', 'fatigue', 'pain'];
    const diseaseKeywords = ['dengue', 'cholera', 'malaria', 'flu', 'covid', 'infection', 'typhoid'];

    const mentionsSymptom = symptomKeywords.some((k) => text.includes(k));
    const mentionsDisease = diseaseKeywords.some((k) => text.includes(k));

    const highRisk = districts
        .filter((d) => d.risk === 'high')
        .map((d) => `${d.name} (${d.disease}, ${d.probability}%)`);
    const mediumRisk = districts
        .filter((d) => d.risk === 'medium')
        .map((d) => `${d.name} (${d.disease}, ${d.probability}%)`);

    return {
        symptoms_mentioned: mentionsSymptom,
        disease_mentioned: mentionsDisease,
        risk_summary: {
            high: highRisk,
            medium: mediumRisk
        }
    };
}

// =========================================================
// NEW (Additive): Health prediction form + result card logic
// - predictRisk() updates result card, alerts, and marker color
// =========================================================
function initHealthPredictionForm() {
    const form = document.getElementById('health-input-form');
    const btn = document.getElementById('predict-risk-btn');
    if (!form || !btn) return;

    form.addEventListener('submit', function(e) {
        e.preventDefault();
        predictRisk();
    });
}

// NEW: Required by task. Shows AI loader, waits ~2s, then updates UI.
function predictRisk() {
    const btn = document.getElementById('predict-risk-btn');
    const statusEl = document.getElementById('health-form-status');

    // Prevent spamming multiple predictions while "analyzing"
    if (window.__AAROGYA_PREDICTING__) return;

    // --- NEW (Additive): Input validation before prediction ---
    const districtEl = document.getElementById('health-district');
    const populationEl = document.getElementById('health-population');
    const feverEl = document.getElementById('health-fever');
    const malnutritionEl = document.getElementById('health-malnutrition');
    const rainfallEl = document.getElementById('health-rainfall');

    const district = districtEl ? districtEl.value : '';
    const populationRaw = populationEl ? populationEl.value : '';
    const feverRaw = feverEl ? feverEl.value : '';
    const malnutritionRaw = malnutritionEl ? malnutritionEl.value : '';
    const rainfallRaw = rainfallEl ? rainfallEl.value : '';

    // Empty field validation
    if (!district || populationRaw === '' || feverRaw === '' || malnutritionRaw === '' || rainfallRaw === '') {
        if (statusEl) statusEl.textContent = 'Please fill all health data fields before prediction.';
        return;
    }

    // Numeric + positive validation
    const population = Number(populationRaw);
    const fever = Number(feverRaw);
    const malnutrition = Number(malnutritionRaw);
    const rainfall = Number(rainfallRaw);

    const isPositiveNumber = (n) => Number.isFinite(n) && n > 0;
    if (!isPositiveNumber(population) || !isPositiveNumber(fever) || !isPositiveNumber(malnutrition) || !isPositiveNumber(rainfall)) {
        if (statusEl) statusEl.textContent = 'Invalid health data. Please enter valid positive numbers.';
        return;
    }

    // Sanity check: cases should not exceed population
    if (fever > population || malnutrition > population) {
        if (statusEl) statusEl.textContent = 'Entered cases exceed population. Please check the data.';
        return;
    }

    window.__AAROGYA_PREDICTING__ = true;
    if (btn) btn.disabled = true;
    if (statusEl) statusEl.textContent = '';

    // 1) Show loader overlay with required text (already in overlay HTML)
    showLoading();

    // 2) Wait ~2 seconds
    setTimeout(() => {
        try {
            // 3) Run prediction logic + update UI
            runPredictionNow();
        } finally {
            // 4) Hide loader overlay after prediction is displayed
            hideLoading();
            window.__AAROGYA_PREDICTING__ = false;
            if (btn) btn.disabled = false;
        }
    }, 2000);
}

// Internal (Additive): contains the actual random risk/probability logic.
function runPredictionNow() {
    const districtEl = document.getElementById('health-district');
    const riskEl = document.getElementById('prediction-risk');
    const probEl = document.getElementById('prediction-probability');
    const confidenceEl = document.getElementById('prediction-confidence');
    const statusEl = document.getElementById('health-form-status');

    if (!districtEl || !riskEl || !probEl) return;
    const district = districtEl.value;
    if (!district) {
        if (statusEl) statusEl.textContent = 'Please select a district.';
        return;
    }
    if (statusEl) statusEl.textContent = '';

    // 1) Random risk level
    const levels = ['High', 'Medium', 'Low'];
    const level = levels[Math.floor(Math.random() * levels.length)];

    // 2) Random probability by level
    let min = 10, max = 40;
    if (level === 'High') { min = 75; max = 90; }
    if (level === 'Medium') { min = 50; max = 70; }
    const probability = Math.floor(min + Math.random() * (max - min + 1));

    // Confidence Score (decimal between 0 and 1), correlated with risk level
    let cMin = 0.10, cMax = 0.49;
    if (level === 'High') { cMin = 0.80; cMax = 0.95; }
    if (level === 'Medium') { cMin = 0.50; cMax = 0.79; }
    const confidence = cMin + Math.random() * (cMax - cMin);

    // Update prediction result card (with colors)
    riskEl.textContent = level;
    probEl.textContent = `${probability}%`;
    if (confidenceEl) confidenceEl.textContent = confidence.toFixed(2);
    riskEl.classList.remove('risk-high', 'risk-medium', 'risk-low');
    if (level === 'High') riskEl.classList.add('risk-high');
    if (level === 'Medium') riskEl.classList.add('risk-medium');
    if (level === 'Low') riskEl.classList.add('risk-low');

    // Update alerts panel dynamically (append; keep existing alerts)
    appendPredictionAlert({ level, district });

    // Update Leaflet marker color for selected district (if marker map is available)
    updateDistrictMarkerColor({ district, level });

    // Keep stat cards best-effort up to date (non-destructive)
    if (window.__AAROGYA_DISTRICTS__) {
        updateStatsFromData(window.__AAROGYA_DISTRICTS__);
    }
}

function appendPredictionAlert({ level, district }) {
    const alertsContainer = document.getElementById('alerts-container');
    if (!alertsContainer) return;

    let message = '';
    let alertClass = 'low-risk';
    let icon = '✓';

    if (level === 'High') {
        message = `High disease risk detected in ${district}`;
        alertClass = 'high-risk';
        icon = '⚠';
    } else if (level === 'Medium') {
        message = `Moderate health risk detected in ${district}`;
        alertClass = 'medium-risk';
        icon = '⚠';
    } else {
        message = 'No major health risk detected';
        alertClass = 'low-risk';
        icon = '✓';
    }

    const alertEl = document.createElement('div');
    alertEl.className = `alert ${alertClass}`;
    alertEl.innerHTML = `
        <span class="alert-icon">${icon}</span>
        <span>${message}</span>
    `;
    alertsContainer.appendChild(alertEl);

    // Apply the existing badge enhancement to the newly added alert too
    enhanceAlertsUI();
}

function updateDistrictMarkerColor({ district, level }) {
    const markersByDistrict = window.__AAROGYA_MARKERS__;
    if (!markersByDistrict || !markersByDistrict[district]) return;

    const marker = markersByDistrict[district];
    let color = 'green';
    if (level === 'High') color = 'red';
    if (level === 'Medium') color = 'yellow';

    // CircleMarker style update (does not remove or rebuild markers)
    marker.setStyle({ color, fillColor: color });

    // Optional subtle highlight pulse by briefly increasing radius
    const originalRadius = marker.options && marker.options.radius ? marker.options.radius : 8;
    try {
        marker.setStyle({ radius: Math.max(originalRadius, 8) + 3 });
        setTimeout(() => marker.setStyle({ radius: originalRadius }), 700);
    } catch (e) {
        // no-op (some Leaflet builds can be strict)
    }
}

// --- Enhancement: Collapse alerts panel (matches screenshot behavior) ---
function initAlertsCollapse() {
    const toggleBtn = document.getElementById('alerts-toggle');
    const alertsContainer = document.getElementById('alerts-container');
    if (!toggleBtn || !alertsContainer) return;

    toggleBtn.addEventListener('click', function() {
        const isHidden = alertsContainer.style.display === 'none';
        alertsContainer.style.display = isHidden ? '' : 'none';
        toggleBtn.textContent = isHidden ? 'Collapse' : 'Expand';
    });
}

// --- Enhancement: Loading Indicator (showLoading/hideLoading) ---
// Creates a centered overlay loader that can be toggled from anywhere.
function createLoadingOverlay() {
    if (document.getElementById('loading-overlay')) return;

    const overlay = document.createElement('div');
    overlay.id = 'loading-overlay';
    overlay.setAttribute('aria-hidden', 'true');
    overlay.style.display = 'none';

    overlay.innerHTML = `
        <div class="loading-card" role="status" aria-live="polite">
            <div class="loading-spinner" aria-hidden="true"></div>
            <div class="loading-text">Analyzing health data using AI...</div>
        </div>
    `;

    document.body.appendChild(overlay);
}

// Shows the loading overlay.
function showLoading() {
    const overlay = document.getElementById('loading-overlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    overlay.setAttribute('aria-hidden', 'false');
}

// Hides the loading overlay.
function hideLoading() {
    const overlay = document.getElementById('loading-overlay');
    if (!overlay) return;
    overlay.style.display = 'none';
    overlay.setAttribute('aria-hidden', 'true');
}

// --- Enhancement: Refresh Button Functionality ---
// Wires up an existing refresh button if present (does nothing if absent).
function initRefreshButton() {
    const refreshEl =
        document.getElementById('refresh-btn') ||
        document.querySelector('[data-action="refresh"]') ||
        document.querySelector('.refresh-btn');

    if (!refreshEl) return;

    refreshEl.addEventListener('click', function() {
        // Simple default behavior as requested.
        location.reload();
    });
}

function initTopbarMenu() {
    const menuBtn = document.getElementById('menu-btn');
    const menu = document.getElementById('topbar-menu-list');
    if (!menuBtn || !menu) return;

    const closeMenu = () => {
        menu.classList.remove('open');
        menuBtn.setAttribute('aria-expanded', 'false');
    };

    const toggleMenu = (event) => {
        event.stopPropagation();
        const isOpen = menu.classList.toggle('open');
        menuBtn.setAttribute('aria-expanded', String(isOpen));
    };

    menuBtn.addEventListener('click', toggleMenu);

    document.addEventListener('click', (event) => {
        if (!menu.contains(event.target) && !menuBtn.contains(event.target)) {
            closeMenu();
        }
    });

    document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') closeMenu();
    });

    menu.querySelectorAll('a, button').forEach((item) => {
        item.addEventListener('click', (event) => {
            if (item.tagName.toLowerCase() === 'a') {
                if (item.hash) {
                    event.preventDefault();
                    const target = document.querySelector(item.hash);
                    if (target) target.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }
            }

            if (item.id === 'open-chat-menu-item') {
                event.preventDefault();
                const chatToggle = document.getElementById('chat-toggle-btn');
                if (chatToggle) chatToggle.click();
            }

            closeMenu();
        });
    });
}

// --- Enhancement: Improve alert visual design (badge + spacing) ---
// Adds a severity badge without removing or replacing existing alert content.
function enhanceAlertsUI() {
    const alerts = document.querySelectorAll('#alerts-container .alert');
    if (!alerts.length) return;

    alerts.forEach(alertEl => {
        // Prevent double-enhancing if function runs more than once.
        if (alertEl.querySelector('.severity-badge')) return;

        // Determine severity from existing classes (high-risk / medium-risk / low-risk).
        let severityText = 'Safe';
        let severityClass = 'safe';
        if (alertEl.classList.contains('high-risk')) {
            severityText = 'High';
            severityClass = 'high';
        } else if (alertEl.classList.contains('medium-risk')) {
            severityText = 'Medium';
            severityClass = 'medium';
        }

        // Insert a badge after the icon (keeps original icon + text intact).
        const badge = document.createElement('span');
        badge.className = `severity-badge ${severityClass}`;
        badge.textContent = severityText;

        const icon = alertEl.querySelector('.alert-icon');
        if (icon && icon.parentNode) {
            icon.insertAdjacentElement('afterend', badge);
        } else {
            alertEl.insertAdjacentElement('afterbegin', badge);
        }
    });
}

function riskToColor(riskLevel) {
    const risk = String(riskLevel || '').toLowerCase();
    if (risk === 'high') return 'red';
    if (risk === 'medium') return 'yellow';
    return 'green';
}

function trendArrow(trend) {
    if (trend === 'increasing') return '↑';
    if (trend === 'decreasing') return '↓';
    return '→';
}

async function refreshRealtimeHotspots() {
    try {
        const resp = await fetch(`${HOTSPOTS_API_URL}?sort_by=active_cases&limit=50`);
        if (!resp.ok) throw new Error('Unable to fetch hotspots');
        const data = await resp.json();
        const hotspots = data.hotspots || [];
        renderHotspotMarkers(hotspots);
        renderTopHotspots(hotspots.slice(0, 10));

        window.__AAROGYA_DISTRICTS__ = hotspots.map((h) => ({
            name: h.location_name,
            risk: String(h.risk_level || 'Low').toLowerCase(),
            disease: 'Infectious trend',
            probability: h.active_cases
        }));
        updateStatsFromHotspots(hotspots);
    } catch (error) {
        const listEl = document.getElementById('hotspots-top-list');
        if (listEl) listEl.innerHTML = '<div class="hotspot-item">Unable to load hotspots. Start backend and retry.</div>';
        console.error(error);
    }
}

function renderTopHotspots(hotspots) {
    const listEl = document.getElementById('hotspots-top-list');
    if (!listEl) return;
    listEl.innerHTML = hotspots.map((h) => {
        const arrow = trendArrow(h.trend);
        const trendClass = h.trend === 'increasing' ? 'up' : (h.trend === 'decreasing' ? 'down' : 'stable');
        return `
            <div class="hotspot-item">
                <div>
                    <div class="hotspot-city">${h.location_name}</div>
                    <div class="hotspot-meta">Active: ${h.active_cases} | Risk: ${h.risk_level}</div>
                </div>
                <div class="hotspot-trend ${trendClass}">${arrow} ${h.trend}</div>
            </div>
        `;
    }).join('');
}

function renderHotspotMarkers(hotspots) {
    const map = window.__AAROGYA_LEAFLET_MAP__;
    if (!map) return;

    const existingLayer = window.__AAROGYA_HOTSPOT_LAYER__;
    if (existingLayer) existingLayer.clearLayers();

    const activeLayer = window.__AAROGYA_HOTSPOT_LAYER__ || L.layerGroup().addTo(map);
    window.__AAROGYA_HOTSPOT_LAYER__ = activeLayer;

    hotspots.forEach((row) => {
        const marker = L.circleMarker([row.latitude, row.longitude], {
            color: riskToColor(row.risk_level),
            fillColor: riskToColor(row.risk_level),
            fillOpacity: 0.85,
            radius: 8
        });
        marker.bindPopup(`
            <div style="line-height:1.35">
                <strong>${row.location_name}</strong><br/>
                Active: ${row.active_cases}<br/>
                Total: ${row.total_cases}<br/>
                Risk: ${row.risk_level}<br/>
                Trend: ${row.trend}
            </div>
        `);
        marker.addTo(activeLayer);
    });
}

function updateStatsFromHotspots(hotspots) {
    const high = hotspots.filter((d) => String(d.risk_level).toLowerCase() === 'high').length;
    const medium = hotspots.filter((d) => String(d.risk_level).toLowerCase() === 'medium').length;
    const safe = hotspots.filter((d) => String(d.risk_level).toLowerCase() === 'low').length;

    const elActive = document.getElementById('stat-active-alerts');
    const elHigh = document.getElementById('stat-high');
    const elMedium = document.getElementById('stat-medium');
    const elSafe = document.getElementById('stat-safe');
    const elActiveSub = document.getElementById('stat-active-sub');
    if (elActive) elActive.textContent = String(Math.min(hotspots.length, 10));
    if (elHigh) elHigh.textContent = String(high);
    if (elMedium) elMedium.textContent = String(medium);
    if (elSafe) elSafe.textContent = String(safe);
    if (elActiveSub && hotspots[0]) elActiveSub.textContent = `Top: ${hotspots[0].location_name}`;
}

function initCitySearch() {
    const form = document.getElementById('city-search-form');
    const input = document.getElementById('city-search-input');
    const result = document.getElementById('city-search-result');
    const canvas = document.getElementById('city-trend-chart');
    if (!form || !input || !result || !canvas) return;

    form.addEventListener('submit', async function(e) {
        e.preventDefault();
        const city = input.value.trim();
        if (!city) return;

        result.innerHTML = 'Loading city data...';
        try {
            const resp = await fetch(`${CITY_SEARCH_API_URL}?city=${encodeURIComponent(city)}`);
            const data = await resp.json();
            if (!resp.ok) throw new Error(data.detail || 'City lookup failed');

            result.innerHTML = `
                <div class="city-search-stat"><span>City</span><strong>${data.location_name}</strong></div>
                <div class="city-search-stat"><span>Total Cases</span><strong>${data.total_cases}</strong></div>
                <div class="city-search-stat"><span>Active Cases</span><strong>${data.active_cases}</strong></div>
                <div class="city-search-stat"><span>Recovered</span><strong>${data.recovered}</strong></div>
                <div class="city-search-stat"><span>Trend</span><strong>${data.trend}</strong></div>
                <div class="city-search-stat"><span>Predicted Risk</span><strong>${data.predicted_risk_level}</strong></div>
            `;
            renderCityTrendChart(data.location_name, data.last_7_days_data || []);
        } catch (error) {
            result.innerHTML = `Error: ${error.message}`;
        }
    });
}

function renderCityTrendChart(cityName, points) {
    const canvas = document.getElementById('city-trend-chart');
    if (!canvas || typeof Chart === 'undefined') return;
    const labels = ['D-6', 'D-5', 'D-4', 'D-3', 'D-2', 'D-1', 'Today'];
    if (cityTrendChart) cityTrendChart.destroy();
    cityTrendChart = new Chart(canvas, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [{
                label: `${cityName} active cases`,
                data: points,
                borderColor: '#60a5fa',
                backgroundColor: 'rgba(96, 165, 250, 0.18)',
                tension: 0.25,
                fill: true
            }]
        },
        options: {
            plugins: { legend: { labels: { color: '#e5e7eb' } } },
            scales: {
                x: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(148,163,184,0.2)' } },
                y: { ticks: { color: '#cbd5e1' }, grid: { color: 'rgba(148,163,184,0.2)' } }
            }
        }
    });
}

// Initialize Leaflet Map
function initMap() {
    const map = L.map('map').setView([19.0, 76.0], 7);
    window.__AAROGYA_LEAFLET_MAP__ = map;

    // Add OpenStreetMap tiles
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
        attribution: '© OpenStreetMap contributors'
    }).addTo(map);

    refreshRealtimeHotspots();
    setInterval(refreshRealtimeHotspots, 7000);
}

// --- Enhancement: Derive top stats without changing layout ---
function updateStatsFromData(districts) {
    try {
        const high = districts.filter(d => d.risk === 'high').length;
        const medium = districts.filter(d => d.risk === 'medium').length;
        const safe = districts.filter(d => d.risk === 'low').length;

        const activeAlerts = document.querySelectorAll('#alerts-container .alert').length;
        const topHigh = districts
            .filter(d => d.risk === 'high')
            .sort((a, b) => (b.probability || 0) - (a.probability || 0))
            .slice(0, 2)
            .map(d => d.name)
            .join(', ');

        const elActive = document.getElementById('stat-active-alerts');
        const elHigh = document.getElementById('stat-high');
        const elMedium = document.getElementById('stat-medium');
        const elSafe = document.getElementById('stat-safe');
        const elActiveSub = document.getElementById('stat-active-sub');

        if (elActive) elActive.textContent = String(activeAlerts);
        if (elHigh) elHigh.textContent = String(high);
        if (elMedium) elMedium.textContent = String(medium);
        if (elSafe) elSafe.textContent = String(safe);
        if (elActiveSub && topHigh) elActiveSub.textContent = `Top: ${topHigh}`;
    } catch (e) {
        // Intentional no-op: stats are best-effort UI sugar.
    }
}

// Initialize Plotly Charts
function initCharts() {
    // Enhancement: show brief loader while rendering charts (demo)
    showLoading();
    // Disease Trend Chart (Line Chart)
    const trendData = [{
        x: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'],
        y: [12, 19, 15, 25, 22, 18],
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Disease Cases',
        line: {color: '#4299e1'},
        marker: {color: '#3182ce'}
    }];

    const trendLayout = {
        title: 'Disease Trend Over Time',
        xaxis: {title: 'Month'},
        yaxis: {title: 'Number of Cases'},
        margin: {l: 50, r: 50, t: 50, b: 50},
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)'
    };

    Plotly.newPlot('trend-chart', trendData, trendLayout, {responsive: true});

    // Risk Distribution Chart (Pie Chart)
    const distributionData = [{
        values: [5, 8, 22],
        labels: ['High Risk', 'Medium Risk', 'Safe'],
        type: 'pie',
        marker: {
            colors: ['#e53e3e', '#d69e2e', '#38a169']
        }
    }];

    const distributionLayout = {
        title: 'Risk Distribution Across Districts',
        margin: {l: 50, r: 50, t: 50, b: 50},
        paper_bgcolor: 'rgba(0,0,0,0)',
        plot_bgcolor: 'rgba(0,0,0,0)'
    };

    Plotly.newPlot('distribution-chart', distributionData, distributionLayout, {responsive: true});

    // Enhancement: hide loader once charts are drawn
    // (Plotly rendering is async-ish; this small delay avoids flicker.)
    setTimeout(hideLoading, 300);
}
