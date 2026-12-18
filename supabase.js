const SUPABASE_CONFIG = {
    url: 'https://vbdsgmegipaeunxvresh.supabase.co',
    anonKey: 'sb_publishable_MyhsgHPWheIFOpYAH5l85A_xTMn8Qzh'
};

const SUPABASE_SESSION_KEY = 'rabbit_core_supabase_session_v1';
const SUPABASE_PREF_KEY = 'rabbit_core_cloud_enabled_v1';
const CLOUD_DEBOUNCE_MS = 1200;

let sbSession = cargarSesionSupabase();
let cloudEnabled = cargarPreferenciaCloud();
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

function guardarSesionSupabase(sesion) {
    sbSession = sesion;
    if (sesion) {
        localStorage.setItem(SUPABASE_SESSION_KEY, JSON.stringify(sesion));
    } else {
        localStorage.removeItem(SUPABASE_SESSION_KEY);
    }
    refrescarUIcloud();
}

function setCloudEnabled(activa) {
    cloudEnabled = Boolean(activa);
    localStorage.setItem(SUPABASE_PREF_KEY, String(cloudEnabled));
    refrescarUIcloud();
    if (cloudEnabled && sbSession?.access_token) {
        sincronizarConNube();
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
    // Si escribes solo "core", completa automáticamente "@scheduler.local"
    return limpio.includes('@') ? limpio : `${limpio}@scheduler.local`;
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

        setFeedbackCloud('Sesión iniciada. Sincronizando...');
        await sincronizarConNube();
        return true;
    } catch {
        setEstadoCloudTexto('☁️ Local');
        setFeedbackCloud('Error de red al conectar con Supabase.', true);
        return false;
    }
}

function logoutSupabase() {
    if (cloudTimer) clearTimeout(cloudTimer);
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

async function sincronizarConNube() {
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
        const remoto = await descargarEstadoRemoto(token, userId);
        const localTs = Number(state.updatedAt) || 0;
        const remotoTs = remoto ? Number(remoto.updated_at) || 0 : 0;

        if (remoto && remoto.payload && remotoTs > localTs) {
            const fusionado = {
                ...structuredClone(estadoInicial),
                ...remoto.payload,
                updatedAt: remotoTs
            };
            localStorage.setItem(STORAGE_KEY, JSON.stringify(fusionado));
            state = cargarEstado();
            if (typeof ultimoCoreMostrado !== 'undefined') {
                ultimoCoreMostrado = state.coreBalance;
            }
            renderTodo('Datos actualizados desde la nube.');
            setFeedbackCloud('Sincronizado desde la nube.');
        } else if (!remoto || localTs > remotoTs) {
            await subirEstadoLocal(token, userId);
            setFeedbackCloud('Copia local subida a la nube.');
        } else {
            setFeedbackCloud('Sincronización exitosa online');
        }

        setEstadoCloudTexto('☁️ OK');
    } catch (err) {
        console.error('[SchedulerR1 Cloud]', err);
        setEstadoCloudTexto('☁️ Error');
        setFeedbackCloud('Revisa las credenciales la base de datos y RLS.', true);
    } finally {
        cloudBusy = false;
        if (cloudPendingPush) {
            cloudPendingPush = false;
            programarGuardadoNube();
        }
    }
}

function programarGuardadoNube() {
    if (!cloudEnabled || !sbSession?.access_token || !sbSession?.user?.id) return;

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
        sincronizarConNube();
    }
});