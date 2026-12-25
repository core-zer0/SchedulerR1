const GEMINI_CFG_KEY = 'rabbit_core_gemini_cfg_v1';
const GEMINI_AUTO_TS_KEY = 'rabbit_core_gemini_last_auto_v1';
const GEMINI_WORKING_MODEL_KEY = 'rabbit_core_gemini_model_ok_v1';
const GEMINI_CACHE_KEY = 'rabbit_core_gemini_cache_v1';
const GEMINI_QUESTION_LOCK_KEY = 'rabbit_core_gemini_q_lock_v1';
const GEMINI_QUOTA_LOCK_KEY = 'rabbit_core_gemini_quota_lock_v1';
const GEMINI_CHECKPOINT_KEY = 'rabbit_core_checkpoint_v1';
const GEMINI_CHARLAR_IDX_KEY = 'rabbit_core_charlar_idx_v1';
const LOCAL_COACH_HIST_KEY = 'rabbit_core_local_coach_hist_v1';
const GEMINI_SPEECH_HIST_KEY = 'rabbit_core_gemini_speech_hist_v1';
const GEMINI_ACTIVITY_LOG_KEY = 'rabbit_core_gemini_activity_v1';

const GEMINI_AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000;
const GEMINI_CACHE_TTL_MS = 3 * 60 * 1000;
const GEMINI_QUESTION_COOLDOWN_MS = 15 * 60 * 1000;
const GEMINI_QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
const GEMINI_CLICK_COOLDOWN_WITH_KEY_MS = 8 * 1000;
const GEMINI_CLICK_COOLDOWN_NO_KEY_MS = 5 * 1000;
const LOCAL_THINK_DELAY_MS = 1200;
const MODEL_TIMEOUT_MS = 6500;

const CHARLAR_MODES = ['menu', 'day_facts', 'checkpoint', 'casual_advice'];
const TOPIC_ROTATION = ['calendar', 'tasks', 'habits', 'casual'];

// Cascada de modelos gratuitos en Google AI Studio (de mayor cuota a respaldo Gemini)
const GEMINI_MODELS_CASCADE = [
    'gemma-4-26b-a4b-it',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemma-4-31b-it'
];

const CURIOSIDADES_DIA = [
    'Los pulpos tienen tres corazones y su sangre es azul por llevar cobre en lugar de hierro.',
    'En Japón existe el shinrin-yoku ("baño de bosque"), pensado para bajar pulsaciones sin hacer deporte.',
    'El cerebro gasta cerca del 20% de la energía en reposo, así que hidratarte antes de decidir ayuda más de lo que parece.',
    'Las nutrias marinas se sujetan de las patas al dormir en el agua para no separarse con la corriente.'
];

const FESTIVOS_REFERENCIA_ES = [
    { mmdd: '01-01', nombre: 'Año Nuevo' },
    { mmdd: '01-06', nombre: 'Epifanía del Señor' },
    { mmdd: '03-19', nombre: 'San José (Comunitat Valenciana)' },
    { mmdd: '05-01', nombre: 'Día del Trabajador' },
    { mmdd: '08-15', nombre: 'Asunción de la Virgen' },
    { mmdd: '10-09', nombre: 'Diada de la Comunitat Valenciana' },
    { mmdd: '10-12', nombre: 'Fiesta Nacional de España' },
    { mmdd: '11-01', nombre: 'Todos los Santos' },
    { mmdd: '12-06', nombre: 'Día de la Constitución' },
    { mmdd: '12-08', nombre: 'Inmaculada Concepción' },
    { mmdd: '12-25', nombre: 'Navidad' }
];

const ASCII_EMOTION_STATES = {
    impulso: {
        mood: 'Impulso',
        color: '#30d158',
        frames: [
            '  \\o/  *\n   |   \n  / \\  ',
            '  ^o^  +\n  /|\\  \n  / \\  '
        ]
    },
    orgullo: {
        mood: 'Orgullo',
        color: '#63e6be',
        frames: [
            '  ( ^‿^ )\n  /| |\\\n   / \\',
            '  ( ˘▾˘ )\n  /| |\\✦\n   / \\'
        ]
    },
    foco: {
        mood: 'En foco',
        color: '#4da6ff',
        frames: [
            '  [o_o]\n  /| |\\',
            '  [-_-]\n  /| |\\'
        ]
    },
    calma: {
        mood: 'Calma',
        color: '#ff9f0a',
        frames: [
            '  .---.\n  |o o|\n  `---´',
            '  .---.\n  |- -|\n  `---´'
        ]
    },
    fatiga: {
        mood: 'Respiro',
        color: '#ff6b6b',
        frames: [
            '  ( ;_; )\n  /   \\ z',
            '  ( -.- )\n  /   \\ Z'
        ]
    },
    alerta_hito: {
        mood: 'Hito',
        color: '#f5b942',
        frames: [
            '  /!\\  \n ( o.o )\n  > ^ <',
            '  ▲ ▲  \n ( ^o^ )\n  > ^ <'
        ]
    },
    botin: {
        mood: 'Botín',
        color: '#ffd43b',
        frames: [
            '  [$_$]\n  /| |\\ 🪙',
            '  [^_^]\n  /| |\\ ✨'
        ]
    },
    nocturno: {
        mood: 'Cierre',
        color: '#9b87f5',
        frames: [
            '  ( ˘ω˘ )\n   ) )  ☾',
            '  ( -.- )\n   ( (  ·'
        ]
    }
};

let geminiConfig = cargarConfigGemini();
let geminiBusy = false;
let geminiAbortController = null;
let geminiCurrentMp = 70;
let geminiLastClickAt = 0;
let geminiChatTurn = 0;
let geminiTopicIdx = 0;
let asciiTimer = null;
let asciiFramesActuales = ASCII_EMOTION_STATES.foco.frames.slice();
let asciiFrameIdx = 0;
let hudInfoActiva = null;

function cargarConfigGemini() {
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_CFG_KEY));
        return {
            apiKey: typeof raw?.apiKey === 'string' ? raw.apiKey.trim() : '',
            autoAsk: raw?.autoAsk === undefined ? true : Boolean(raw.autoAsk)
        };
    } catch {
        return { apiKey: '', autoAsk: true };
    }
}

function elegirSiguienteModoCharlar(forzarModo = '') {
    if (CHARLAR_MODES.includes(forzarModo)) return forzarModo;
    let idx = 0;
    try {
        idx = Number(localStorage.getItem(GEMINI_CHARLAR_IDX_KEY) || 0) || 0;
    } catch {
        idx = 0;
    }
    const modo = CHARLAR_MODES[idx % CHARLAR_MODES.length];
    try {
        localStorage.setItem(GEMINI_CHARLAR_IDX_KEY, String((idx + 1) % CHARLAR_MODES.length));
    } catch {
        // Ignorar errores de almacenamiento
    }
    return modo;
}

function obtenerFestivosCercanos(fechaBase = new Date()) {
    const baseMs = new Date(fechaBase.getFullYear(), fechaBase.getMonth(), fechaBase.getDate()).getTime();
    const candidatos = [];

    for (const f of FESTIVOS_REFERENCIA_ES) {
        const [mm, dd] = f.mmdd.split('-').map(Number);
        for (const anio of [fechaBase.getFullYear(), fechaBase.getFullYear() + 1]) {
            const targetMs = new Date(anio, mm - 1, dd).getTime();
            const diffDias = Math.round((targetMs - baseMs) / 86400000);
            if (diffDias >= -1 && diffDias <= 25) {
                const etiqueta = diffDias === 0 ? 'hoy' : diffDias === 1 ? 'mañana' : diffDias === -1 ? 'ayer' : `en ${diffDias} días`;
                candidatos.push({ nombre: f.nombre, diffDias, etiqueta });
            }
        }
    }

    return candidatos
        .sort((a, b) => Math.abs(a.diffDias) - Math.abs(b.diffDias))
        .slice(0, 2);
}

function obtenerRecompensaTarea(tarea) {
    if (!tarea || typeof tarea !== 'object') return 0;
    const candidatos = [
        tarea.dificultad,
        tarea.monedas,
        tarea.recompensa,
        tarea.coins,
        tarea.puntos,
        tarea.reward,
        tarea.core
    ];
    for (const val of candidatos) {
        const num = Number(val);
        if (!Number.isNaN(num) && num > 0) return num;
    }
    return 0;
}

function obtenerTareasPorRecompensa(tasks = []) {
    const lista = Array.isArray(tasks) ? tasks.filter(t => t && t.nombre) : [];
    return [...lista]
        .sort((a, b) => obtenerRecompensaTarea(b) - obtenerRecompensaTarea(a))
        .slice(0, 4)
        .map(t => ({
            nombre: t.nombre,
            recompensa: obtenerRecompensaTarea(t)
        }));
}

function obtenerCheckpointSlot(hour = new Date().getHours()) {
    if (hour >= 8 && hour < 13.5) return 'cp1';
    if (hour >= 13.5 && hour < 16) return 'cp2';
    if (hour >= 16 && hour < 20.5) return 'cp3';
    return 'cp4';
}

function leerEstadoCheckpoint() {
    const hoy = obtenerFechaHoyLocalSegura();
    const slot = obtenerCheckpointSlot();
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_CHECKPOINT_KEY) || '{}');
        if (raw.date !== hoy) {
            return { date: hoy, slot, completedSlots: [], pendingFollowUpSlot: null, lastMoodAnswer: null };
        }
        return {
            date: hoy,
            slot,
            completedSlots: Array.isArray(raw.completedSlots) ? raw.completedSlots : [],
            pendingFollowUpSlot: raw.pendingFollowUpSlot || null,
            lastMoodAnswer: raw.lastMoodAnswer || null
        };
    } catch {
        return { date: hoy, slot, completedSlots: [], pendingFollowUpSlot: null, lastMoodAnswer: null };
    }
}

function guardarEstadoCheckpoint(next) {
    try {
        localStorage.setItem(GEMINI_CHECKPOINT_KEY, JSON.stringify({
            date: next.date || obtenerFechaHoyLocalSegura(),
            slot: next.slot || obtenerCheckpointSlot(),
            completedSlots: Array.from(new Set(next.completedSlots || [])),
            pendingFollowUpSlot: next.pendingFollowUpSlot || null,
            lastMoodAnswer: next.lastMoodAnswer || null
        }));
    } catch {
        // Ignorar errores de almacenamiento
    }
}

function obtenerRestanteBloqueoPreguntasMs() {
    try {
        const until = Number(localStorage.getItem(GEMINI_QUESTION_LOCK_KEY) || 0);
        return Math.max(0, until - Date.now());
    } catch {
        return 0;
    }
}

function activarBloqueoPreguntas(ms = GEMINI_QUESTION_COOLDOWN_MS) {
    try {
        localStorage.setItem(GEMINI_QUESTION_LOCK_KEY, String(Date.now() + ms));
    } catch {
        // Ignorar errores de almacenamiento
    }
}

function obtenerRestanteBloqueoCuotaMs() {
    try {
        const until = Number(localStorage.getItem(GEMINI_QUOTA_LOCK_KEY) || 0);
        return Math.max(0, until - Date.now());
    } catch {
        return 0;
    }
}

function activarBloqueoCuota(ms = GEMINI_QUOTA_COOLDOWN_MS) {
    try {
        localStorage.setItem(GEMINI_QUOTA_LOCK_KEY, String(Date.now() + ms));
    } catch {
        // Ignorar errores de cuota/almacenamiento
    }
}

const HUD_BUBBLE_INFO = {
    hp: 'Vida: representa si completas tus hábitos marcados, para que de un vistazo sepas si ha sido una semana productiva o no.',
    mp: 'Maná: medidor de ánimo basado en checkpoints o check-ins para adaptar el ritmo del día.'
};

const MANUAL_MP_OPTIONS = ['0%', '25%', '50%', '75%', '100%'];
let ajusteManualManaActivo = false;

function mostrarInfoBurbuja(tipo) {
    const box = document.getElementById('hud-bubble-info');

    if (tipo === 'mp') {
        if (ajusteManualManaActivo) {
            ajusteManualManaActivo = false;
            if (box) box.style.display = 'none';
            hudInfoActiva = null;
            actualizarEstadoAvatarLocal('neutral');
            return;
        }

        ajusteManualManaActivo = true;
        hudInfoActiva = 'mp';
        if (box) {
            box.textContent = HUD_BUBBLE_INFO.mp;
            box.style.display = 'block';
        }

        renderGuiaUI({
            mood: 'Ajuste manual',
            speech: '¿Quieres establecer tu medidor de maná manualmente?',
            hpPercent: obtenerHpActual(),
            mpPercent: obtenerMpActual(),
            color: '#32ade6',
            frames: asciiFramesActuales,
            options: MANUAL_MP_OPTIONS
        });
        return;
    }

    ajusteManualManaActivo = false;
    if (!box) return;

    if (hudInfoActiva === tipo && box.style.display !== 'none') {
        box.style.display = 'none';
        hudInfoActiva = null;
        return;
    }

    hudInfoActiva = tipo;
    box.textContent = HUD_BUBBLE_INFO[tipo] || '';
    box.style.display = 'block';

    if (tipo === 'hp') {
        actualizarEstadoAvatarLocal('neutral');
    }
}

function ajustarManaPorRespuesta(textoChip) {
    const limpio = String(textoChip || '').toLowerCase();
    const bajaMana = /\b(descansar|cerrar|desconectar|mal|cansado|fatal|agotado|bajo|estresado|parar|respiro|sin cuerda)\b/.test(limpio);
    const subeMana = /\b(bien|genial|descansado|arriba|motivado|ok|esfuerzo|rato más|rato mas|seguir|dale|energía|energia|ahora|hoy|con cuerda)\b/.test(limpio);

    const baseMp = obtenerMpActual();
    let delta = 0;

    if (bajaMana && !subeMana) delta = -15;
    else if (subeMana && !bajaMana) delta = 12;
    else if (/\b(no|luego|mañana|pausa)\b/.test(limpio)) delta = -6;
    else if (/\b(sí|si|preparar|empezar)\b/.test(limpio)) delta = 8;

    const nextMp = clampPctSafe(baseMp + delta);
    geminiCurrentMp = nextMp;

    if (typeof state !== 'undefined') {
        state.guideMp = nextMp;
        state.updatedAt = Date.now();
        if (typeof guardarLocalSolo === 'function') guardarLocalSolo();
        else if (typeof guardarEstado === 'function') guardarEstado();
    }

    if (typeof actualizarBurbujasHUD === 'function') {
        actualizarBurbujasHUD({ hpPercent: obtenerHpActual(), mpPercent: geminiCurrentMp });
    }

    return delta;
}

function guardarCfgGemini(cfg) {
    geminiConfig = {
        apiKey: String(cfg?.apiKey || '').trim(),
        autoAsk: Boolean(cfg?.autoAsk)
    };
    localStorage.setItem(GEMINI_CFG_KEY, JSON.stringify(geminiConfig));
}

function sincronizarInputsGemini() {
    const keyInput = document.getElementById('gemini-key-input');
    if (keyInput && document.activeElement !== keyInput) {
        keyInput.value = geminiConfig.apiKey;
    }
}

function toggleGeminiSettings() {
    const box = document.getElementById('gemini-settings-box');
    if (!box) return;
    box.classList.toggle('open');
    if (box.classList.contains('open')) sincronizarInputsGemini();
}

function guardarGeminiConfig() {
    const keyInput = document.getElementById('gemini-key-input');
    guardarCfgGemini({
        apiKey: keyInput ? keyInput.value : geminiConfig.apiKey,
        autoAsk: true
    });
    renderGuiaUI({
        mood: 'Listo',
        speech: geminiConfig.apiKey
            ? 'Clave BYOK guardada en este dispositivo.'
            : 'Sin clave BYOK: usando motor local enriquecido.',
        mpPercent: obtenerMpActual(),
        frames: asciiFramesActuales,
        options: []
    });
}

function iniciarAnimacionAscii(frames) {
    const limpios = Array.isArray(frames) && frames.length > 0
        ? frames.slice(0, 4).map(f => String(f).slice(0, 80))
        : ['  ( •_• )\n  /| |\\'];

    asciiFramesActuales = limpios;
    asciiFrameIdx = 0;

    if (asciiTimer) {
        clearInterval(asciiTimer);
        asciiTimer = null;
    }

    const pintarFrame = () => {
        const box = document.getElementById('guide-sprite-box');
        if (!box) return;
        const frame = asciiFramesActuales[asciiFrameIdx % asciiFramesActuales.length];
        asciiFrameIdx += 1;

        box.innerHTML = '';
        const pre = document.createElement('div');
        pre.className = 'guide-fallback-face';
        pre.style.whiteSpace = 'pre';
        pre.style.fontFamily = 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
        pre.style.fontSize = '0.68rem';
        pre.style.lineHeight = '1.05';
        pre.textContent = frame;
        box.appendChild(pre);
    };

    pintarFrame();
    if (asciiFramesActuales.length > 1 && document.visibilityState === 'visible') {
        asciiTimer = setInterval(pintarFrame, 450);
    }
}

function esperarConAnimacionPensando(ms, signal, mensaje = 'Pensando el siguiente paso...') {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) {
            reject(signal.reason || new DOMException('Aborted', 'AbortError'));
            return;
        }

        renderGuiaUI({
            mood: 'Pensando',
            speech: mensaje,
            hpPercent: obtenerHpActual(),
            mpPercent: obtenerMpActual(),
            color: '#f5b942',
            frames: ['  ( •_•)\n  . . .', '  ( •_•.)\n  . . .'],
            options: ['Cancelar']
        });

        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', onAbort);
            resolve();
        }, Math.max(0, ms));

        const onAbort = () => {
            clearTimeout(timer);
            reject(signal.reason || new DOMException('Aborted', 'AbortError'));
        };

        signal?.addEventListener('abort', onAbort, { once: true });
    });
}

function calcularSaludHabitosHoy() {
    if (typeof state === 'undefined' || !Array.isArray(state.habits)) return 100;
    const hoyKey = typeof obtenerDiaHoyKey === 'function' ? obtenerDiaHoyKey() : 'lunes';
    const hoyHabits = state.habits.filter(h => h.dia === hoyKey);
    if (hoyHabits.length === 0) return 100;
    return Math.min(100, hoyHabits.length * 25);
}

function renderSliderOpciones(options) {
    const slider = document.getElementById('guide-response-slider');
    if (!slider) return;
    slider.innerHTML = '';

    const lista = Array.isArray(options)
        ? options.map(o => String(o).trim()).filter(Boolean).slice(0, 4)
        : [];

    if (lista.length === 0) {
        slider.style.display = 'none';
        return;
    }

    slider.style.display = 'flex';
    lista.forEach(texto => {
        const chip = document.createElement('button');
        chip.type = 'button';
        chip.className = 'guide-option-chip';
        chip.textContent = texto.slice(0, 32);
        chip.onclick = () => responderGuiaConChip(chip.textContent);
        slider.appendChild(chip);
    });
}

function registrarFraseDicha(speech) {
    const limpio = String(speech || '').trim();
    if (!limpio) return;
    try {
        const prev = JSON.parse(localStorage.getItem(GEMINI_SPEECH_HIST_KEY) || '[]');
        const lista = Array.isArray(prev) ? prev : [];
        const next = [...lista.filter(x => x !== limpio), limpio].slice(-5);
        localStorage.setItem(GEMINI_SPEECH_HIST_KEY, JSON.stringify(next));
    } catch {
        // Ignorar errores de almacenamiento
    }
}

function leerFrasesDichas() {
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_SPEECH_HIST_KEY) || '[]');
        return Array.isArray(raw) ? raw.slice(-5) : [];
    } catch {
        return [];
    }
}

function extraerTemasVetados(speeches = []) {
    const texto = speeches.join(' ').toLowerCase();
    const vetados = [];
    if (/\b(colada|lavadora|ropa|tender)\b/.test(texto)) vetados.push('hacer la colada / lavadora');
    if (/\b(ruido|vecinos|noche|madrugada)\b/.test(texto)) vetados.push('ruido nocturno');
    if (/\b(entrenar|entreno|gym|pesas)\b/.test(texto)) vetados.push('horario de entrenamiento');
    return vetados;
}

function elegirSiguienteTema(topicOverride = '') {
    if (TOPIC_ROTATION.includes(topicOverride)) {
        geminiTopicIdx = (TOPIC_ROTATION.indexOf(topicOverride) + 1) % TOPIC_ROTATION.length;
        return topicOverride;
    }
    const tema = TOPIC_ROTATION[geminiTopicIdx % TOPIC_ROTATION.length];
    geminiTopicIdx += 1;
    return tema;
}

function renderGuiaUI({ mood, speech, hpPercent, mpPercent, frames, options, color }) {
    const badge = document.getElementById('guide-mood-badge');
    const speechEl = document.getElementById('guide-speech-text');
    const frameBox = document.getElementById('guide-sprite-box');

    if (badge && mood) badge.textContent = mood;
    if (speechEl && speech) {
        speechEl.textContent = speech;
        if (mood !== 'Pensando' && mood !== 'Error IA') registrarFraseDicha(speech);
    }
    if (frameBox && color) frameBox.style.setProperty('--guide-color', color);

    if (typeof mpPercent === 'number' && !Number.isNaN(mpPercent)) {
        geminiCurrentMp = Math.max(0, Math.min(100, Math.round(mpPercent)));
    }

    iniciarAnimacionAscii(frames);
    renderSliderOpciones(options);

    if (typeof actualizarBurbujasHUD === 'function') {
        actualizarBurbujasHUD({
            hpPercent: typeof hpPercent === 'number' && !Number.isNaN(hpPercent) ? hpPercent : obtenerHpActual(),
            mpPercent: geminiCurrentMp
        });
    }
}

function obtenerFechaHoyLocalSegura() {
    if (typeof obtenerFechaLocalKey === 'function') return obtenerFechaLocalKey();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function analizarHistorialHabitos(habits, actividadReciente = []) {
    const hoyFecha = obtenerFechaHoyLocalSegura();
    const completedToday = new Set();
    const droppedToday = new Set();
    const recentHistory = [];
    const habitsHistorySummary = [];

    const lista = Array.isArray(habits) ? habits : [];
    lista.forEach(h => {
        const log = Array.isArray(h.guideLog) ? h.guideLog : [];
        let okCount = 0;
        let failCount = 0;
        let lastDate = null;
        let lastDelta = 0;

        log.slice(-5).forEach(entry => {
            if (typeof entry === 'string') {
                recentHistory.push(`${h.nombre}: ${entry}`);
                return;
            }
            if (!entry || typeof entry !== 'object') return;
            const delta = Number(entry.delta) || 0;
            const fecha = entry.date || null;
            if (delta > 0) okCount += 1;
            else if (delta < 0) failCount += 1;
            lastDate = fecha || lastDate;
            lastDelta = delta;

            if (fecha === hoyFecha) {
                if (delta > 0) completedToday.add(h.nombre);
                else if (delta < 0) droppedToday.add(h.nombre);
            }
            recentHistory.push(`${h.nombre} (${h.dia}, ${delta > 0 ? 'cumplido' : delta < 0 ? 'fallado' : 'nota'}${fecha ? ` ${fecha}` : ''})`);
        });

        if (okCount > 0 || failCount > 0 || lastDate) {
            habitsHistorySummary.push({
                name: h.nombre,
                day: h.dia,
                ok: okCount,
                fail: failCount,
                lastDate,
                lastStatus: lastDelta > 0 ? 'cumplido' : lastDelta < 0 ? 'fallado' : 'sin_marcar'
            });
        }
    });

    actividadReciente.filter(a => a.date === hoyFecha && a.tipo === 'habito_ok' && a.detalle).forEach(a => completedToday.add(a.detalle));
    actividadReciente.filter(a => a.date === hoyFecha && a.tipo === 'habito_fallo' && a.detalle).forEach(a => droppedToday.add(a.detalle));

    const completedTasksToday = actividadReciente
        .filter(a => a.date === hoyFecha && a.tipo === 'tarea_ok' && a.detalle)
        .map(a => a.detalle)
        .slice(-4);

    return {
        completedTodaySample: Array.from(completedToday).slice(-6),
        droppedTodaySample: Array.from(droppedToday).slice(-6),
        completedTasksToday,
        recentHistory: recentHistory.slice(-12),
        habitsHistorySummary: habitsHistorySummary.slice(-8)
    };
}

function clasificarNivel(pct, bajo = 30, alto = 75) {
    if (pct <= bajo) return 'agotado_o_bajo';
    if (pct >= alto) return 'alto';
    return 'medio';
}

function resumirHitosContexto() {
    if (typeof state === 'undefined' || !Array.isArray(state.milestones) || state.milestones.length === 0) {
        return { todayMilestones: [], upcomingMilestones: [], weekMilestones: [] };
    }
    const hoy = new Date();
    const hoyKey = typeof formatFechaKey === 'function' ? formatFechaKey(hoy) : '';
    const manana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
    const mananaKey = typeof formatFechaKey === 'function' ? formatFechaKey(manana) : '';

    const todayMilestones = [];
    const upcomingMilestones = [];
    const weekMilestones = [];

    for (let offset = 0; offset <= 7; offset += 1) {
        const fecha = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + offset);
        const key = typeof formatFechaKey === 'function' ? formatFechaKey(fecha) : '';
        state.milestones.forEach(ms => {
            if (!ms || !ms.nombre) return;
            const aplica = typeof hitoAplicaEnFecha === 'function' ? hitoAplicaEnFecha(ms, fecha) : ms.fecha === key;
            if (!aplica) return;
            if (offset === 0 && !todayMilestones.includes(ms.nombre)) todayMilestones.push(ms.nombre);
            else if (offset === 1 && !upcomingMilestones.includes(ms.nombre)) upcomingMilestones.push(ms.nombre);
            const etiqueta = offset === 0 ? 'hoy' : offset === 1 ? 'mañana' : `en ${offset}d`;
            const item = `${ms.nombre} (${etiqueta})`;
            if (!weekMilestones.includes(item)) weekMilestones.push(item);
        });
    }

    return {
        todayMilestones: todayMilestones.slice(0, 3),
        upcomingMilestones: upcomingMilestones.slice(0, 3),
        weekMilestones: weekMilestones.slice(0, 5)
    };
}

function resumirTiendaContexto(saldo) {
    if (typeof state === 'undefined' || !Array.isArray(state.products) || state.products.length === 0) {
        return { affordableRewards: [], closestReward: null };
    }
    const affordable = state.products.filter(p => (Number(p.coste) || 0) <= saldo).map(p => p.nombre);
    const pending = state.products
        .filter(p => (Number(p.coste) || 0) > saldo)
        .sort((a, b) => (Number(a.coste) || 0) - (Number(b.coste) || 0));

    return {
        affordableRewards: affordable.slice(0, 2),
        closestReward: pending[0]?.nombre || null
    };
}

function construirContextoApp(userPrompt = '', extra = {}) {
    const hoyKey = typeof obtenerDiaHoyKey === 'function' ? obtenerDiaHoyKey() : 'lunes';
    const allHabits = typeof state !== 'undefined' && Array.isArray(state.habits) ? state.habits : [];
    const habitsHoy = allHabits.filter(h => h.dia === hoyKey);

    const cargaSemanal = {};
    const dias = typeof DIAS_SEMANA !== 'undefined'
        ? DIAS_SEMANA.map(d => d.key)
        : ['lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado', 'domingo'];
    dias.forEach(k => { cargaSemanal[k] = allHabits.filter(h => h.dia === k).length; });

    const allTasks = typeof state !== 'undefined' && Array.isArray(state.tasks) ? state.tasks : [];
    const topRewardTasks = obtenerTareasPorRecompensa(allTasks);
    const saldo = typeof state !== 'undefined' ? Number(state.coreBalance) || 0 : 0;
    const tope = typeof state !== 'undefined' ? Number(state.maxCore) || 250 : 250;
    const ratioMeta = tope > 0 ? Math.round((saldo / tope) * 100) : 0;

    const lifeHp = obtenerHpActual();
    const energyMood = obtenerMpActual();
    const actividadReciente = leerPulsoActividad();
    const historial = analizarHistorialHabitos(allHabits, actividadReciente);
    const hitosCtx = resumirHitosContexto();
    const tiendaCtx = resumirTiendaContexto(saldo);
    const cp = leerEstadoCheckpoint();

    const completedSet = new Set(historial.completedTodaySample);
    const pendingHabitsToday = habitsHoy.map(h => h.nombre).filter(nombre => !completedSet.has(nombre)).slice(0, 6);

    const exitosHoy = historial.completedTodaySample.length + historial.completedTasksToday.length;
    const fallosHoy = historial.droppedTodaySample.length;
    const ultimoFallo = historial.droppedTodaySample[historial.droppedTodaySample.length - 1] || null;
    const recentSpeeches = leerFrasesDichas();

    let ritmoHoy = 'ligero';
    if (habitsHoy.length >= 8) ritmoHoy = 'saturado_pedir_descanso';
    else if (habitsHoy.length >= 4) ritmoHoy = 'cargado';

    return {
        day: hoyKey,
        hour: new Date().getHours(),
        charlarMode: extra.charlarMode || 'casual_advice',
        nearbyHolidays: obtenerFestivosCercanos(),
        checkpoint: {
            slot: cp.slot,
            needsMoodCheck: Boolean(extra.needsMoodCheck),
            inFollowUp: Boolean(extra.inFollowUp),
            lastMoodAnswer: cp.lastMoodAnswer
        },
        topicFocus: extra.topicFocus || 'casual',
        forbiddenTopics: extraerTemasVetados(recentSpeeches),
        ritmoHoy,
        prioridadHoy: pendingHabitsToday[0] || habitsHoy[0]?.nombre || null,
        pendingHabitsToday,
        habitsTodayCount: habitsHoy.length,
        hasCompletedToday: exitosHoy > 0,
        completedTodaySample: historial.completedTodaySample,
        completedTasksToday: historial.completedTasksToday,
        habitsHistorySummary: historial.habitsHistorySummary,
        cargaSemanal,
        recentHistory: historial.recentHistory.length > 0
            ? historial.recentHistory
            : actividadReciente.map(a => `${a.tipo}: ${a.detalle} (${a.at})`),
        activitySummary: {
            recentCompletions: exitosHoy,
            recentDrops: fallosHoy,
            lastDropDetail: ultimoFallo,
            localDeltaSinceSync: typeof state !== 'undefined' ? Number(state.localCoreDelta) || 0 : 0
        },
        milestonesToday: hitosCtx.todayMilestones,
        milestonesTomorrow: hitosCtx.upcomingMilestones,
        weekMilestones: hitosCtx.weekMilestones,
        affordableRewards: tiendaCtx.affordableRewards,
        closestReward: tiendaCtx.closestReward,
        pendingTasksCount: allTasks.length,
        topRewardTasks,
        pendingTasksSample: topRewardTasks.map(t => t.nombre),
        recentSpeeches,
        chatTurn: Number(extra.chatTurn) || 0,
        lifeHp,
        lifeState: clasificarNivel(lifeHp, 30, 75),
        energyMood,
        moodState: clasificarNivel(energyMood, 25, 75),
        coinsBalance: saldo,
        progressBand: ratioMeta >= 80 ? 'cerca_de_meta' : ratioMeta >= 35 ? 'en_marcha' : 'empezando',
        userReply: userPrompt,
        mode: extra.mode || 'open',
        allowQuestions: Boolean(extra.allowQuestions),
        mpDeltaApplied: Number(extra.mpDeltaApplied) || 0
    };
}

function leerHistorialLocalCoach() {
    try {
        const raw = JSON.parse(localStorage.getItem(LOCAL_COACH_HIST_KEY) || '[]');
        return Array.isArray(raw) ? raw : [];
    } catch {
        return [];
    }
}

function registrarFirmaLocalCoach(firma) {
    try {
        const prev = leerHistorialLocalCoach();
        const next = [...prev.filter(x => x !== firma), firma].slice(-6);
        localStorage.setItem(LOCAL_COACH_HIST_KEY, JSON.stringify(next));
    } catch {
        // Ignorar errores de cuota
    }
}

function elegirVarianteAntiRepeticion(candidatos, prefijo) {
    const usadas = new Set(leerHistorialLocalCoach());
    const libres = candidatos.filter(txt => !usadas.has(`${prefijo}:${txt}`));
    const pool = libres.length > 0 ? libres : candidatos;
    const elegido = pool[Math.floor(Math.random() * pool.length)];
    registrarFirmaLocalCoach(`${prefijo}:${elegido}`);
    return elegido;
}

function seleccionarEstadoAsciiLocal(evento, ctx) {
    if (evento === 'positive') return ctx.affordableRewards.length > 0 ? ASCII_EMOTION_STATES.botin : ASCII_EMOTION_STATES.impulso;
    if (evento === 'negative') return ctx.activitySummary.recentDrops >= 2 ? ASCII_EMOTION_STATES.fatiga : ASCII_EMOTION_STATES.calma;
    if (ctx.moodState === 'agotado_o_bajo') return ASCII_EMOTION_STATES.fatiga;
    if (ctx.milestonesToday.length > 0) return ASCII_EMOTION_STATES.alerta_hito;
    if (ctx.hour >= 22 || ctx.hour < 6) return ASCII_EMOTION_STATES.nocturno;
    if (ctx.affordableRewards.length > 0) return ASCII_EMOTION_STATES.botin;
    if (ctx.activitySummary.recentCompletions >= 3 && ctx.lifeState === 'alto') return ASCII_EMOTION_STATES.orgullo;
    return ASCII_EMOTION_STATES.foco;
}

function construirConsejoUtilTarea(tarea = '') {
    const t = String(tarea || '').toLowerCase();
    if (/jard[ií]n|poda|hojas|terraza|patio|limpiar/.test(t)) {
        return 'Para limpiar el jardín hacen falta buenas herramientas, ropa adecuada y gafas y guantes de protección, mejor con luz natural.';
    }
    if (/entren|gym|pesas|correr|estir/.test(t)) {
        return 'Conviene estirar bien antes, ventilar el sitio y tener agua a mano.';
    }
    if (/compra|recado|farmacia|banco/.test(t)) {
        return 'Lleva la lista cerrada y agrupa el trayecto para no gastar energía extra.';
    }
    return 'Prepara lo mínimo sobre la mesa y haz un bloque corto sin abrir frentes nuevos.';
}

function respuestaLocalFallback(evento = 'neutral', userPrompt = '', allowQuestions = false, topicFocus = 'casual', extra = {}) {
    const ctx = construirContextoApp(userPrompt, { allowQuestions, topicFocus, ...extra });
    const mpActual = obtenerMpActual();
    const hpActual = obtenerHpActual();
    const estadoAscii = seleccionarEstadoAsciiLocal(evento, ctx);
    const cp = leerEstadoCheckpoint();
    const charlarMode = extra.charlarMode || 'casual_advice';

    if (extra.needsMoodCheck || charlarMode === 'checkpoint') {
        const saludo = cp.slot === 'cp1'
            ? 'Buenos días. ¿Cómo estás al arrancar hoy, con cuerda o algo cansado?'
            : cp.slot === 'cp2'
                ? 'Checkpoint de mediodía: ¿cómo va esa batería antes de seguir?'
                : cp.slot === 'cp3'
                    ? 'A media tarde: ¿cómo sientes el cuerpo y la cabeza ahora mismo?'
                    : 'Cierre del día: ¿cómo terminas hoy, agotado o tranquilo?';
        return {
            mood: `Check-in ${cp.slot.toUpperCase()}`,
            speech: saludo,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: estadoAscii.color,
            frames: estadoAscii.frames,
            options: cp.slot === 'cp4' ? ['Agotado', 'Tranquilo', 'Con cuerda'] : ['Cansado', 'Normal', 'Con energía']
        };
    }

    if (charlarMode === 'menu') {
        return {
            mood: 'Menú',
            speech: '¿Qué te gustaría revisar ahora mismo?',
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: '#4da6ff',
            frames: estadoAscii.frames,
            options: ['Hábitos', 'Tareas', 'Calendario']
        };
    }

    if (charlarMode === 'day_facts') {
        const festivoTxt = ctx.nearbyHolidays.length > 0
            ? `Festivo cercano: ${ctx.nearbyHolidays.map(f => `${f.nombre} (${f.etiqueta})`).join(' y ')}. `
            : '';
        const curiosidad = elegirVarianteAntiRepeticion(CURIOSIDADES_DIA, 'curiosidad');
        return {
            mood: 'Radar día',
            speech: `${festivoTxt}Dato curioso: ${curiosidad}`,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: '#f5b942',
            frames: estadoAscii.frames,
            options: ['Otra curiosidad', 'Ver calendario', 'Cerrar']
        };
    }

    if (userPrompt && extra.mode === 'checkpoint_followup') {
        const base = ctx.energyMood <= 35 ? 'Bajamos revoluciones por hoy. ' : 'Perfecto, ajustamos el pulso. ';
        const hito = ctx.weekMilestones[0] ? `Esta semana tienes ${ctx.weekMilestones[0]}. ` : '';
        const topTask = ctx.topRewardTasks[0];
        const tareaTxt = topTask
            ? `Veo que tienes una tarea (${topTask.nombre}) que te sumará ${topTask.recompensa || 5} monedas. ${construirConsejoUtilTarea(topTask.nombre)}`
            : 'Sin prisa: un paso corto y listo.';
        return {
            mood: estadoAscii.mood,
            speech: `${base}${hito}${tareaTxt}`.trim(),
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: estadoAscii.color,
            frames: estadoAscii.frames,
            options: []
        };
    }

    if (topicFocus === 'calendar') {
        const listaHitos = ctx.weekMilestones.length > 0 ? ctx.weekMilestones.join(', ') : 'sin hitos marcados esta semana';
        return {
            mood: 'Calendario',
            speech: `En el radar semanal: ${listaHitos}. Mejor repartir preparación que correr el último día.`,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: '#4da6ff',
            frames: estadoAscii.frames,
            options: []
        };
    }

    if (topicFocus === 'habits') {
        const hab = ctx.prioridadHoy || 'tu rutina base';
        return {
            mood: 'Hábitos',
            speech: `Para ${hab}, calienta un par de minutos y elige un hueco donde no vayas a contrarreloj.`,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: '#30d158',
            frames: estadoAscii.frames,
            options: []
        };
    }

    const topTask = ctx.topRewardTasks[0];
    const speech = topTask
        ? `Veo que tienes una tarea (${topTask.nombre}) que te sumará ${topTask.recompensa || 5} monedas a tus recompensas. ${construirConsejoUtilTarea(topTask.nombre)}`
        : '¿Café, agua o un estiramiento corto antes de mover ficha?';

    return {
        mood: estadoAscii.mood,
        speech,
        hpPercent: hpActual,
        mpPercent: mpActual,
        color: estadoAscii.color,
        frames: estadoAscii.frames,
        options: []
    };
}

function obtenerHpActual() {
    return typeof state !== 'undefined' && typeof state.guideHp === 'number'
        ? clampPctSafe(state.guideHp)
        : calcularSaludHabitosHoy();
}

function obtenerMpActual() {
    return typeof state !== 'undefined' && typeof state.guideMp === 'number'
        ? clampPctSafe(state.guideMp)
        : geminiCurrentMp;
}

function construirPromptSistemaAscii(allowQuestions, topicFocus = 'casual', extra = {}) {
    const charlarMode = extra.charlarMode || 'casual_advice';
    const instruccionModo = {
        menu: 'MODO MENÚ: pregunta de forma breve qué quiere revisar el usuario y devuelve exactamente las opciones ["Hábitos", "Tareas", "Calendario"].',
        day_facts: 'MODO DÍA: comparte un festivo cercano de "nearbyHolidays" si aplica y una curiosidad breve y real.',
        checkpoint: 'MODO CHECKPOINT: pregunta cómo está hoy para calibrar el maná y devuelve 3 chips de ánimo ("Cansado", "Normal", "Con energía").',
        casual_advice: 'MODO CONSEJO/CHARLA: prioriza "topRewardTasks" (nunca las primeras sin ordenar). Comenta monedas si > 0 y da un consejo práctico (herramientas, ropa, gafas/guantes, luz natural o estiramientos).'
    }[charlarMode] || 'Conversación amistosa.';

    const reglaPreguntas = allowQuestions
        ? 'Puedes incluir una pregunta corta si encaja; si "isQuestion" es true, devuelve 2-3 "options" breves (máx. 24 chars).'
        : 'NO hagas preguntas ni uses signos de interrogación. Devuelve "isQuestion": false y "options": [].';

    return [
        'Roleplay: buen amigo y compañero de escritorio cozy para SchedulerR1. Tono sosegado, didáctico y sin cringe.',
        instruccionModo,
        'PROHIBICIÓN: NO menciones "forbiddenTopics" (colada, lavadora, ruido nocturno).',
        'ANTI-REPETICIÓN: NO repitas ni parafrasees "recentSpeeches".',
        reglaPreguntas,
        'Devuelve ÚNICAMENTE un JSON válido (sin markdown):',
        '{"mood":"1-2 palabras","speech":"texto corto","isQuestion":false,"asciiFrames":["frame1","frame2"],"options":[]}'
    ].join('\n');
}

function construirPayloadModelo(modelo, systemPrompt, userContextJson) {
    const esGemma = /^gemma-/i.test(modelo);
    if (esGemma) {
        return {
            contents: [{ role: 'user', parts: [{ text: `[SISTEMA]\n${systemPrompt}\n\n[CONTEXTO]\n${userContextJson}` }] }],
            generationConfig: { temperature: 0.85, maxOutputTokens: 380 }
        };
    }
    return {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: [{ role: 'user', parts: [{ text: userContextJson }] }],
        generationConfig: { temperature: 0.85, maxOutputTokens: 380, responseMimeType: 'application/json' }
    };
}

const clampPctSafe = (v) =>
    typeof clampPct === 'function' ? clampPct(v) : Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

function extraerTextoGemini(data) {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    const visiblePart = parts.find(p => typeof p?.text === 'string' && !p.thought);
    return (visiblePart || parts[0])?.text || '';
}

function parsearJsonSeguro(rawText) {
    const limpio = String(rawText || '').replace(/^\uFEFF/, '').replace(/```(?:json)?\s*/gi, '').replace(/```/g, '').trim();
    const inicio = limpio.indexOf('{');
    const candidato = inicio >= 0 ? limpio.slice(inicio, limpio.lastIndexOf('}') + 1).replace(/,\s*([}\]])/g, '$1') : limpio;
    try {
        return JSON.parse(candidato);
    } catch {
        const speechMatch = limpio.match(/"speech"\s*:\s*"([\s\S]*?)"\s*(?:,|})/);
        if (speechMatch) {
            return { mood: 'En foco', speech: speechMatch[1].replace(/\\n/g, '\n'), isQuestion: false, asciiFrames: asciiFramesActuales, options: [] };
        }
        throw new Error('JSON inválido en respuesta del modelo');
    }
}

function leerCacheRespuesta(contextKey) {
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_CACHE_KEY));
        if (!raw || raw.key !== contextKey) return null;
        if (Date.now() - Number(raw.ts || 0) > GEMINI_CACHE_TTL_MS) return null;
        return raw.data || null;
    } catch {
        return null;
    }
}

function guardarCacheRespuesta(contextKey, data) {
    try {
        localStorage.setItem(GEMINI_CACHE_KEY, JSON.stringify({ key: contextKey, ts: Date.now(), data }));
    } catch {
        // Ignorar errores de cuota
    }
}

async function consultarModeloAIStudio(modelo, systemPrompt, userContextJson, parentSignal) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelo)}:generateContent?key=${encodeURIComponent(geminiConfig.apiKey)}`;
    const payload = construirPayloadModelo(modelo, systemPrompt, userContextJson);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error('timeout')), MODEL_TIMEOUT_MS);
    const onAbort = () => controller.abort(parentSignal.reason);
    parentSignal.addEventListener('abort', onAbort, { once: true });

    try {
        const resp = await fetch(endpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
            signal: controller.signal
        });
        if (!resp.ok) {
            const err = new Error(`[${modelo}] HTTP ${resp.status}`);
            err.status = resp.status;
            throw err;
        }
        const data = await resp.json();
        const rawText = extraerTextoGemini(data);
        if (!rawText) throw new Error(`[${modelo}] Respuesta vacía`);
        return parsearJsonSeguro(rawText);
    } finally {
        clearTimeout(timer);
        parentSignal.removeEventListener('abort', onAbort);
    }
}

function cancelarConsultaGemini() {
    if (geminiAbortController) {
        geminiAbortController.abort();
        geminiAbortController = null;
    }
    geminiBusy = false;
    const askBtn = document.getElementById('gemini-ask-btn');
    if (askBtn) askBtn.disabled = false;
    actualizarEstadoAvatarLocal('neutral');
}

async function pedirFeedbackGemini(esAutomatica = false, userPrompt = '', extra = {}) {
    if (geminiBusy) return;

    const tieneApiKey = Boolean(geminiConfig.apiKey);
    const cp = leerEstadoCheckpoint();
    const esClicCharla = !esAutomatica && !userPrompt;
    const charlarMode = esClicCharla ? elegirSiguienteModoCharlar(extra.charlarMode || '') : (extra.charlarMode || 'casual_advice');
    const needsMoodCheck = charlarMode === 'checkpoint' && !cp.completedSlots.includes(cp.slot);
    const esFollowUp = extra.mode === 'checkpoint_followup';
    const allowQuestions = needsMoodCheck || charlarMode === 'menu' || charlarMode === 'day_facts' || (!esFollowUp && obtenerRestanteBloqueoPreguntasMs() === 0);
    const topicFocus = elegirSiguienteTema(extra.topicFocus || '');

    if (esAutomatica) {
        if (!geminiConfig.autoAsk || !tieneApiKey) {
            actualizarEstadoAvatarLocal('neutral', userPrompt);
            return;
        }
        const ultimoAuto = Number(localStorage.getItem(GEMINI_AUTO_TS_KEY) || 0);
        if (Date.now() - ultimoAuto < GEMINI_AUTO_INTERVAL_MS) {
            actualizarEstadoAvatarLocal('neutral', userPrompt);
            return;
        }
    }

    geminiBusy = true;
    geminiAbortController = new AbortController();
    const askBtn = document.getElementById('gemini-ask-btn');
    if (askBtn) askBtn.disabled = true;

    try {
        if (esClicCharla) geminiChatTurn += 1;

        if (!esAutomatica) {
            const ahora = Date.now();
            const cooldownMs = tieneApiKey ? GEMINI_CLICK_COOLDOWN_WITH_KEY_MS : GEMINI_CLICK_COOLDOWN_NO_KEY_MS;
            const restante = cooldownMs - (ahora - geminiLastClickAt);
            geminiLastClickAt = ahora;
            const esperaMs = restante > 0 ? restante : (tieneApiKey ? 0 : LOCAL_THINK_DELAY_MS);
            if (esperaMs > 0) {
                await esperarConAnimacionPensando(esperaMs, geminiAbortController.signal);
            }
        }

        const extraCtx = {
            mode: extra.mode || charlarMode,
            charlarMode,
            allowQuestions,
            topicFocus,
            needsMoodCheck,
            inFollowUp: esFollowUp,
            mpDeltaApplied: extra.mpDeltaApplied || 0,
            chatTurn: geminiChatTurn
        };

        if (!tieneApiKey || obtenerRestanteBloqueoCuotaMs() > 0) {
            if (!esAutomatica) {
                const fbLocal = respuestaLocalFallback('neutral', userPrompt, allowQuestions, topicFocus, extraCtx);
                renderGuiaUI(fbLocal);
            }
            return;
        }

        const systemPrompt = construirPromptSistemaAscii(allowQuestions, topicFocus, extraCtx);
        const contexto = construirContextoApp(userPrompt, extraCtx);
        const userContextJson = JSON.stringify(contexto);
        const cacheKey = `${charlarMode}|${topicFocus}|turn:${geminiChatTurn}|${obtenerFechaHoyLocalSegura()}|${obtenerMpActual()}`;

        if (esAutomatica) {
            const cached = leerCacheRespuesta(cacheKey);
            if (cached) {
                renderGuiaUI({
                    mood: cached.mood || 'Consejo',
                    speech: cached.speech,
                    hpPercent: obtenerHpActual(),
                    mpPercent: obtenerMpActual(),
                    color: '#4da6ff',
                    frames: Array.isArray(cached.asciiFrames) ? cached.asciiFrames : asciiFramesActuales,
                    options: []
                });
                return;
            }
        }

        const modeloPrevio = localStorage.getItem(GEMINI_WORKING_MODEL_KEY);
        const ordenModelos = modeloPrevio
            ? [modeloPrevio, ...GEMINI_MODELS_CASCADE.filter(m => m !== modeloPrevio)]
            : GEMINI_MODELS_CASCADE;

        let parsed = null;
        let ultimoError = null;

        for (const modelo of ordenModelos) {
            try {
                parsed = await consultarModeloAIStudio(modelo, systemPrompt, userContextJson, geminiAbortController.signal);
                localStorage.setItem(GEMINI_WORKING_MODEL_KEY, modelo);
                break;
            } catch (err) {
                if (err?.name === 'AbortError' && geminiAbortController?.signal.aborted && !err.message?.includes('timeout')) throw err;
                ultimoError = err;
                if (err.status === 429 || err.status === 402) {
                    activarBloqueoCuota(GEMINI_QUOTA_COOLDOWN_MS);
                    break;
                }
            }
        }

        if (!parsed) throw ultimoError || new Error('Sin respuesta');
        if (esAutomatica) localStorage.setItem(GEMINI_AUTO_TS_KEY, String(Date.now()));

        const speech = parsed.speech || 'Listo para el siguiente paso.';
        const optionsLimpias = charlarMode === 'menu'
            ? ['Hábitos', 'Tareas', 'Calendario']
            : (Array.isArray(parsed.options) ? parsed.options.map(o => String(o).trim()).filter(Boolean).slice(0, 4) : []);

        guardarCacheRespuesta(cacheKey, {
            mood: parsed.mood || 'En foco',
            speech,
            asciiFrames: Array.isArray(parsed.asciiFrames) ? parsed.asciiFrames : asciiFramesActuales,
            options: optionsLimpias
        });

        renderGuiaUI({
            mood: parsed.mood || 'En foco',
            speech,
            hpPercent: obtenerHpActual(),
            mpPercent: obtenerMpActual(),
            color: '#4da6ff',
            frames: Array.isArray(parsed.asciiFrames) ? parsed.asciiFrames : asciiFramesActuales,
            options: optionsLimpias
        });
    } catch (err) {
        if (err?.name === 'AbortError') return;
        const fb = respuestaLocalFallback('neutral', userPrompt, allowQuestions, topicFocus, { charlarMode });
        renderGuiaUI({ ...fb, mood: 'Local', speech: `${fb.speech}` });
    } finally {
        geminiAbortController = null;
        geminiBusy = false;
        if (askBtn) askBtn.disabled = false;
    }
}

function responderGuiaConChip(textoChip) {
    if (textoChip === 'Cancelar') {
        cancelarConsultaGemini();
        return;
    }

    const matchPct = String(textoChip || '').trim().match(/^(0|25|50|75|100)%$/);
    if (matchPct) {
        const nuevoMp = clampPctSafe(Number(matchPct[1]));
        ajusteManualManaActivo = false;
        geminiCurrentMp = nuevoMp;
        if (typeof state !== 'undefined') {
            state.guideMp = nuevoMp;
            state.updatedAt = Date.now();
            if (typeof guardarEstado === 'function') guardarEstado();
            else if (typeof guardarLocalSolo === 'function') guardarLocalSolo();
        }
        const box = document.getElementById('hud-bubble-info');
        if (box) box.style.display = 'none';
        hudInfoActiva = null;
        renderGuiaUI({
            mood: 'Ajustado',
            speech: `Maná ajustado al ${nuevoMp}%.`,
            hpPercent: obtenerHpActual(),
            mpPercent: nuevoMp,
            color: '#32ade6',
            frames: asciiFramesActuales,
            options: []
        });
        return;
    }

    const limpio = String(textoChip || '').trim().toLowerCase();
    if (limpio === 'hábitos' || limpio === 'habitos') {
        pedirFeedbackGemini(false, textoChip, { charlarMode: 'casual_advice', topicFocus: 'habits' });
        return;
    }
    if (limpio === 'tareas') {
        pedirFeedbackGemini(false, textoChip, { charlarMode: 'casual_advice', topicFocus: 'tasks' });
        return;
    }
    if (limpio === 'calendario' || limpio === 'ver calendario') {
        pedirFeedbackGemini(false, textoChip, { charlarMode: 'casual_advice', topicFocus: 'calendar' });
        return;
    }
    if (limpio === 'otra curiosidad') {
        pedirFeedbackGemini(false, textoChip, { charlarMode: 'day_facts' });
        return;
    }

    const cp = leerEstadoCheckpoint();
    const delta = ajustarManaPorRespuesta(textoChip);
    const esRespuestaCheckpoint = !cp.completedSlots.includes(cp.slot) &&
        /\b(cansado|agotado|normal|tranquilo|con energía|con energia|con cuerda|bien|mal)\b/i.test(limpio);

    if (esRespuestaCheckpoint) {
        guardarEstadoCheckpoint({
            ...cp,
            completedSlots: [...cp.completedSlots, cp.slot],
            pendingFollowUpSlot: cp.slot,
            lastMoodAnswer: textoChip
        });
        pedirFeedbackGemini(false, textoChip, {
            mode: 'checkpoint_followup',
            charlarMode: 'casual_advice',
            mpDeltaApplied: delta
        });
        return;
    }

    activarBloqueoPreguntas(GEMINI_QUESTION_COOLDOWN_MS);
    pedirFeedbackGemini(false, textoChip, { mode: 'conclusion_after_reply', mpDeltaApplied: delta });
}

function registrarPulsoActividad(tipo, detalle = '') {
    try {
        const prev = JSON.parse(localStorage.getItem(GEMINI_ACTIVITY_LOG_KEY) || '[]');
        const lista = Array.isArray(prev) ? prev : [];
        lista.push({
            tipo,
            detalle: String(detalle || '').slice(0, 60),
            date: obtenerFechaHoyLocalSegura(),
            at: new Date().toISOString().slice(11, 16)
        });
        localStorage.setItem(GEMINI_ACTIVITY_LOG_KEY, JSON.stringify(lista.slice(-16)));
    } catch {
        // Ignorar errores de almacenamiento
    }
}

function leerPulsoActividad() {
    const hoy = obtenerFechaHoyLocalSegura();
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_ACTIVITY_LOG_KEY) || '[]');
        if (!Array.isArray(raw)) return [];
        return raw.filter(item => !item?.date || item.date === hoy).slice(-8);
    } catch {
        return [];
    }
}

function actualizarEstadoAvatarLocal(evento = 'neutral', userPrompt = '') {
    const fb = respuestaLocalFallback(evento, userPrompt, false, 'casual', { charlarMode: 'casual_advice' });
    renderGuiaUI(fb);
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
        if (asciiTimer) {
            clearInterval(asciiTimer);
            asciiTimer = null;
        }
    } else if (asciiFramesActuales.length > 1 && !asciiTimer) {
        asciiTimer = setInterval(() => {
            const box = document.getElementById('guide-sprite-box');
            if (!box) return;
            const frame = asciiFramesActuales[asciiFrameIdx % asciiFramesActuales.length];
            asciiFrameIdx += 1;
            const target = box.querySelector('.guide-fallback-face');
            if (target) target.textContent = frame;
        }, 450);
    }
});

window.addEventListener('DOMContentLoaded', () => {
    if (typeof recargarManaDiarioSiCorresponde === 'function') recargarManaDiarioSiCorresponde();
    geminiCurrentMp = obtenerMpActual();
    sincronizarInputsGemini();
    actualizarEstadoAvatarLocal('neutral');
    if (geminiConfig.autoAsk && geminiConfig.apiKey && obtenerRestanteBloqueoPreguntasMs() === 0) {
        pedirFeedbackGemini(true);
    }
});