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

function guardarSesionSupabase(sesion) {
    const prevId = sbSession?.user?.id || null;
    const nextId = sesion?.user?.id || null;

    sbSession = sesion;
    if (sesion) {
        localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(sesion));
    } else {
        localStorage.removeItem(SUPABASE_SESSION_KEY);
    }

    if (prevId !== nextId || !nextId) {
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
        return;
    }
    if (sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false });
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
    return hayHabitos || hayTareas || hayTienda || haySaldo;
}

function normalizarPayloadRemoto(rawPayload, remotoTs) {
    const base = typeof rawPayload === 'string'
        ? (() => { try { return JSON.parse(rawPayload); } catch { return {}; } })()
        : (rawPayload && typeof rawPayload === 'object' ? rawPayload : {});

    const baseInicial = typeof estadoInicial !== 'undefined'
        ? structuredClone(estadoInicial)
        : { coreBalance: 0, maxCore: 100, habits: [], tasks: [], products: [] };

    const habits = Array.isArray(base.habits)
        ? base.habits.map(h => ({
            ...h,
            guideLog: Array.isArray(h.guideLog) ? h.guideLog.slice(-5) : []
        }))
        : [];

    return {
        ...baseInicial,
        ...base,
        habits,
        tasks: Array.isArray(base.tasks) ? base.tasks : [],
        products: Array.isArray(base.products) ? base.products : [],
        updatedAt: Math.max(Number(remotoTs) || 0, Number(base.updatedAt) || 0)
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
                    refresh_token: ref.refresh_token,
                    expires_at: ref.expires_at,
                    user: ref.user || sbSession.user
                };
                guardarSesionSupabase(actualizada);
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
        await cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false });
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
    if (cloudPullPromise) return;
    if (cloudHydratedUserId !== userId) return;

    const endpoint = `${SUPABASE_CONFIG.url}/rest/v1/user_core_state?on_conflict=user_id`;
    const payloadLimpio = structuredClone(state);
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
}

function aplicarEstadoRemoto(remoto) {
    const remotoTs = Number(remoto.updated_at) || 0;
    const fusionado = normalizarPayloadRemoto(remoto.payload, remotoTs);

    if (typeof STORAGE_KEY !== 'undefined') {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(fusionado));
    }
    state = typeof cargarEstado === 'function' ? cargarEstado() : fusionado;
    if (typeof ultimoCoreMostrado !== 'undefined') {
        ultimoCoreMostrado = state.coreBalance;
    }
    if (typeof renderTodo === 'function') {
        renderTodo('Datos cargados desde Supabase.');
    }
    cancelarEscriturasPendientes();
}

async function cargarSoloDesdeSupabase(opciones = {}) {
    const { permitirSubidaSiNoExiste = false } = opciones;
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
            const remoto = await descargarEstadoRemoto(token, userId);
            if (epochActual !== cloudEpoch) return null;

            if (remoto && remoto.payload !== undefined && remoto.payload !== null) {
                aplicarEstadoRemoto(remoto);
                guardarUsuarioHidratado(userId);
                setFeedbackCloud('Cargado desde Supabase.');
                setEstadoCloudTexto('☁️ OK');
                return remoto;
            }

            // Solo si la tabla no tiene fila para este usuario, marcamos hidratado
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

    // Regla estricta: si aún no está hidratado o se pide lectura, jamás escribir antes de leer
    if (cloudHydratedUserId !== userId || forzarLectura || soloLecturaInicial) {
        await cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: !soloLecturaInicial });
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

    // Bloqueo total mientras se lee o antes de haber cargado Supabase para este usuario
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
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false });
    }
});

window.addEventListener('online', () => {
    if (cloudEnabled && sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false });
    }
});

window.addEventListener('DOMContentLoaded', () => {
    refrescarUIcloud();
    if (cloudEnabled && sbSession?.access_token) {
        cargarSoloDesdeSupabase({ permitirSubidaSiNoExiste: false });
    }
});