const SUPABASE_CONFIG = {
    url: 'https://vbdsgmegipaeunxvresh.supabase.co',
    anonKey: 'sb_publishable_MyhsgHPWheIFOpYAH5l85A_xTMn8Qzh'
};

const SUPABASE_SESSION_KEY = 'rabbit_core_supabase_session_v1';
const SUPABASE_PREF_KEY = 'rabbit_core_cloud_enabled_v1';
const CLOUD_HYDRATED_KEY = 'rabbit_core_cloud_hydrated_uid_v1';
const CLOUD_DEBOUNCE_MS = 1200;

let sbSession = cargarSesionSupabase();
let cloudEnabled = cargarPreferenciaCloud();
let cloudHydratedUserId = cargarUsuarioHidratado();
let cloudTimer = null;
let cloudBusy = false;
let cloudPendingPush = false;
let cloudPullPromise = null;
let cloudEpoch = 0;

function cargarSesionSupabase() {
    try {
        return JSON.parse(localStorage.getItem(SUPABASE_SESSION_KEY)) || null;
    } catch {
        return null;
    }
}

function cargarPreferenciaCloud() {
    const raw = localStorage.getItem(SUPABASE_PREF_KEY);
    return raw === null ? true : raw === 'true';
}

function cargarUsuarioHidratado() {
    try {
        return sessionStorage.getItem(CLOUD_HYDRATED_KEY) || null;
    } catch {
        return null;
    }
}

function guardarUsuarioHidratado(userId) {
    cloudHydratedUserId = userId || null;
    try {
        if (userId) {
            sessionStorage.setItem(CLOUD_HYDRATED_KEY, String(userId));
        } else {
            sessionStorage.removeItem(CLOUD_HYDRATED_KEY);
        }
    } catch {
        // Ignorar si sessionStorage no está disponible
    }
}

function cancelarEscriturasPendientes() {
    if (cloudTimer) {
        clearTimeout(cloudTimer);
        cloudTimer = null;
    }
    cloudPendingPush = false;
}

function guardarSesionSupabase(sesion, { resetEpoch = true } = {}) {
    const prevId = sbSession?.user?.id || null;
    const nextId = sesion?.user?.id || null;

    sbSession = sesion;
    if (sesion) {
        localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(sesion));
    } else {
        localStorage.removeItem(SUPABASE_SESSION_KEY);
    }

    if (resetEpoch && (prevId !== nextId || !nextId)) {
        cloudEpoch += 1;
        cancelarEscriturasPendientes();
        guardarUsuarioHidratado(null);
    }

    refrescarUIcloud();
}

function setCloudEnabled(activa) {
    cloudEnabled = Boolean(activa);
    localStorage.setItem(SUPABASE_PREF_KEY, String(cloudEnabled));
    refrescarUIcloud();
    if (!cloudEnabled) {
        cancelarEscriturasPendientes();
        setFeedbackCloud('Sync en pausa. Guardado local activo.');
        return;
    }
    if (sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false, mergeAditivo: false });
    }
}

function setEstadoCloudTexto(texto) {
    const badge = document.getElementById('cloud-btn-label');
    if (badge) badge.textContent = texto;
}

function setFeedbackCloud(msg, esError = false) {
    const el = document.getElementById('cloud-feedback');
    if (!el) return;
    el.textContent = msg || '';
    el.style.color = esError ? 'var(--bad)' : 'var(--accent)';
}

function refrescarUIcloud() {
    const formBox = document.getElementById('cloud-login-form');
    const activeBox = document.getElementById('cloud-active-box');
    const userLabel = document.getElementById('cloud-user-email');
    const toggleBtn = document.getElementById('cloud-toggle-sync-btn');

    if (!formBox || !activeBox) return;

    const logueado = Boolean(sbSession && sbSession.access_token && sbSession.user);

    if (logueado) {
        formBox.style.display = 'none';
        activeBox.style.display = 'flex';
        if (userLabel) userLabel.textContent = sbSession.user.email || 'Sesión activa';
        if (toggleBtn) {
            toggleBtn.textContent = cloudEnabled ? 'Sync: ON' : 'Sync: OFF (Solo local)';
        }
        setEstadoCloudTexto(cloudEnabled ? '☁️ Sync' : '☁️ Pausa');
    } else {
        formBox.style.display = 'flex';
        activeBox.style.display = 'none';
        if (userLabel) userLabel.textContent = '';
        setEstadoCloudTexto('☁️ Local');
    }
}

function normalizarIdentificadorUsuario(rawInput) {
    const limpio = String(rawInput || '').trim();
    if (!limpio) return '';
    return limpio.includes('@') ? limpio : `${limpio}@scheduler.local`;
}

function estadoTieneDatos(s) {
    if (!s || typeof s !== 'object') return false;
    const hayHabitos = Array.isArray(s.habits) && s.habits.length > 0;
    const hayTareas = Array.isArray(s.tasks) && s.tasks.length > 0;
    const hayTienda = Array.isArray(s.products) && s.products.length > 0;
    const haySaldo = (Number(s.coreBalance) || 0) !== 0;
    const hayDelta = (Number(s.localCoreDelta) || 0) !== 0;
    return hayHabitos || hayTareas || hayTienda || haySaldo || hayDelta;
}

function clampPctCloud(v, fallback = 100) {
    const n = Number(v);
    if (Number.isNaN(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
}

function normalizarPayloadRemoto(rawPayload, remotoTs) {
    const base = typeof rawPayload === 'string'
        ? (() => { try { return JSON.parse(rawPayload); } catch { return {}; } })()
        : (rawPayload && typeof rawPayload === 'object' ? rawPayload : {});

    const baseInicial = typeof estadoInicial !== 'undefined'
        ? structuredClone(estadoInicial)
        : {
            updatedAt: 0,
            guideHp: 100,
            guideMp: 100,
            tabActiva: 'habits',
            coreBalance: 0,
            maxCore: 250,
            localCoreDelta: 0,
            habits: [],
            tasks: [],
            products: [],
            milestones: []
        };

    const habits = Array.isArray(base.habits)
        ? base.habits.map(h => ({
            ...h,
            guideLog: Array.isArray(h.guideLog) ? h.guideLog.slice(-5) : []
        }))
        : [];

    return {
        ...baseInicial,
        ...base,
        guideHp: clampPctCloud(base.guideHp, baseInicial.guideHp),
        guideMp: clampPctCloud(base.guideMp, baseInicial.guideMp),
        habits,
        tasks: Array.isArray(base.tasks) ? base.tasks : [],
        products: Array.isArray(base.products) ? base.products : [],
        milestones: Array.isArray(base.milestones) ? base.milestones : [],
        localCoreDelta: Number(base.localCoreDelta) || 0,
        updatedAt: Math.max(Number(remotoTs) || 0, Number(base.updatedAt) || 0)
    };
}

function unirListasPorId(remota = [], local = [], normalizarItem = null) {
    const mapa = new Map();

    (Array.isArray(remota) ? remota : []).forEach(item => {
        if (!item || !item.id) return;
        mapa.set(String(item.id), normalizarItem ? normalizarItem(item) : structuredClone(item));
    });

    (Array.isArray(local) ? local : []).forEach(item => {
        if (!item || !item.id) return;
        const key = String(item.id);
        const previo = mapa.get(key);
        if (!previo) {
            mapa.set(key, normalizarItem ? normalizarItem(item) : structuredClone(item));
            return;
        }

        const logRemoto = Array.isArray(previo.guideLog) ? previo.guideLog : [];
        const logLocal = Array.isArray(item.guideLog) ? item.guideLog : [];
        const logCombinado = [...logRemoto, ...logLocal]
            .filter((entry, idx, arr) =>
                entry &&
                arr.findIndex(e =>
                    (typeof e === 'string' && e === entry) ||
                    (e?.date === entry?.date && e?.note === entry?.note && e?.at === entry?.at)
                ) === idx
            )
            .slice(-5);

        const fusionado = { ...previo, ...item };
        if ('guideLog' in fusionado || logCombinado.length > 0) {
            fusionado.guideLog = logCombinado;
        }
        mapa.set(key, fusionado);
    });

    return Array.from(mapa.values());
}

function clampSaldoConTope(valor, tope) {
    const max = Math.max(0, Number(tope) || 0);
    const limpio = Math.max(0, Math.min(max, Number(valor) || 0));
    return Math.round(limpio * 100) / 100;
}

function fusionarEstadoAditivo(remotoPayload, localPayload, remotoTs = 0) {
    const baseRemota = normalizarPayloadRemoto(remotoPayload, remotoTs);
    const baseLocal = normalizarPayloadRemoto(localPayload, localPayload?.updatedAt || 0);

    const maxCore = Math.max(Number(baseRemota.maxCore) || 0, Number(baseLocal.maxCore) || 0);
    const deltaPendiente = Number(baseLocal.localCoreDelta) || 0;
    const saldoRemoto = Number(baseRemota.coreBalance) || 0;
    const coreBalance = clampSaldoConTope(saldoRemoto + deltaPendiente, maxCore);

    const localMasReciente = (Number(baseLocal.updatedAt) || 0) >= (Number(baseRemota.updatedAt) || 0);

    return {
        ...baseRemota,
        tabActiva: baseLocal.tabActiva || baseRemota.tabActiva || 'habits',
        guideHp: localMasReciente ? baseLocal.guideHp : baseRemota.guideHp,
        guideMp: localMasReciente ? baseLocal.guideMp : baseRemota.guideMp,
        maxCore,
        coreBalance,
        localCoreDelta: 0,
        habits: unirListasPorId(baseRemota.habits, baseLocal.habits, h => ({
            ...h,
            guideLog: Array.isArray(h.guideLog) ? h.guideLog.slice(-5) : []
        })),
        tasks: unirListasPorId(baseRemota.tasks, baseLocal.tasks),
        products: unirListasPorId(baseRemota.products, baseLocal.products),
        milestones: unirListasPorId(baseRemota.milestones, baseLocal.milestones),
        updatedAt: Math.max(Number(remotoTs) || 0, Number(baseLocal.updatedAt) || 0, Date.now())
    };
}

async function obtenerTokenValido() {
    if (!sbSession || !sbSession.access_token) return null;

    const ahoraSeg = Math.floor(Date.now() / 1000);
    if (sbSession.expires_at && (sbSession.expires_at - ahoraSeg) < 60 && sbSession.refresh_token) {
        try {
            const resp = await fetch(`${SUPABASE_CONFIG.url}/auth/v1/token?grant_type=refresh_token`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'apikey': SUPABASE_CONFIG.anonKey
                },
                body: JSON.stringify({ refresh_token: sbSession.refresh_token })
            });

            if (resp.ok) {
                const ref = await resp.json();
                const actualizada = {
                    access_token: ref.access_token,
                    refresh_token: ref.refresh_token ?? sbSession.refresh_token,
                    expires_at: ref.expires_at,
                    user: ref.user || sbSession.user
                };
                guardarSesionSupabase(actualizada, { resetEpoch: false });
                return actualizada.access_token;
            }
        } catch {
            // Si hay fallo temporal de red, devolvemos el token actual
        }
    }

    return sbSession.access_token;
}

async function loginSupabase(usuarioOEmail, password) {
    if (
        !SUPABASE_CONFIG.url ||
        !SUPABASE_CONFIG.anonKey ||
        SUPABASE_CONFIG.url.includes('TU_PROYECTO') ||
        SUPABASE_CONFIG.anonKey.includes('TU_ANON_KEY')
    ) {
        setFeedbackCloud('Configura url y anonKey en supabase.js antes de entrar.', true);
        return false;
    }

    const email = normalizarIdentificadorUsuario(usuarioOEmail);
    if (!email || !password) {
        setFeedbackCloud('Introduce usuario/correo y contraseña.', true);
        return false;
    }

    cancelarEscriturasPendientes();
    guardarUsuarioHidratado(null);
    setEstadoCloudTexto('☁️ ...');
    setFeedbackCloud('Conectando...');

    try {
        const resp = await fetch(`${SUPABASE_CONFIG.url}/auth/v1/token?grant_type=password`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'apikey': SUPABASE_CONFIG.anonKey
            },
            body: JSON.stringify({ email, password })
        });

        const data = await resp.json();
        if (!resp.ok) {
            setEstadoCloudTexto('☁️ Local');
            setFeedbackCloud('Credenciales incorrectas o registro deshabilitado.', true);
            return false;
        }

        guardarSesionSupabase({
            access_token: data.access_token,
            refresh_token: data.refresh_token,
            expires_at: data.expires_at,
            user: data.user
        });

        setFeedbackCloud('Sesión iniciada. Cargando guardado desde Supabase...');
        await cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false, mergeAditivo: true });
        return true;
    } catch {
        setEstadoCloudTexto('☁️ Local');
        setFeedbackCloud('Error de red al conectar con Supabase.', true);
        return false;
    }
}

function logoutSupabase() {
    cloudEpoch += 1;
    cancelarEscriturasPendientes();
    guardarUsuarioHidratado(null);
    guardarSesionSupabase(null);
    setFeedbackCloud('Sesión cerrada. Guardado local activo.');
}

async function descargarEstadoRemoto(token, userId) {
    const endpoint = `${SUPABASE_CONFIG.url}/rest/v1/user_core_state?user_id=eq.${encodeURIComponent(userId)}&select=payload,updated_at`;
    const resp = await fetch(endpoint, {
        method: 'GET',
        headers: {
            'apikey': SUPABASE_CONFIG.anonKey,
            'Authorization': `Bearer ${token}`
        }
    });

    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} al leer user_core_state`);
    }

    const filas = await resp.json();
    return Array.isArray(filas) && filas.length > 0 ? filas[0] : null;
}

async function subirEstadoLocal(token, userId) {
    if (!cloudEnabled || !navigator.onLine) return;
    if (!token || cloudPullPromise) return;
    if (cloudHydratedUserId !== userId) return;
    if (typeof state === 'undefined' || !state) return;

    const endpoint = `${SUPABASE_CONFIG.url}/rest/v1/user_core_state?on_conflict=user_id`;
    const payloadLimpio = structuredClone(state);
    payloadLimpio.localCoreDelta = 0;
    payloadLimpio.guideHp = clampPctCloud(payloadLimpio.guideHp, 100);
    payloadLimpio.guideMp = clampPctCloud(payloadLimpio.guideMp, 100);
    const tsLocal = Number(payloadLimpio.updatedAt) || Date.now();

    const resp = await fetch(endpoint, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            'apikey': SUPABASE_CONFIG.anonKey,
            'Authorization': `Bearer ${token}`,
            'Prefer': 'resolution=merge-duplicates,return=minimal'
        },
        body: JSON.stringify([{
            user_id: userId,
            payload: payloadLimpio,
            updated_at: tsLocal
        }])
    });

    if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} al guardar en user_core_state`);
    }

    state.localCoreDelta = 0;
    if (typeof STORAGE_KEY !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    }
}

function aplicarEstadoEnMemoria(nuevoEstado, feedback = 'Datos cargados desde Supabase.') {
    if (typeof STORAGE_KEY !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(nuevoEstado));
    }
    state = typeof cargarEstado === 'function' ? cargarEstado() : nuevoEstado;
    if (typeof recargarManaDiarioSiCorresponde === 'function') {
        recargarManaDiarioSiCorresponde();
    }
    if (typeof geminiCurrentMp !== 'undefined') {
        geminiCurrentMp = state.guideMp;
    }
    if (typeof ultimoCoreMostrado !== 'undefined') {
        ultimoCoreMostrado = state.coreBalance;
    }
    if (typeof renderTodo === 'function') {
        renderTodo(feedback);
    } else if (typeof actualizarBurbujasHUD === 'function') {
        actualizarBurbujasHUD();
    }
    cancelarEscriturasPendientes();
}

function aplicarEstadoRemoto(remoto) {
    const remotoTs = Number(remoto.updated_at) || 0;
    const fusionado = normalizarPayloadRemoto(remoto.payload, remotoTs);
    fusionado.localCoreDelta = 0;
    aplicarEstadoEnMemoria(fusionado, 'Datos cargados desde Supabase.');
}

async function cargarSoloDesdeSupabase(opciones = {}) {
    const { permitirSubidaSiNoExiste = false, mergeAditivo = false } = opciones;
    const epochActual = cloudEpoch;

    if (!cloudEnabled) {
        refrescarUIcloud();
        return null;
    }

    const token = await obtenerTokenValido();
    const userId = sbSession?.user?.id;
    if (!token || !userId) {
        refrescarUIcloud();
        return null;
    }

    if (cloudPullPromise) {
        return cloudPullPromise;
    }

    cancelarEscriturasPendientes();
    setEstadoCloudTexto('☁️ ...');

    cloudPullPromise = (async () => {
        if (!navigator.onLine) {
            setEstadoCloudTexto('☁️ Offline');
            setFeedbackCloud('Sin conexión. No se puede leer ni sobrescribir Supabase.');
            return null;
        }

        cloudBusy = true;
        try {
            const snapshotLocal = typeof state !== 'undefined' ? structuredClone(state) : null;
            const remoto = await descargarEstadoRemoto(token, userId);
            if (epochActual !== cloudEpoch) return null;

            if (remoto && remoto.payload !== undefined && remoto.payload !== null) {
                if (mergeAditivo && snapshotLocal && estadoTieneDatos(snapshotLocal)) {
                    const combinado = fusionarEstadoAditivo(remoto.payload, snapshotLocal, remoto.updated_at);
                    aplicarEstadoEnMemoria(combinado, 'Datos combinados con Supabase.');
                    guardarUsuarioHidratado(userId);
                    await subirEstadoLocal(token, userId);
                    setFeedbackCloud('Datos locales combinados con Supabase.');
                } else {
                    aplicarEstadoRemoto(remoto);
                    guardarUsuarioHidratado(userId);
                    setFeedbackCloud('Cargado desde Supabase.');
                }
                setEstadoCloudTexto('☁️ OK');
                return remoto;
            }

            guardarUsuarioHidratado(userId);

            if (permitirSubidaSiNoExiste && estadoTieneDatos(state)) {
                await subirEstadoLocal(token, userId);
                setFeedbackCloud('Fila inicial creada en Supabase.');
            } else {
                setFeedbackCloud('Cuenta sin guardado previo en Supabase.');
            }
            setEstadoCloudTexto('☁️ OK');
            return null;
        } catch (err) {
            console.error('[SchedulerR1 Cloud]', err);
            setEstadoCloudTexto('☁️ Error');
            setFeedbackCloud('Error al leer Supabase. No se ha sobrescrito la nube.', true);
            return null;
        } finally {
            cloudBusy = false;
            cancelarEscriturasPendientes();
            cloudPullPromise = null;
        }
    })();

    return cloudPullPromise;
}

async function sincronizarConNube(opciones = {}) {
    const { forzarLectura = false, soloLecturaInicial = false } = opciones;
    const userId = sbSession?.user?.id;

    if (!cloudEnabled || !sbSession?.access_token || !userId) {
        refrescarUIcloud();
        return;
    }

    if (cloudPullPromise) {
        await cloudPullPromise;
        if (soloLecturaInicial) return;
    }

    if (cloudHydratedUserId !== userId || forzarLectura || soloLecturaInicial) {
        await cargarSoloDesdeSupabase({
            permitirSubidaSiNoExiste: !soloLecturaInicial,
            mergeAditivo: cloudHydratedUserId !== userId
        });
        if (soloLecturaInicial) return;
    }

    if (!navigator.onLine) {
        setEstadoCloudTexto('☁️ Offline');
        setFeedbackCloud('Sin conexión. Los cambios quedan guardados en local.');
        return;
    }

    if (cloudBusy) {
        cloudPendingPush = true;
        return;
    }

    cloudBusy = true;
    setEstadoCloudTexto('☁️ Sync...');

    try {
        const token = await obtenerTokenValido();
        if (!token) throw new Error('Sesión sin token válido');

        const remoto = await descargarEstadoRemoto(token, userId);
        const localTs = Number(state.updatedAt) || 0;
        const remotoTs = remoto ? Number(remoto.updated_at) || 0 : 0;

        if (remoto && remoto.payload && remotoTs > localTs) {
            aplicarEstadoRemoto(remoto);
            setFeedbackCloud('Sincronizado desde la nube.');
        } else if (!remoto || localTs > remotoTs) {
            await subirEstadoLocal(token, userId);
            setFeedbackCloud('Cambios subidos a Supabase.');
        } else {
            setFeedbackCloud('Sincronización exitosa online');
        }

        setEstadoCloudTexto('☁️ OK');
    } catch (err) {
        console.error('[SchedulerR1 Cloud]', err);
        setEstadoCloudTexto('☁️ Error');
        setFeedbackCloud('Revisa las credenciales, la base de datos y RLS.', true);
    } finally {
        cloudBusy = false;
        if (cloudPendingPush && cloudHydratedUserId === userId && !cloudPullPromise) {
            cloudPendingPush = false;
            programarGuardadoNube();
        }
    }
}

function programarGuardadoNube() {
    const userId = sbSession?.user?.id;
    if (!cloudEnabled || !sbSession?.access_token || !userId) return;

    if (cloudPullPromise || cloudHydratedUserId !== userId) {
        return;
    }

    if (cloudTimer) clearTimeout(cloudTimer);
    setEstadoCloudTexto('☁️ ...');

    const epochProgramado = cloudEpoch;
    cloudTimer = setTimeout(async () => {
        if (epochProgramado !== cloudEpoch) return;
        if (cloudPullPromise || cloudHydratedUserId !== sbSession?.user?.id) return;

        if (!navigator.onLine) {
            setEstadoCloudTexto('☁️ Offline');
            return;
        }
        if (cloudBusy) {
            cloudPendingPush = true;
            return;
        }

        cloudBusy = true;
        try {
            const token = await obtenerTokenValido();
            if (!token) throw new Error('Sesión sin token válido');
            await subirEstadoLocal(token, sbSession.user.id);
            setEstadoCloudTexto('☁️ OK');
            setFeedbackCloud('Guardado en la nube.');
        } catch (err) {
            console.error('[SchedulerR1 Cloud]', err);
            setEstadoCloudTexto('☁️ Error');
            setFeedbackCloud('Error al subir cambios a Supabase.', true);
        } finally {
            cloudBusy = false;
            if (cloudPendingPush && cloudHydratedUserId === sbSession?.user?.id && !cloudPullPromise) {
                cloudPendingPush = false;
                programarGuardadoNube();
            }
        }
    }, CLOUD_DEBOUNCE_MS);
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cloudEnabled && sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false, mergeAditivo: false });
    }
});

window.addEventListener('online', () => {
    if (cloudEnabled && sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false, mergeAditivo: false });
    }
});

window.addEventListener('DOMContentLoaded', () => {
    refrescarUIcloud();
    if (cloudEnabled && sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false, mergeAditivo: false });
    }
});


// ### Nota rápida sobre la `anonKey`
// En el archivo aparece `sb_publishable_...` en `SUPABASE_CONFIG`[cite: 13]; si tu proyecto usa RLS estricta por `auth.uid()` en `user_core_state`, no hay problema con tenerla en cliente, pero asegúrate de que la política de `INSERT`/`UPDATE` exige `user_id = auth.uid()`.