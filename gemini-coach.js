const GEMINI_CFG_KEY = 'rabbit_core_gemini_cfg_v1';
const GEMINI_AUTO_TS_KEY = 'rabbit_core_gemini_last_auto_v1';
const GEMINI_WORKING_MODEL_KEY = 'rabbit_core_gemini_model_ok_v1';
const GEMINI_CACHE_KEY = 'rabbit_core_gemini_cache_v1';
const GEMINI_QUESTION_LOCK_KEY = 'rabbit_core_gemini_q_lock_v1';
const LOCAL_COACH_HIST_KEY = 'rabbit_core_local_coach_hist_v1';
const GEMINI_AUTO_INTERVAL_MS = 6 * 60 * 60 * 1000;
const GEMINI_CACHE_TTL_MS = 3 * 60 * 1000;
const GEMINI_QUESTION_COOLDOWN_MS = 15 * 60 * 1000;
const GEMINI_CLICK_COOLDOWN_WITH_KEY_MS = 8 * 1000;
const GEMINI_CLICK_COOLDOWN_NO_KEY_MS = 5 * 1000;
const LOCAL_THINK_DELAY_MS = 1200;
const MODEL_TIMEOUT_MS = 6500;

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
    const until = Number(localStorage.getItem(GEMINI_QUESTION_LOCK_KEY) || 0);
    return Math.max(0, until - Date.now());
}

function activarBloqueoPreguntas(ms = GEMINI_QUESTION_COOLDOWN_MS) {
    localStorage.setItem(GEMINI_QUESTION_LOCK_KEY, String(Date.now() + ms));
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
    const subeMana = /\b(bien|genial|descansado|arriba|motivado|ok|esfuerzo|rato más|rato mas|seguir|dale|energía|energia)\b/.test(limpio);

    const baseMp = obtenerMpActual();
    let delta = 0;

    if (bajaMana && !subeMana) {
        delta = -15;
    } else if (subeMana && !bajaMana) {
        delta = 12;
    } else if (/\b(no)\b/.test(limpio)) {
        delta = -10;
    } else if (/\b(sí|si)\b/.test(limpio)) {
        delta = 10;
    } else {
        delta = -6;
    }

    const nextMp = clampPctSafe(baseMp + delta);
    geminiCurrentMp = nextMp;

    if (typeof state !== 'undefined') {
        state.guideMp = nextMp;
        state.updatedAt = Date.now();
        if (typeof guardarEstado === 'function') {
            guardarEstado();
        } else if (typeof guardarLocalSolo === 'function') {
            guardarLocalSolo();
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

function renderGuiaUI({ mood, speech, hpPercent, mpPercent, frames, options, color }) {
    const badge = document.getElementById('guide-mood-badge');
    const speechEl = document.getElementById('guide-speech-text');
    const frameBox = document.getElementById('guide-sprite-box');

    if (badge && mood) badge.textContent = mood;
    if (speechEl && speech) speechEl.textContent = speech;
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

function construirHistorialHabitos(habits) {
    if (!Array.isArray(habits) || habits.length === 0) return [];

    const eventos = [];
    habits.forEach(h => {
        const log = Array.isArray(h.guideLog) ? h.guideLog : [];
        log.slice(-3).forEach(entry => {
            if (typeof entry === 'string') {
                eventos.push(`${h.nombre}: ${entry}`);
            } else if (entry && typeof entry === 'object') {
                const signo = entry.delta > 0 ? 'cumplido' : entry.delta < 0 ? 'fallado' : 'nota';
                eventos.push(`${h.nombre} (${h.dia}, ${signo}${entry.at ? ` @ ${entry.at}` : ''})`);
            }
        });
    });

    return eventos.slice(-10);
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
    const historialHabitos = construirHistorialHabitos(allHabits);
    const hitosCtx = resumirHitosContexto();
    const tiendaCtx = resumirTiendaContexto(saldo);

    const exitos = actividadReciente.filter(a => a.tipo === 'habito_ok' || a.tipo === 'tarea_ok').length;
    const fallos = actividadReciente.filter(a => a.tipo === 'habito_fallo').length;
    const ultimoFallo = [...actividadReciente].reverse().find(a => a.tipo === 'habito_fallo')?.detalle || null;

    let ritmoHoy = 'ligero';
    if (habitsHoy.length >= 8) ritmoHoy = 'saturado_pedir_descanso';
    else if (habitsHoy.length >= 4) ritmoHoy = 'cargado';

    return {
        day: hoyKey,
        hour: new Date().getHours(),
        ritmoHoy,
        prioridadHoy: habitsHoy[0]?.nombre || null,
        habitsTodaySample: habitsHoy.slice(0, 6).map(h => h.nombre),
        habitsTodayCount: habitsHoy.length,
        cargaSemanal,
        recentHistory: historialHabitos.length > 0
            ? historialHabitos
            : actividadReciente.map(a => `${a.tipo}: ${a.detalle} (${a.at})`),
        activitySummary: {
            recentCompletions: exitos,
            recentDrops: fallos,
            lastDropDetail: ultimoFallo,
            localDeltaSinceSync: typeof state !== 'undefined' ? Number(state.localCoreDelta) || 0 : 0
        },
        milestonesToday: hitosCtx.todayMilestones,
        milestonesTomorrow: hitosCtx.upcomingMilestones,
        affordableRewards: tiendaCtx.affordableRewards,
        closestReward: tiendaCtx.closestReward,
        pendingTasksCount: allTasks.length,
        pendingTasksSample: allTasks.slice(0, 4).map(t => t.nombre),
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

function respuestaLocalFallback(evento = 'neutral', userPrompt = '', allowQuestions = false) {
    const ctx = construirContextoApp(userPrompt, { allowQuestions });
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
                ctx.prioridadHoy ? `Buen pulso; si te apetece, toca ${ctx.prioridadHoy}.` : 'Mantén un cierre tranquilo y no abras frentes nuevos.',
                ctx.pendingTasksSample[0] ? `Aprovecha el envión con ${ctx.pendingTasksSample[0]}.` : 'Buen momento para rematar lo pendiente sin prisa.',
                'Ritmo sano: un bloque corto y a otra cosa.'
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
        const msg = ctx.affordableRewards.length > 0
            ? `Buen empujón; ya tienes margen para canjear ${ctx.affordableRewards[0]} si te apetece.`
            : elegirVarianteAntiRepeticion([
                'Buen empujón; si ya llevas un tramo largo, un vaso de agua sienta bien.',
                'Suma limpia. Mantén la inercia sin quemar el tanque.',
                'Así se construye constancia: un paso más y listo.'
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
        const apoyo = ctx.activitySummary.lastDropDetail
            ? `Tropiezo en ${ctx.activitySummary.lastDropDetail} sin drama; deja solo lo esencial.`
            : elegirVarianteAntiRepeticion([
                'No pasa nada por soltar cuerda hoy. Recupera aire.',
                'Un tropiezo no borra la semana; baja exigencia y sigue.',
                'Día irregular, cero culpa. Haz lo mínimo viable.'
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
    if (ctx.moodState === 'agotado_o_bajo') {
        speech = 'Maná bajo: prioriza descanso o un cierre corto antes que abrir más cosas.';
    } else if (ctx.milestonesToday.length > 0) {
        speech = `Hoy tienes hito: ${ctx.milestonesToday[0]}. Ve a por ello con calma.`;
    } else if (ctx.ritmoHoy === 'saturado_pedir_descanso') {
        speech = 'Jornada cargada hoy: quédate con lo imprescindible y guarda energía.';
    } else if (ctx.prioridadHoy) {
        speech = elegirVarianteAntiRepeticion([
            `Foco sugerido: ${ctx.prioridadHoy}. Un bloque corto y respiras.`,
            `Si buscas arranque, ${ctx.prioridadHoy} es buen primer paso.`,
            `Día manejable; empieza por ${ctx.prioridadHoy} sin complicarte.`
        ], 'prio');
    } else {
        speech = 'Jornada despejada: buen momento para un avance pequeño o descansar.';
    }

    const options = allowQuestions
        ? ['Con energía', 'Algo justo', 'Necesito respiro']
        : [];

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

function construirPromptSistemaAscii(allowQuestions) {
    const reglaPreguntas = allowQuestions
        ? [
            'Puedes hacer UNA pregunta breve al usuario y devolver 2 o 3 "options" cortas si "isQuestion" es true.',
            'REGLA DE OPCIONES: "options" SOLO debe tener elementos si "isQuestion" es true y "speech" hace una pregunta directa al usuario.'
        ]
        : [
            'PROHIBIDO hacer preguntas o usar signos de interrogación.',
            'Debes devolver "isQuestion": false y "options": [].',
            'Si mode es "conclusion_after_reply", cierra la conversación con una conclusión breve y coherente con userReply y mpDeltaApplied.',
            'Si mode es "recommendation_only", da 1 o 2 recomendaciones prácticas basadas en ritmoHoy, recentHistory, activitySummary, pendingTasksSample, lifeState y moodState.'
        ];

    return [
        'Eres un compañero guía intuitivo, cálido y con chispa para una app de hábitos (SchedulerR1).',
        'NO suenes a calculadora, hoja de cálculo ni reporte: evita recitar números exactos, porcentajes o listas de métricas salvo que sea natural.',
        'Prioridad de lectura: si moodState es "agotado_o_bajo", prioriza descansar o bajar el ritmo aunque lifeState sea "alto" o haya tareas pendientes.',
        'Si activitySummary.recentDrops > activitySummary.recentCompletions, reconoce el tropiezo sin culpa y propón un paso mínimo.',
        'Si pendingTasksCount es 0 y habitsTodayCount es 0, trátalo como jornada despejada o de cierre; si hay margen y energía, apóyate en prioridadHoy.',
        'Interpreta el clima del día usando ritmoHoy, cargaSemanal, recentHistory, activitySummary, milestonesToday, affordableRewards, lifeState y moodState.',
        ...reglaPreguntas,
        'Responde SIEMPRE en español, en 1 o 2 frases cortas y humanas.',
        'Devuelve ÚNICAMENTE un JSON válido sin texto adicional ni bloques markdown, con este formato exacto:',
        '{',
        '  "mood": "palabra corta (ej. En foco, Respiro, Impulso, Calma)",',
        '  "speech": "frase corta para el usuario",',
        '  "isQuestion": false,',
        '  "asciiFrames": ["frame1", "frame2"],',
        '  "options": []',
        '}',
        'INSTRUCCIÓN ASCII: en "asciiFrames", genera 2 o 3 mini-frames de arte ASCII provisionales',
        'que representen el avatar y su emoción/estado animado (máx. 3 líneas por frame, máx. 11 chars de ancho,',
        'sin bloques markdown, solo saltos de línea \\n).'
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
                const fbLocal = respuestaLocalFallback('neutral', userPrompt, allowQuestions);
                renderGuiaUI({
                    ...fbLocal,
                    mood: userPrompt ? 'Listo' : 'Check-in'
                });
            }
            return;
        }

        const systemPrompt = construirPromptSistemaAscii(allowQuestions);
        const contexto = construirContextoApp(userPrompt, {
            mode,
            allowQuestions,
            mpDeltaApplied: extra.mpDeltaApplied || 0
        });
        const userContextJson = JSON.stringify(contexto);
        const cacheKey = `${mode}|${userContextJson}|${obtenerHpActual()}|${obtenerMpActual()}`;

        if (!userPrompt && !esAutomatica) {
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
                if (err.status === 401 || err.status === 403) break;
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
        const fb = respuestaLocalFallback('neutral', userPrompt, allowQuestions);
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

    const delta = ajustarManaPorRespuesta(textoChip);
    activarBloqueoPreguntas(GEMINI_QUESTION_COOLDOWN_MS);
    pedirFeedbackGemini(false, textoChip, {
        mode: 'conclusion_after_reply',
        mpDeltaApplied: delta
    });
}

const GEMINI_ACTIVITY_LOG_KEY = 'rabbit_core_gemini_activity_v1';

function registrarPulsoActividad(tipo, detalle = '') {
    try {
        const prev = JSON.parse(localStorage.getItem(GEMINI_ACTIVITY_LOG_KEY) || '[]');
        const lista = Array.isArray(prev) ? prev : [];
        lista.push({
            tipo, // 'habito_ok' | 'habito_fallo' | 'tarea_ok' | 'canje'
            detalle: String(detalle || '').slice(0, 60),
            at: new Date().toISOString().slice(11, 16)
        });
        localStorage.setItem(GEMINI_ACTIVITY_LOG_KEY, JSON.stringify(lista.slice(-12)));
    } catch {
        // Ignorar errores de almacenamiento
    }
}

function leerPulsoActividad() {
    try {
        const raw = JSON.parse(localStorage.getItem(GEMINI_ACTIVITY_LOG_KEY) || '[]');
        return Array.isArray(raw) ? raw.slice(-8) : [];
    } catch {
        return [];
    }
}

function actualizarEstadoAvatarLocal(evento = 'neutral', userPrompt = '') {
    const fb = respuestaLocalFallback(evento, userPrompt, false);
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