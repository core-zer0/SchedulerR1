const GEMINI_CFG_KEY = 'rabbit_core_gemini_cfg_v1';
const GEMINI_AUTO_TS_KEY = 'rabbit_core_gemini_last_auto_v1';
const GEMINI_WORKING_MODEL_KEY = 'rabbit_core_gemini_model_ok_v1';
const GEMINI_CACHE_KEY = 'rabbit_core_gemini_cache_v1';
const GEMINI_QUESTION_LOCK_KEY = 'rabbit_core_gemini_q_lock_v1';
const GEMINI_QUOTA_LOCK_KEY = 'rabbit_core_gemini_quota_lock_v1';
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

const TOPIC_ROTATION = ['habits', 'tasks', 'calendar', 'casual'];

// Cascada de modelos gratuitos en Google AI Studio (de mayor cuota a respaldo Gemini)
const GEMINI_MODELS_CASCADE = [
    'gemma-4-26b-a4b-it',
    'gemini-3.5-flash-lite',
    'gemini-3.1-flash-lite',
    'gemma-4-31b-it'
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
    mp: 'Maná: medidor de ánimo basado en preguntas o check-ins (ej. "¿Qué tal has dormido hoy?" → Bien sube maná, Mal baja maná) para recomendar prácticas saludables.'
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
    const bajaMana = /\b(descansar|cerrar|desconectar|mal|cansado|fatal|agotado|bajo|estresado|parar|respiro)\b/.test(limpio);
    const subeMana = /\b(bien|genial|descansado|arriba|motivado|ok|esfuerzo|rato más|rato mas|seguir|dale|energía|energia|ahora|hoy)\b/.test(limpio);

    const baseMp = obtenerMpActual();
    let delta = 0;

    if (bajaMana && !subeMana) {
        delta = -15;
    } else if (subeMana && !bajaMana) {
        delta = 12;
    } else if (/\b(no|luego|mañana)\b/.test(limpio)) {
        delta = -8;
    } else if (/\b(sí|si)\b/.test(limpio)) {
        delta = 10;
    } else {
        delta = -4;
    }

    const nextMp = clampPctSafe(baseMp + delta);
    geminiCurrentMp = nextMp;

    if (typeof state !== 'undefined') {
        state.guideMp = nextMp;
        state.updatedAt = Date.now();
        if (typeof guardarLocalSolo === 'function') {
            guardarLocalSolo();
        } else if (typeof guardarEstado === 'function') {
            guardarEstado();
        }
    }

    if (typeof actualizarBurbujasHUD === 'function') {
        actualizarBurbujasHUD({
            hpPercent: obtenerHpActual(),
            mpPercent: geminiCurrentMp
        });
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
    if (box.classList.contains('open')) {
        sincronizarInputsGemini();
    }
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
        ? options.map(o => String(o).trim()).filter(Boolean).slice(0, 6)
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
        if (mood !== 'Pensando' && mood !== 'Error IA') {
            registrarFraseDicha(speech);
        }
    }
    if (frameBox && color) {
        frameBox.style.setProperty('--guide-color', color);
    }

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

    actividadReciente
        .filter(a => a.date === hoyFecha && a.tipo === 'habito_ok' && a.detalle)
        .forEach(a => completedToday.add(a.detalle));

    actividadReciente
        .filter(a => a.date === hoyFecha && a.tipo === 'habito_fallo' && a.detalle)
        .forEach(a => droppedToday.add(a.detalle));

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
        return { todayMilestones: [], upcomingMilestones: [] };
    }
    const hoy = new Date();
    const hoyKey = typeof formatFechaKey === 'function' ? formatFechaKey(hoy) : '';
    const manana = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate() + 1);
    const mananaKey = typeof formatFechaKey === 'function' ? formatFechaKey(manana) : '';

    const todayMilestones = [];
    const upcomingMilestones = [];

    state.milestones.forEach(ms => {
        if (!ms || !ms.nombre) return;
        const aplicaHoy = typeof hitoAplicaEnFecha === 'function' ? hitoAplicaEnFecha(ms, hoy) : ms.fecha === hoyKey;
        const aplicaManana = typeof hitoAplicaEnFecha === 'function' ? hitoAplicaEnFecha(ms, manana) : ms.fecha === mananaKey;
        if (aplicaHoy) todayMilestones.push(ms.nombre);
        else if (aplicaManana) upcomingMilestones.push(ms.nombre);
    });

    return {
        todayMilestones: todayMilestones.slice(0, 3),
        upcomingMilestones: upcomingMilestones.slice(0, 3)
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
    dias.forEach(k => {
        cargaSemanal[k] = allHabits.filter(h => h.dia === k).length;
    });

    const allTasks = typeof state !== 'undefined' && Array.isArray(state.tasks) ? state.tasks : [];
    const saldo = typeof state !== 'undefined' ? Number(state.coreBalance) || 0 : 0;
    const tope = typeof state !== 'undefined' ? Number(state.maxCore) || 250 : 250;
    const ratioMeta = tope > 0 ? Math.round((saldo / tope) * 100) : 0;

    const lifeHp = obtenerHpActual();
    const energyMood = obtenerMpActual();
    const actividadReciente = leerPulsoActividad();
    const historial = analizarHistorialHabitos(allHabits, actividadReciente);
    const hitosCtx = resumirHitosContexto();
    const tiendaCtx = resumirTiendaContexto(saldo);

    const completedSet = new Set(historial.completedTodaySample);
    const pendingHabitsToday = habitsHoy
        .map(h => h.nombre)
        .filter(nombre => !completedSet.has(nombre))
        .slice(0, 6);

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
        affordableRewards: tiendaCtx.affordableRewards,
        closestReward: tiendaCtx.closestReward,
        pendingTasksCount: allTasks.length,
        pendingTasksSample: allTasks.slice(0, 4).map(t => t.nombre),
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
    if (evento === 'positive') {
        return ctx.affordableRewards.length > 0 ? ASCII_EMOTION_STATES.botin : ASCII_EMOTION_STATES.impulso;
    }
    if (evento === 'negative') {
        return ctx.activitySummary.recentDrops >= 2 ? ASCII_EMOTION_STATES.fatiga : ASCII_EMOTION_STATES.calma;
    }
    if (ctx.moodState === 'agotado_o_bajo') return ASCII_EMOTION_STATES.fatiga;
    if (ctx.milestonesToday.length > 0) return ASCII_EMOTION_STATES.alerta_hito;
    if (ctx.hour >= 22 || ctx.hour < 6) return ASCII_EMOTION_STATES.nocturno;
    if (ctx.affordableRewards.length > 0) return ASCII_EMOTION_STATES.botin;
    if (ctx.activitySummary.recentCompletions >= 3 && ctx.lifeState === 'alto') return ASCII_EMOTION_STATES.orgullo;
    return ASCII_EMOTION_STATES.foco;
}

const COMPANION_FALLBACK_LINES = {
    casual_open: [
        '¿Café, agua o directamente mirar por la ventana un rato?',
        'Si hoy no toca épica, con mover un poco el cuello ya vas servida.',
        'Dato no solicitado: la mesa siempre parece más habitable tras quitar dos tazas.',
        '¿Modo partida corta o hoy toca sofá y manta?',
        'A veces el mejor plan de la tarde es poner un disco y no correr.',
        '¿Cómo va esa batería social y mental hoy?',
        'Un vaso de agua ahora mismo tiene mejor prensa que otro café.',
        'Si te pidiera elegir un snack imaginario ahora, ¿cuál cae?'
    ],
    casual_pregunta: [
        '¿Qué tal va el día por ahí, con cuerda o pidiendo tregua?',
        '¿Te apetece un empujón corto o prefieres cháchara sin compromiso?',
        '¿Hoy estamos de hacer recados o de modo NPC tranquilo?'
    ],
    pos_charla: [
        'Buen tanto. Ya que estás en racha, ¿estiras piernas o te haces algo rico?',
        'Anotado. Eso suma aunque sea en silencio y sin aplausos.',
        'Bien tirado. Si te sobra un minuto, suelta los hombros.',
        'Qué bien sienta tachar algo y volver a lo humano.'
    ],
    neg_charla: [
        'Nada, un día torcido lo tiene cualquiera; no le hagas autopsia.',
        'Cero drama. Mañana se baraja otra vez y listo.',
        'Si hoy tocó resbalón, al menos que sea con algo calentito.',
        'A veces el mando falla y no es culpa del jugador.'
    ],
    reply_charla: [
        'Me cuadra. Hazlo a tu ritmo y sin montar película.',
        'Justo eso: un cierre limpio y a otra cosa.',
        'Vendido. Guarda algo de cabeza para el resto del día.'
    ]
};

function respuestaLocalFallback(evento = 'neutral', userPrompt = '', allowQuestions = false, topicFocus = 'casual') {
    const ctx = construirContextoApp(userPrompt, { allowQuestions, topicFocus });
    const mpActual = obtenerMpActual();
    const hpActual = obtenerHpActual();
    const estadoAscii = seleccionarEstadoAsciiLocal(evento, ctx);

    if (userPrompt) {
        const cierre = ctx.energyMood < 45 || ctx.mpDeltaApplied < 0
            ? elegirVarianteAntiRepeticion([
                'Baja el ritmo un cambio y cierra con algo ligero.',
                'Sin culpa: haz solo el paso mínimo y desconecta.',
                'Guarda batería para mañana; hoy ya has dado la cara.'
            ], 'reply_low')
            : elegirVarianteAntiRepeticion([
                ...COMPANION_FALLBACK_LINES.reply_charla,
                ctx.prioridadHoy ? `Buen pulso; si te apetece, toca ${ctx.prioridadHoy}.` : 'Mantén un cierre tranquilo y no abras frentes nuevos.',
                ctx.pendingTasksSample[0] ? `Aprovecha el envión con ${ctx.pendingTasksSample[0]}.` : 'Buen momento para rematar lo pendiente sin prisa.'
            ], 'reply_ok');

        return {
            mood: estadoAscii.mood,
            speech: `Anotado (${userPrompt}). ${cierre}`,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: estadoAscii.color,
            frames: estadoAscii.frames,
            options: []
        };
    }

    if (evento === 'positive') {
        const msg = ctx.affordableRewards.length > 0 && Math.random() < 0.5
            ? `Buen empujón; ya tienes margen para canjear ${ctx.affordableRewards[0]} si te apetece.`
            : elegirVarianteAntiRepeticion([
                'Buen empujón; si ya llevas un tramo largo, un vaso de agua sienta bien.',
                'Suma limpia. Mantén la inercia sin quemar el tanque.',
                'Así se construye constancia: un paso más y listo.',
                ...COMPANION_FALLBACK_LINES.pos_charla
            ], 'pos');

        return {
            mood: estadoAscii.mood,
            speech: msg,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: estadoAscii.color,
            frames: estadoAscii.frames,
            options: []
        };
    }

    if (evento === 'negative') {
        const apoyo = ctx.activitySummary.lastDropDetail && Math.random() < 0.45
            ? `Tropiezo en ${ctx.activitySummary.lastDropDetail} sin drama; deja solo lo esencial.`
            : elegirVarianteAntiRepeticion([
                'No pasa nada por soltar cuerda hoy. Recupera aire.',
                'Un tropiezo no borra la semana; baja exigencia y sigue.',
                'Día irregular, cero culpa. Haz lo mínimo viable.',
                ...COMPANION_FALLBACK_LINES.neg_charla
            ], 'neg');

        return {
            mood: estadoAscii.mood,
            speech: apoyo,
            hpPercent: hpActual,
            mpPercent: mpActual,
            color: estadoAscii.color,
            frames: estadoAscii.frames,
            options: []
        };
    }

    let speech;
    let options = [];

    if (topicFocus === 'tasks' && ctx.pendingTasksSample.length > 0) {
        const tarea = ctx.pendingTasksSample[0];
        speech = allowQuestions
            ? `¿Te apetece tocar "${tarea}" un rato o lo dejas para luego?`
            : `Tarea en cola: "${tarea}". Un bloque corto y listo.`;
        options = allowQuestions ? ['Ahora un poco', 'Hoy no toca', 'En pausa'] : [];
    } else if (topicFocus === 'calendar' && (ctx.milestonesToday.length > 0 || ctx.milestonesTomorrow.length > 0)) {
        const hito = ctx.milestonesToday[0] || ctx.milestonesTomorrow[0];
        speech = allowQuestions
            ? `En calendario asoma "${hito}". ¿Lo preparamos hoy o lo dejamos reposar?`
            : `Radar de agenda: "${hito}". Sin correr.`;
        options = allowQuestions ? ['Preparar hoy', 'Más tarde', 'En pausa'] : [];
    } else if (topicFocus === 'habits' && ctx.prioridadHoy) {
        speech = allowQuestions
            ? `¿Cómo ves "${ctx.prioridadHoy}" hoy: con cuerda o mejor otro momento?`
            : `Hábito pendiente: ${ctx.prioridadHoy}. A tu ritmo.`;
        options = allowQuestions ? ['1 Hábitos', '2 Tareas', '3 Calendario'] : [];
    } else if (ctx.moodState === 'agotado_o_bajo') {
        speech = elegirVarianteAntiRepeticion([
            'Maná bajo: prioriza descanso o un cierre corto antes que abrir más cosas.',
            'Hoy vas justo de batería: un cierre mínimo y a descansar.'
        ], 'low_mp');
    } else if (allowQuestions) {
        speech = elegirVarianteAntiRepeticion([
            ...COMPANION_FALLBACK_LINES.casual_pregunta,
            '¿Con energía, algo justo o pidiendo un respiro?'
        ], 'casual_q');
        options = ['1 Hábitos', '2 Tareas', '3 Calendario'];
    } else {
        speech = elegirVarianteAntiRepeticion(COMPANION_FALLBACK_LINES.casual_open, 'casual_open');
    }

    return {
        mood: estadoAscii.mood,
        speech,
        hpPercent: hpActual,
        mpPercent: mpActual,
        color: estadoAscii.color,
        frames: estadoAscii.frames,
        options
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

function construirPromptSistemaAscii(allowQuestions, topicFocus = 'casual') {
    const reglaTema = {
        habits: 'TEMA OBLIGATORIO: hábitos y ritmo (puedes sugerir cambiar franja si encaja con "habitsHistorySummary", sin mencionar "forbiddenTopics").',
        tasks: 'TEMA OBLIGATORIO: tareas pendientes ("pendingTasksSample"). NO centres la respuesta en hábitos.',
        calendar: 'TEMA OBLIGATORIO: calendario e hitos ("milestonesToday", "milestonesTomorrow"). NO centres la respuesta en hábitos.',
        casual: 'TEMA OBLIGATORIO: charla cotidiana (café, música, descanso, mesa, clima). NO menciones hábitos ni tareas.'
    }[topicFocus] || 'TEMA OBLIGATORIO: charla cotidiana.';

    const reglaPreguntas = allowQuestions
        ? [
            'Puedes soltar UNA pregunta corta y natural acorde al TEMA OBLIGATORIO.',
            'Si "isQuestion" es true, devuelve 2 o 3 "options" breves (máx. 24 chars) que permitan gestionar el ánimo/maná o elegir tema ("1 Hábitos", "2 Tareas", "3 Calendario").',
            'Si "isQuestion" es false, "options" debe ir vacío [].'
        ]
        : [
            'NO hagas preguntas ni uses signos de interrogación.',
            'Devuelve "isQuestion": false y "options": [].',
            'Si mode es "conclusion_after_reply", cierra el intercambio con naturalidad en 1 frase acorde a userReply.'
        ];

    return [
        'Roleplay: eres un compañero de escritorio con estética pixel-art/RPG cozy para SchedulerR1. Amigable, cercano, con humor seco ligero y CERO cringe (nada de "¡Tú puedes!", "¡Vamos campeón!", coach corporativo ni sermones).',
        'Estilo: español coloquial natural (como un amigo tomando café), 1 o 2 frases cortas. Apto para todo público.',
        reglaTema,
        'PROHIBICIÓN DE TEMAS: NO menciones ni parafrasees nada de "forbiddenTopics" (ni colada, lavadora o ruido nocturno si están ahí).',
        'REGLA ESTRICTA DE ESTADO: PROHIBIDO afirmar que un hábito o tarea ya está hecho, terminado o guardado salvo que aparezca en "completedTodaySample" o "completedTasksToday". Si "hasCompletedToday" es false, trata "prioridadHoy" y "pendingHabitsToday" solo como pendientes o ni los nombres.',
        'ANTI-REPETICIÓN: NO repitas ni parafrasees las frases de "recentSpeeches"; cambia de ángulo o tema.',
        'No recites números, porcentajes ni listas de métricas salvo que salga solo en una broma corta.',
        ...reglaPreguntas,
        'Devuelve ÚNICAMENTE un JSON válido (sin markdown):',
        '{',
        '  "mood": "1-2 palabras (ej. De relax, En su salsa, Café listo, Chispa)",',
        '  "speech": "frase corta y humana",',
        '  "isQuestion": false,',
        '  "asciiFrames": ["frame1", "frame2"],',
        '  "options": []',
        '}',
        'asciiFrames: 2 o 3 frames ASCII de hasta 3 líneas y 11 chars de ancho, acordes al tono.'
    ].join('\n');
}

function construirPayloadModelo(modelo, systemPrompt, userContextJson) {
    const esGemma = /^gemma-/i.test(modelo);

    if (esGemma) {
        return {
            contents: [
                {
                    role: 'user',
                    parts: [
                        {
                            text: `[INSTRUCCIONES DEL SISTEMA]\n${systemPrompt}\n\n[CONTEXTO Y RITMO]\n${userContextJson}`
                        }
                    ]
                }
            ],
            generationConfig: {
                temperature: 0.85,
                maxOutputTokens: 360
            }
        };
    }

    return {
        systemInstruction: {
            parts: [{ text: systemPrompt }]
        },
        contents: [
            {
                role: 'user',
                parts: [{ text: userContextJson }]
            }
        ],
        generationConfig: {
            temperature: 0.85,
            maxOutputTokens: 360,
            responseMimeType: 'application/json'
        }
    };
}

const clampPctSafe = (v) =>
    typeof clampPct === 'function'
        ? clampPct(v)
        : Math.max(0, Math.min(100, Math.round(Number(v) || 0)));

function extraerTextoGemini(data) {
    const parts = data?.candidates?.[0]?.content?.parts;
    if (!Array.isArray(parts)) return '';
    const visiblePart = parts.find(p => typeof p?.text === 'string' && !p.thought);
    return (visiblePart || parts[0])?.text || '';
}

function parsearJsonSeguro(rawText) {
    const limpio = String(rawText || '')
        .replace(/^\uFEFF/, '')
        .replace(/```(?:json)?\s*/gi, '')
        .replace(/```/g, '')
        .trim();

    const extraerBloqueObjeto = (texto) => {
        const inicio = texto.indexOf('{');
        if (inicio === -1) return texto;

        let profundidad = 0;
        let enCadena = false;
        let escape = false;

        for (let i = inicio; i < texto.length; i += 1) {
            const ch = texto[i];
            if (escape) {
                escape = false;
                continue;
            }
            if (ch === '\\') {
                escape = true;
                continue;
            }
            if (ch === '"') {
                enCadena = !enCadena;
                continue;
            }
            if (enCadena) continue;

            if (ch === '{') profundidad += 1;
            else if (ch === '}') {
                profundidad -= 1;
                if (profundidad === 0) {
                    return texto.slice(inicio, i + 1);
                }
            }
        }
        return texto.slice(inicio);
    };

    const repararSaltosEnCadenas = (texto) => {
        let out = '';
        let enCadena = false;
        let escape = false;

        for (let i = 0; i < texto.length; i += 1) {
            const ch = texto[i];
            if (escape) {
                out += ch;
                escape = false;
                continue;
            }
            if (ch === '\\') {
                out += ch;
                escape = true;
                continue;
            }
            if (ch === '"') {
                enCadena = !enCadena;
                out += ch;
                continue;
            }
            if (enCadena && (ch === '\n' || ch === '\r')) {
                if (ch === '\r' && texto[i + 1] === '\n') i += 1;
                out += '\\n';
                continue;
            }
            out += ch;
        }
        return out;
    };

    const candidato = extraerBloqueObjeto(limpio)
        .replace(/,\s*([}\]])/g, '$1');

    try {
        return JSON.parse(candidato);
    } catch {
        const reparado = repararSaltosEnCadenas(candidato)
            .replace(/,\s*([}\]])/g, '$1');
        try {
            return JSON.parse(reparado);
        } catch {
            const speechMatch = limpio.match(/"speech"\s*:\s*"([\s\S]*?)"\s*(?:,|})/);
            const moodMatch = limpio.match(/"mood"\s*:\s*"([^"]*)"/);
            const isQMatch = limpio.match(/"isQuestion"\s*:\s*(true|false)/i);

            if (speechMatch) {
                return {
                    mood: moodMatch ? moodMatch[1] : 'En foco',
                    speech: speechMatch[1].replace(/\\n/g, '\n').replace(/\\"/g, '"'),
                    isQuestion: isQMatch ? isQMatch[1].toLowerCase() === 'true' : false,
                    asciiFrames: asciiFramesActuales,
                    options: []
                };
            }
            throw new Error('JSON inválido en respuesta del modelo');
        }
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
        localStorage.setItem(GEMINI_CACHE_KEY, JSON.stringify({
            key: contextKey,
            ts: Date.now(),
            data
        }));
    } catch {
        // Ignorar errores de cuota de localStorage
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
            const errBody = await resp.text().catch(() => '');
            const err = new Error(`[${modelo}] HTTP ${resp.status}: ${errBody.slice(0, 120)}`);
            err.status = resp.status;
            throw err;
        }

        const data = await resp.json();
        const rawText = extraerTextoGemini(data);
        if (!rawText) {
            throw new Error(`[${modelo}] Respuesta vacía`);
        }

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
    const cooldownMs = tieneApiKey
        ? GEMINI_CLICK_COOLDOWN_WITH_KEY_MS
        : GEMINI_CLICK_COOLDOWN_NO_KEY_MS;

    const bloqueoRestanteMs = obtenerRestanteBloqueoPreguntasMs();
    const esConclusion = extra.mode === 'conclusion_after_reply';
    const allowQuestions = !esConclusion && bloqueoRestanteMs === 0;
    const mode = extra.mode || (allowQuestions ? 'open' : 'recommendation_only');
    const topicFocus = elegirSiguienteTema(extra.topicFocus || '');

    if (esAutomatica) {
        if (!geminiConfig.autoAsk || !tieneApiKey || !allowQuestions) {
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
        const esClicCharla = !esAutomatica && !userPrompt;
        if (esClicCharla) {
            geminiChatTurn += 1;
        }

        if (!esAutomatica) {
            const ahora = Date.now();
            const restante = cooldownMs - (ahora - geminiLastClickAt);
            geminiLastClickAt = ahora;

            const esperaMs = restante > 0
                ? restante
                : (tieneApiKey ? 0 : LOCAL_THINK_DELAY_MS);

            if (esperaMs > 0) {
                await esperarConAnimacionPensando(
                    esperaMs,
                    geminiAbortController.signal,
                    tieneApiKey ? 'Leyendo el pulso del día...' : 'Pensando una respuesta ...'
                );
            }
        }

        if (!tieneApiKey) {
            if (!esAutomatica) {
                const fbLocal = respuestaLocalFallback('neutral', userPrompt, allowQuestions, topicFocus);
                renderGuiaUI({
                    ...fbLocal,
                    mood: userPrompt ? 'Listo' : 'Check-in'
                });
            }
            return;
        }

        const cuotaBloqueoMs = obtenerRestanteBloqueoCuotaMs();
        if (cuotaBloqueoMs > 0) {
            if (!esAutomatica) {
                const minRestantes = Math.max(1, Math.ceil(cuotaBloqueoMs / 60000));
                const fbLocal = respuestaLocalFallback('neutral', userPrompt, false, topicFocus);
                renderGuiaUI({
                    ...fbLocal,
                    mood: 'Pausa cuota',
                    speech: `Cuota/saldo en pausa (~${minRestantes} min). ${fbLocal.speech}`,
                    options: []
                });
            }
            return;
        }

        const systemPrompt = construirPromptSistemaAscii(allowQuestions, topicFocus);
        const contexto = construirContextoApp(userPrompt, {
            mode,
            allowQuestions,
            topicFocus,
            mpDeltaApplied: extra.mpDeltaApplied || 0,
            chatTurn: geminiChatTurn
        });
        const userContextJson = JSON.stringify(contexto);
        const cacheKey = esClicCharla
            ? `${mode}|${topicFocus}|turn:${geminiChatTurn}|${obtenerFechaHoyLocalSegura()}|${obtenerHpActual()}|${obtenerMpActual()}`
            : `${mode}|${topicFocus}|${userContextJson}|${obtenerHpActual()}|${obtenerMpActual()}`;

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

        renderGuiaUI({
            mood: 'Pensando',
            speech: allowQuestions ? 'Leyendo el pulso del día...' : 'Revisando tu ritmo y contexto...',
            hpPercent: obtenerHpActual(),
            mpPercent: obtenerMpActual(),
            color: '#f5b942',
            frames: ['  ( •_•)\n  . . .', '  ( •_•.)\n  . . .'],
            options: ['Cancelar']
        });

        const modeloPrevio = localStorage.getItem(GEMINI_WORKING_MODEL_KEY);
        const ordenModelos = modeloPrevio
            ? [modeloPrevio, ...GEMINI_MODELS_CASCADE.filter(m => m !== modeloPrevio)]
            : GEMINI_MODELS_CASCADE;

        let parsed = null;
        let ultimoError = null;

        for (const modelo of ordenModelos) {
            try {
                parsed = await consultarModeloAIStudio(
                    modelo,
                    systemPrompt,
                    userContextJson,
                    geminiAbortController.signal
                );
                localStorage.setItem(GEMINI_WORKING_MODEL_KEY, modelo);
                break;
            } catch (err) {
                if (err?.name === 'AbortError' && geminiAbortController?.signal.aborted && !err.message?.includes('timeout')) {
                    throw err;
                }
                ultimoError = err;
                if (err.status === 404 && modelo === modeloPrevio) {
                    localStorage.removeItem(GEMINI_WORKING_MODEL_KEY);
                }
                console.warn('[Cascada AI Studio] Saltando modelo:', err.message);
                if (err.status === 401 || err.status === 403 || err.status === 429 || err.status === 402) {
                    if (err.status === 429 || err.status === 402) {
                        activarBloqueoCuota(GEMINI_QUOTA_COOLDOWN_MS);
                    }
                    break;
                }
            }
        }

        if (!parsed) {
            throw ultimoError || new Error('Ningún modelo de la cascada respondió');
        }

        if (esAutomatica) {
            localStorage.setItem(GEMINI_AUTO_TS_KEY, String(Date.now()));
        }

        const speech = parsed.speech || 'Listo para el siguiente paso.';
        const esPreguntaReal = allowQuestions && Boolean(parsed.isQuestion) && speech.includes('?');
        const optionsLimpias = esPreguntaReal && Array.isArray(parsed.options)
            ? parsed.options.map(o => String(o).trim()).filter(Boolean).slice(0, 4)
            : [];

        const mpActual = obtenerMpActual();

        guardarCacheRespuesta(cacheKey, {
            mood: parsed.mood || (allowQuestions ? 'En foco' : 'Consejo'),
            speech,
            asciiFrames: Array.isArray(parsed.asciiFrames) ? parsed.asciiFrames : asciiFramesActuales,
            options: optionsLimpias
        });

        renderGuiaUI({
            mood: parsed.mood || (allowQuestions ? 'En foco' : 'Consejo'),
            speech,
            hpPercent: obtenerHpActual(),
            mpPercent: mpActual,
            color: allowQuestions ? '#4da6ff' : '#30d158',
            frames: Array.isArray(parsed.asciiFrames) ? parsed.asciiFrames : asciiFramesActuales,
            options: optionsLimpias
        });
    } catch (err) {
        if (err?.name === 'AbortError') return;
        console.warn('[Gemini BYOK]', err);
        const fb = respuestaLocalFallback('neutral', userPrompt, allowQuestions, topicFocus);
        renderGuiaUI({
            ...fb,
            mood: 'Error IA',
            speech: `No se pudo leer la respuesta: ${err.message}`
        });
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

    // Ajuste manual directo desde la burbuja de Maná (100% local, sin gastar cuota LLM)
    const matchPct = String(textoChip || '').trim().match(/^(0|25|50|75|100)%$/);
    if (matchPct) {
        const nuevoMp = clampPctSafe(Number(matchPct[1]));
        ajusteManualManaActivo = false;
        geminiCurrentMp = nuevoMp;

        if (typeof state !== 'undefined') {
            state.guideMp = nuevoMp;
            state.updatedAt = Date.now();
            if (typeof guardarEstado === 'function') {
                guardarEstado();
            } else if (typeof guardarLocalSolo === 'function') {
                guardarLocalSolo();
            }
        }

        const box = document.getElementById('hud-bubble-info');
        if (box) box.style.display = 'none';
        hudInfoActiva = null;

        const estadoLocal = seleccionarEstadoAsciiLocal('neutral', construirContextoApp());
        renderGuiaUI({
            mood: estadoLocal.mood,
            speech: `Maná ajustado al ${nuevoMp}%. ${nuevoMp <= 25 ? 'Tómatelo con calma hoy.' : 'Listo para seguir a tu ritmo.'}`,
            hpPercent: obtenerHpActual(),
            mpPercent: nuevoMp,
            color: estadoLocal.color,
            frames: estadoLocal.frames,
            options: []
        });
        return;
    }

    const limpio = String(textoChip || '').trim().toLowerCase();
    const mapaTemas = {
        '1 hábitos': 'habits',
        '1 habitos': 'habits',
        'hábitos': 'habits',
        'habitos': 'habits',
        '2 tareas': 'tasks',
        'tareas': 'tasks',
        '3 calendario': 'calendar',
        'calendario': 'calendar'
    };
    const temaElegido = mapaTemas[limpio];
    if (temaElegido) {
        const delta = ajustarManaPorRespuesta(textoChip);
        pedirFeedbackGemini(false, textoChip, {
            mode: 'open',
            topicFocus: temaElegido,
            mpDeltaApplied: delta
        });
        return;
    }

    const delta = ajustarManaPorRespuesta(textoChip);
    activarBloqueoPreguntas(GEMINI_QUESTION_COOLDOWN_MS);
    pedirFeedbackGemini(false, textoChip, {
        mode: 'conclusion_after_reply',
        mpDeltaApplied: delta
    });
}

function registrarPulsoActividad(tipo, detalle = '') {
    try {
        const prev = JSON.parse(localStorage.getItem(GEMINI_ACTIVITY_LOG_KEY) || '[]');
        const lista = Array.isArray(prev) ? prev : [];
        lista.push({
            tipo, // 'habito_ok' | 'habito_fallo' | 'tarea_ok' | 'canje'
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
    const fb = respuestaLocalFallback(evento, userPrompt, false, 'casual');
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
    if (typeof recargarManaDiarioSiCorresponde === 'function') {
        recargarManaDiarioSiCorresponde();
    }
    geminiCurrentMp = obtenerMpActual();
    sincronizarInputsGemini();
    actualizarEstadoAvatarLocal('neutral');
    if (geminiConfig.autoAsk && geminiConfig.apiKey && obtenerRestanteBloqueoPreguntasMs() === 0) {
        pedirFeedbackGemini(true);
    }
});