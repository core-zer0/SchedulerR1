function parsearLineaCsvSimple(linea, sep) {
    const celdas = [];
    let actual = '';
    let enComillas = false;

    for (let i = 0; i < linea.length; i += 1) {
        const ch = linea[i];
        if (ch === '"') {
            if (enComillas && linea[i + 1] === '"') {
                actual += '"';
                i += 1;
            } else {
                enComillas = !enComillas;
            }
        } else if (ch === sep && !enComillas) {
            celdas.push(actual.trim());
            actual = '';
        } else {
            actual += ch;
        }
    }
    celdas.push(actual.trim());
    return celdas;
}

function parsearNumeroMoneda(raw) {
    if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
    const s = String(raw ?? '')
        .replace(/[^\d,.-]/g, '')
        .trim();
    if (!s) return NaN;
    // Formato europeo (1.234,56) vs anglosajón (1,234.56)
    const normalizado = (s.includes(',') && s.includes('.'))
        ? (s.lastIndexOf(',') > s.lastIndexOf('.') ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, ''))
        : s.replace(',', '.');
    const n = Number(normalizado);
    return Number.isFinite(n) ? n : NaN;
}

function extraerSaldoDesdeExtractoPayPal(texto, nombreArchivo = '') {
    const limpio = String(texto || '').replace(/^\uFEFF/, '').trim();
    if (!limpio) return { ok: false, motivo: 'Archivo vacío' };

    if (nombreArchivo.toLowerCase().endsWith('.json') || limpio.startsWith('{') || limpio.startsWith('[')) {
        try {
            const data = JSON.parse(limpio);
            const candidato = data?.balance ?? data?.saldo ?? data?.available_balance ?? data?.summary?.balance;
            const num = parsearNumeroMoneda(candidato);
            if (Number.isFinite(num) && num >= 0) {
                return { ok: true, saldo: num, origen: 'json' };
            }
        } catch {
            return { ok: false, motivo: 'JSON no válido' };
        }
    }

    const lineas = limpio.split(/\r?\n/).filter(l => l.trim().length > 0);
    if (lineas.length < 2) return { ok: false, motivo: 'Sin filas de extracto' };

    const sep = (lineas[0].match(/;/g)?.length || 0) > (lineas[0].match(/,/g)?.length || 0) ? ';' : ',';
    const cabeceras = parsearLineaCsvSimple(lineas[0], sep).map(h => h.toLowerCase());

    const idxSaldo = cabeceras.findIndex(h => /^(saldo|balance|available balance|saldo disponible)$/.test(h));
    const idxNeto = cabeceras.findIndex(h => /^(neto|net|importe|amount)$/.test(h));
    const idxEstado = cabeceras.findIndex(h => /^(estado|status)$/.test(h));

    if (idxSaldo !== -1) {
        for (let i = 1; i < lineas.length; i += 1) {
            const cols = parsearLineaCsvSimple(lineas[i], sep);
            const num = parsearNumeroMoneda(cols[idxSaldo]);
            if (Number.isFinite(num) && num >= 0) {
                return { ok: true, saldo: num, origen: 'csv-saldo' };
            }
        }
    }

    if (idxNeto !== -1) {
        let suma = 0;
        let contados = 0;
        for (let i = 1; i < lineas.length; i += 1) {
            const cols = parsearLineaCsvSimple(lineas[i], sep);
            const estado = idxEstado !== -1 ? String(cols[idxEstado] || '').toLowerCase() : '';
            if (estado && /(cancelad|denegad|reembolsad|pendient|cancelled|denied|pending)/.test(estado)) continue;
            const num = parsearNumeroMoneda(cols[idxNeto]);
            if (Number.isFinite(num)) {
                suma += num;
                contados += 1;
            }
        }
        if (contados > 0) {
            return { ok: true, saldo: Math.max(0, suma), origen: 'csv-neto' };
        }
    }

    return { ok: false, motivo: 'No se encontró columna de saldo o importe' };
}

function aplicarTopeDesdeSaldoPayPal(saldoBruto, { redondearMedias = true } = {}) {
    const val = redondearMedias
        ? Math.max(0, Math.round((Number(saldoBruto) || 0) * 2) / 2)
        : Math.max(0, Math.round((Number(saldoBruto) || 0) * 100) / 100);

    if (typeof state === 'undefined') return val;
    state.maxCore = val;
    if (typeof clampCore === 'function') {
        state.coreBalance = clampCore(state.coreBalance);
    }
    if (typeof guardarEstado === 'function') {
        guardarEstado(`Tope fijado desde extracto PayPal: ${val}.`);
    }
    return val;
}

function limpiarSelectorPayPal() {
    const input = document.getElementById('paypal-statement-input');
    const preview = document.getElementById('paypal-preview-box');
    const previewText = document.getElementById('paypal-preview-text');
    const applyBtn = document.getElementById('paypal-apply-btn');

    if (input) input.value = '';
    if (preview) preview.style.display = 'none';
    if (previewText) previewText.textContent = '';
    if (applyBtn) applyBtn.onclick = null;
}

function initPayPalImport() {
    const input = document.getElementById('paypal-statement-input');
    const preview = document.getElementById('paypal-preview-box');
    const previewText = document.getElementById('paypal-preview-text');
    const applyBtn = document.getElementById('paypal-apply-btn');
    if (!input || !preview || !previewText || !applyBtn) return;

    input.addEventListener('change', async () => {
        const file = input.files && input.files[0];
        if (!file) return;

        let saldoDetectado = null;
        try {
            const texto = await file.text();
            const res = extraerSaldoDesdeExtractoPayPal(texto, file.name);
            if (!res.ok) {
                limpiarSelectorPayPal();
                if (typeof renderTodo === 'function') renderTodo(`PayPal: ${res.motivo}.`);
                return;
            }
            saldoDetectado = res.saldo;
        } catch {
            limpiarSelectorPayPal();
            if (typeof renderTodo === 'function') renderTodo('No se pudo leer el archivo en memoria.');
            return;
        }

        const topePropuesto = Math.max(0, Math.round(saldoDetectado * 2) / 2);
        previewText.textContent = `Saldo detectado: ${saldoDetectado} → Nuevo tope: ${topePropuesto} (solo se guardará este número).`;
        preview.style.display = 'block';

        applyBtn.onclick = () => {
            aplicarTopeDesdeSaldoPayPal(topePropuesto, { redondearMedias: true });
            saldoDetectado = null;
            limpiarSelectorPayPal();
        };
    });
}