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
        guardarUsuarioHidratado(null);
    }

    refrescarUIcloud();
}

function setCloudEnabled(activa) {
    cloudEnabled = Boolean(activa);
    localStorage.setItem(SUPABASE_PREF_KEY, String(cloudEnabled));
    refrescarUIcloud();
    if (cloudEnabled && sbSession?.access_token) {
        sincronizarConNube({ forzarLectura: true });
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
    const base = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
    const habits = Array.isArray(base.habits)
        ? base.habits.map(h => ({
            ...h,
            guideLog: Array.isArray(h.guideLog) ? h.guideLog.slice(-5) : []
        }))
        : [];

    return {
        ...structuredClone(estadoInicial),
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

    if (cloudTimer) {
        clearTimeout(cloudTimer);
        cloudTimer = null;
    }
    cloudPendingPush = false;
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

        setFeedbackCloud('Sesión iniciada. Cargando guardado de Supabase...');
        await sincronizarConNube({ forzarLectura: true, soloLecturaInicial: true });
        return true;
    } catch {
        setEstadoCloudTexto('☁️ Local');
        setFeedbackCloud('Error de red al conectar con Supabase.', true);
        return false;
    }
}

function logoutSupabase() {
    if (cloudTimer) {
        clearTimeout(cloudTimer);
        cloudTimer = null;
    }
    cloudPendingPush = false;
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
    // Barrera dura: jamás escribir si este usuario aún no ha completado su lectura inicial
    if (cloudHydratedUserId !== userId) {
        return;
    }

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

    localStorage.setItem(STORAGE_KEY, JSON.stringify(fusionado));
    state = cargarEstado();
    if (typeof ultimoCoreMostrado !== 'undefined') {
        ultimoCoreMostrado = state.coreBalance;
    }
    renderTodo('Datos cargados desde Supabase.');
}

async function sincronizarConNube(opciones = {}) {
    const { forzarLectura = false, soloLecturaInicial = false } = opciones;

    if (!cloudEnabled) {
        refrescarUIcloud();
        return;
    }

    const token = await obtenerTokenValido();
    const userId = sbSession?.user?.id;
    if (!token || !userId) {
        refrescarUIcloud();
        return;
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
        const yaHidratado = cloudHydratedUserId === userId;

        // 1. Siempre leer primero si no se ha hidratado este usuario o si se fuerza lectura
        if (!yaHidratado || forzarLectura || soloLecturaInicial) {
            const remoto = await descargarEstadoRemoto(token, userId);

            if (remoto && remoto.payload) {
                aplicarEstadoRemoto(remoto);
                guardarUsuarioHidratado(userId);
                setFeedbackCloud('Cargado desde Supabase.');
                setEstadoCloudTexto('☁️ OK');
                return;
            }

            // No existe fila en Supabase para este usuario: marcamos hidratado
            guardarUsuarioHidratado(userId);

            if (estadoTieneDatos(state)) {
                await subirEstadoLocal(token, userId);
                setFeedbackCloud('Fila inicial creada en Supabase.');
            } else {
                setFeedbackCloud('Cuenta sin datos previos en Supabase.');
            }
            setEstadoCloudTexto('☁️ OK');
            return;
        }

        // 2. Ya hidratado: comparar marcas de tiempo con cuidado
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
        if (cloudPendingPush) {
            cloudPendingPush = false;
            if (cloudHydratedUserId === userId) {
                programarGuardadoNube();
            } else {
                sincronizarConNube({ forzarLectura: true });
            }
        }
    }
}

function programarGuardadoNube() {
    const userId = sbSession?.user?.id;
    if (!cloudEnabled || !sbSession?.access_token || !userId) return;

    // Nunca programar ni ejecutar un push antes de cargar lo que hay en Supabase
    if (cloudHydratedUserId !== userId) {
        sincronizarConNube({ forzarLectura: true, soloLecturaInicial: true });
        return;
    }

    if (cloudTimer) clearTimeout(cloudTimer);
    setEstadoCloudTexto('☁️ ...');

    cloudTimer = setTimeout(async () => {
        if (!navigator.onLine) {
            setEstadoCloudTexto('☁️ Offline');
            return;
        }
        if (cloudBusy) {
            cloudPendingPush = true;
            return;
        }
        if (cloudHydratedUserId !== sbSession?.user?.id) {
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
            if (cloudPendingPush) {
                cloudPendingPush = false;
                programarGuardadoNube();
            }
        }
    }, CLOUD_DEBOUNCE_MS);
}

document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && cloudEnabled && sbSession?.access_token) {
        sincronizarConNube();
    }
});

window.addEventListener('online', () => {
    if (cloudEnabled && sbSession?.access_token) {
        sincronizarConNube();
    }
});

window.addEventListener('DOMContentLoaded', () => {
    refrescarUIcloud();
    if (cloudEnabled && sbSession?.access_token) {
        sincronizarConNube({ forzarLectura: true, soloLecturaInicial: true });
    }
});