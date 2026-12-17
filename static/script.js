async function fetchJSON(url, opts) {
    const res = await fetch(url, opts);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || data.errors?.join('; ') || res.statusText);
    }
    return data;
}

let lastClimate = null;
let targetsDirty = false;
let thresholdsDirty = false;

function renderClimate(d) {
    lastClimate = d;

    document.getElementById('temp').textContent =
        d.current_t != null ? d.current_t.toFixed(1) : '—';

    document.getElementById('hum').textContent =
        d.current_h != null ? d.current_h.toFixed(1) : '—';

    document.getElementById('mode').textContent =
        d.mode === 'auto' ? 'автоматический' : 'ручной';

    for (const [name, info] of Object.entries(d.loads)) {
        const el = document.getElementById('load-' + name);
        if (el) {
            el.textContent = info.on ? 'ВКЛ' : 'ВЫКЛ';
            el.classList.toggle('on', info.on);
        }
    }

    const isAuto = d.mode === 'auto';

    document.getElementById('thresholds-block').hidden = !isAuto;
    document.getElementById('targets-block').hidden = !isAuto;

    document.querySelectorAll('.load-btn').forEach(b => {
        b.hidden = isAuto;
    });

    if (!thresholdsDirty) {
        ['tmin', 'tmax', 'hmin', 'hmax'].forEach(id => {
            document.getElementById(id).value = d.thresholds[id];
        });
    }

    if (!targetsDirty) {
        document.getElementById('target-t').value = d.target_t ?? '';
        document.getElementById('target-h').value = d.target_h ?? '';
    }
}

async function loadClimate() {
    try {
        const d = await fetchJSON('/api/climate');
        renderClimate(d);
    } catch (e) {
        console.error(e);
    }
}

async function loadTrainingLogs() {
    try {
        const logs = await fetchJSON('/api/training_logs');
        const tbody = document.getElementById('training-logs');

        tbody.innerHTML = '';

        logs.forEach(log => {
            const tr = document.createElement('tr');

            [
                log.timestamp,
                log.model_version,
                log.status,
                log.inertia,
                log.silhouette
            ].forEach(value => {
                const td = document.createElement('td');
                td.textContent = value ?? '—';
                tr.appendChild(td);
            });

            tbody.appendChild(tr);
        });
    } catch (e) {
        console.error(e);
    }
}

['tmin', 'tmax', 'hmin', 'hmax'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => {
        thresholdsDirty = true;
    });
});

['target-t', 'target-h'].forEach(id => {
    document.getElementById(id).addEventListener('input', () => {
        targetsDirty = true;
    });
});

document.querySelectorAll('.load-btn').forEach(btn => {
    btn.addEventListener('click', async () => {
        const name = btn.dataset.load;
        if (!lastClimate) return;

        const cur = lastClimate.loads[name]?.on ?? false;

        try {
            await fetchJSON('/api/loads/' + name, {
                method: 'POST',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({on: !cur})
            });
            await loadClimate();
        } catch (e) {
            alert(e.message);
        }
    });
});

document.getElementById('toggle-mode').addEventListener('click', async () => {
    try {
        const cur = await fetchJSON('/api/mode');
        const next = cur.mode === 'auto' ? 'manual' : 'auto';

        await fetchJSON('/api/mode', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({mode: next})
        });

        targetsDirty = false;
        thresholdsDirty = false;
        await loadClimate();
    } catch (e) {
        alert(e.message);
    }
});

document.getElementById('thresholds-form').addEventListener('submit', async e => {
    e.preventDefault();

    const out = document.getElementById('thresholds-result');

    const payload = {
        tmin: document.getElementById('tmin').value,
        tmax: document.getElementById('tmax').value,
        hmin: document.getElementById('hmin').value,
        hmax: document.getElementById('hmax').value
    };

    try {
        const d = await fetchJSON('/api/thresholds', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });

        out.textContent = d.message || 'Пороги сохранены';
        thresholdsDirty = false;
        await loadClimate();
    } catch (err) {
        out.textContent = err.message;
    }
});

document.getElementById('targets-form').addEventListener('submit', async e => {
    e.preventDefault();

    const out = document.getElementById('targets-result');

    const t = document.getElementById('target-t').value;
    const h = document.getElementById('target-h').value;

    const payload = {};

    if (t !== '') payload.target_t = parseFloat(t);
    if (h !== '') payload.target_h = parseFloat(h);

    try {
        await fetchJSON('/api/target', {
            method: 'POST',
            headers: {'Content-Type': 'application/json'},
            body: JSON.stringify(payload)
        });

        out.textContent = 'Цели применены';
        targetsDirty = false;
        await loadClimate();
    } catch (err) {
        out.textContent = err.message;
    }
});

document.getElementById('train-btn').addEventListener('click', async () => {
    const btn = document.getElementById('train-btn');
    const out = document.getElementById('train-result');

    btn.disabled = true;
    out.textContent = 'Обучение выполняется...';

    try {
        const d = await fetchJSON('/api/train', {
            method: 'POST'
        });

        out.textContent = d.message || 'Обучение завершено!';
        await loadTrainingLogs();

    } catch (e) {
        out.textContent = e.message;
        if (e.message.includes('уже выполняется')) {
            await loadTrainingLogs();
        }
    } finally {
        btn.disabled = false;
    }
});

loadClimate();
loadTrainingLogs();

setInterval(loadClimate, 2000);
