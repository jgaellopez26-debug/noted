// Nudge - inicio de sesión y sincronización con Supabase
const SUPABASE_URL ="https://vzjfdgwxpjaifksqrrle.supabase.co";
const SUPABASE_KEY = "sb_publishable_myL00iQAdGMyp5nFSHjHYA_BHERHn4i";
const sb = supabase.createClient(SUPABASE_URL, SUPABASE_KEY);

let usuario = null;

// ---------- Iniciar sesión, crear cuenta y salir ----------
const pantallaLogin = document.getElementById("login");
const formLogin = document.getElementById("formLogin");
const loginEmail = document.getElementById("loginEmail");
const loginPass = document.getElementById("loginPass");
const loginMsg = document.getElementById("loginMsg");

function traducir(mensaje) {
    if (mensaje.includes("Invalid login credentials")) return "Correo o contraseña incorrectos";
    if (mensaje.includes("at least 6")) return "La contraseña debe tener al menos 6 caracteres";
    if (mensaje.includes("already registered")) return "Ese correo ya tiene cuenta, inicia sesión";
    if (mensaje.includes("Email not confirmed")) return "Confirma tu correo antes de entrar";
    if (mensaje.includes("Anonymous sign-ins are disabled")) return "El acceso como invitado no está activado";
    return "Algo salió mal: " + mensaje;
}

formLogin.addEventListener("submit", async e => {
    e.preventDefault();
    loginMsg.textContent = "Entrando...";
    const { error } = await sb.auth.signInWithPassword({
        email: loginEmail.value.trim(),
        password: loginPass.value
    });
    loginMsg.textContent = error ? traducir(error.message) : "";
});

document.getElementById("btnCrear").addEventListener("click", async () => {
    if (!formLogin.reportValidity()) return;
    loginMsg.textContent = "Creando cuenta...";
    const { data, error } = await sb.auth.signUp({
        email: loginEmail.value.trim(),
        password: loginPass.value
    });
    if (error) {
        loginMsg.textContent = traducir(error.message);
    } else if (!data.session) {
        loginMsg.textContent = "Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.";
    } else {
        loginMsg.textContent = "";
    }
});

// Entrar como invitado (sin correo)
document.getElementById("btnInvitado").addEventListener("click", async () => {
    loginMsg.textContent = "Entrando como invitado...";
    const { error } = await sb.auth.signInAnonymously();
    loginMsg.textContent = error ? traducir(error.message) : "";
});

// Un invitado pierde sus tareas al salir, así que se le avisa antes
function confirmarSalida() {
    if (usuario && usuario.is_anonymous) {
        return confirm("Eres invitado: si sales, pierdes tus tareas. ¿Salir de todos modos?");
    }
    return true;
}

document.getElementById("btnSalir").addEventListener("click", async () => {
    if (!confirmarSalida()) return;
    await sb.auth.signOut();
});

// ---------- Saber si hay sesión ----------
function limpiarLocal() {
    clearInterval(timer);
    timer = null;
    localStorage.removeItem("nudge_tareas");
    localStorage.removeItem("nudge_sesiones");
    localStorage.removeItem("nudge_enfoque");
    tareas = [];
    enfoque = null;
    render();
    llenarSelector();
    pintarEnfoque();
    pintarProgreso();
}

sb.auth.onAuthStateChange((evento, sesion) => {
    usuario = sesion ? sesion.user : null;
    pantallaLogin.hidden = !!usuario;

    if (evento === "SIGNED_OUT") limpiarLocal();

    if (usuario && (evento === "INITIAL_SESSION" || evento === "SIGNED_IN")) {
        setTimeout(cargarNube, 0);
    }
});

// ---------- Sincronización ----------
function aLocal(iso) {
    const d = new Date(iso);
    const dos = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
}

async function cargarNube() {
    if (!usuario) return;

    const { data: remotas, error } = await sb.from("tareas").select("*");
    if (error) { console.error(error); return; }
    const { data: remotasSes, error: errorSes } = await sb.from("sesiones").select("*");
    if (errorSes) { console.error(errorSes); return; }

    if (remotas.length === 0 && tareas.length > 0) {
        await subirTodo();
    } else {
        tareas = remotas.map(r => ({
            id: Number(r.id),
            titulo: r.titulo,
            categoria: r.categoria || "",
            cuando: r.cuando ? aLocal(r.cuando) : "",
            repite: r.repite || "no",
            hecha: r.hecha,
            hechaEn: r.hecha_en ? new Date(r.hecha_en).getTime() : null,
            subtareas: Array.isArray(r.subtareas) ? r.subtareas : [],
            prioridad: !!r.prioridad,
            orden: Number(r.orden) || 0
        })).sort((a, b) => a.orden - b.orden || b.id - a.id);
        localStorage.setItem("nudge_tareas", JSON.stringify(tareas));
    }

    const locales = JSON.parse(localStorage.getItem("nudge_sesiones") || "[]");
    if (remotasSes.length === 0 && locales.length > 0) {
        await sb.from("sesiones").upsert(
            locales.map(s => ({
                user_id: usuario.id,
                fin: new Date(s.fin).toISOString(),
                ms: s.ms
            })),
            { onConflict: "user_id,fin" }
        );
    } else {
        const lista = remotasSes.map(s => ({
            fin: new Date(s.fin).getTime(),
            ms: Number(s.ms)
        }));
        localStorage.setItem("nudge_sesiones", JSON.stringify(lista));
    }

    render();
    llenarSelector();
    pintarProgreso();
}

async function subirTodo() {
    if (!usuario) return;

    const filas = tareas.map((t, i) => ({
        user_id: usuario.id,
        id: t.id,
        titulo: t.titulo,
        categoria: t.categoria || "",
        cuando: t.cuando ? new Date(t.cuando).toISOString() : null,
        repite: t.repite || "no",
        hecha: !!t.hecha,
        hecha_en: t.hechaEn ? new Date(t.hechaEn).toISOString() : null,
        subtareas: t.subtareas || [],
        prioridad: !!t.prioridad,
        orden: i
    }));

    if (filas.length) {
        const { error } = await sb.from("tareas").upsert(filas, { onConflict: "user_id,id" });
        if (error) console.error(error);
    }

    const { data: nube } = await sb.from("tareas").select("id");
    const locales = new Set(tareas.map(t => t.id));
    const sobran = (nube || []).map(r => Number(r.id)).filter(id => !locales.has(id));
    if (sobran.length) {
        const { error } = await sb.from("tareas").delete().in("id", sobran);
        if (error) console.error(error);
    }
}

let esperaSync = null;
window.nudgeSync = function () {
    clearTimeout(esperaSync);
    esperaSync = setTimeout(subirTodo, 600);
};

window.nudgeSesion = async function (fin, ms) {
    if (!usuario) return;
    const { error } = await sb.from("sesiones").upsert(
        { user_id: usuario.id, fin: new Date(fin).toISOString(), ms: ms },
        { onConflict: "user_id,fin" }
    );
    if (error) console.error(error);
};
// ---------- Ajustes ----------
const ajCorreo = document.getElementById("ajCorreo");
const ajAvatar = document.getElementById("ajAvatar");
const ajNombre = document.getElementById("ajNombre");
const ajMsg = document.getElementById("ajMsg");
const saludo = document.getElementById("saludo");
const cardPass = document.getElementById("cardPass");

function mensajeAj(texto) {
    ajMsg.textContent = texto;
    setTimeout(() => {
        if (ajMsg.textContent === texto) ajMsg.textContent = "";
    }, 3500);
}

function pintarCuenta() {
    const meta = usuario && usuario.user_metadata ? usuario.user_metadata : {};
    const nombre = meta.nombre || "";
    const correo = usuario ? usuario.email : "";
    const esInvitado = !!(usuario && usuario.is_anonymous);

    ajCorreo.textContent = esInvitado ? "Invitado (solo en este aparato)" : correo;
    ajNombre.value = nombre;
    ajAvatar.textContent = (nombre || (esInvitado ? "Invitado" : correo) || "N").charAt(0).toUpperCase();
    saludo.textContent = nombre ? "Hola, " + nombre : "";
    cardPass.hidden = esInvitado;
}

sb.auth.onAuthStateChange(() => pintarCuenta());

document.getElementById("formNombre").addEventListener("submit", async e => {
    e.preventDefault();
    const { error } = await sb.auth.updateUser({ data: { nombre: ajNombre.value.trim() } });
    mensajeAj(error ? "No se pudo guardar el nombre" : "Nombre guardado");
});

document.getElementById("formPass").addEventListener("submit", async e => {
    e.preventDefault();
    const nueva = document.getElementById("ajPass").value;
    const repite = document.getElementById("ajPass2").value;
    if (nueva !== repite) {
        mensajeAj("Las contraseñas no coinciden");
        return;
    }
    const { error } = await sb.auth.updateUser({ password: nueva });
    if (error) {
        mensajeAj(traducir(error.message));
        return;
    }
    e.target.reset();
    mensajeAj("Contraseña actualizada");
});

document.getElementById("btnCambiar").addEventListener("click", async () => {
    if (!confirmarSalida()) return;
    await sb.auth.signOut();
    loginEmail.value = "";
    loginPass.value = "";
    setTimeout(() => loginEmail.focus(), 150);
});

document.getElementById("btnBorrarTodo").addEventListener("click", () => {
    if (!confirm("¿Borrar todas tus tareas? Esto no se puede deshacer.")) return;
    tareas = [];
    guardar();
    render();
    llenarSelector();
    pintarProgreso();
    mensajeAj("Tareas borradas");
});

// ---------- Notificaciones ----------
// Pega aquí tu llave PÚBLICA de VAPID (la privada NUNCA va aquí)
const VAPID_PUBLICA = "BH_HEawDKEG6mPDeNmXl5k7m9uMkuonvbogrj_JnrCcVLTbkZg2H8P5uR_myp5n3gzlt-4cS2JKtF7KCw6ttI1Q";

const btnNotif = document.getElementById("btnNotif");
const notifEstado = document.getElementById("notifEstado");

function llaveABytes(base64) {
    const relleno = "=".repeat((4 - base64.length % 4) % 4);
    const b64 = (base64 + relleno).replace(/-/g, "+").replace(/_/g, "/");
    const crudo = atob(b64);
    return Uint8Array.from(crudo, c => c.charCodeAt(0));
}

function notifSoportada() {
    return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}

async function registroSW() {
    const reg = (await navigator.serviceWorker.getRegistration()) ||
        (await navigator.serviceWorker.register("sw.js"));
    await navigator.serviceWorker.ready;
    return reg;
}

async function pintarNotif() {
    if (!notifSoportada()) {
        btnNotif.disabled = true;
        btnNotif.textContent = "No disponible";
        notifEstado.textContent = "Este navegador no permite notificaciones.";
        return;
    }
    if (Notification.permission === "denied") {
        btnNotif.disabled = true;
        btnNotif.textContent = "Bloqueadas";
        notifEstado.textContent = "Las bloqueaste en el navegador. Para activarlas, cambia el permiso del sitio en la configuración del navegador.";
        return;
    }
    const reg = await navigator.serviceWorker.getRegistration();
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    const activa = !!sub && Notification.permission === "granted";
    btnNotif.disabled = false;
    btnNotif.textContent = activa ? "Desactivar notificaciones" : "Activar notificaciones";
    notifEstado.textContent = activa
        ? "Las notificaciones están activas en este aparato."
        : "Recibe avisos de tus tareas aunque la app esté cerrada.";
}

async function activarNotif() {
    if (VAPID_PUBLICA.startsWith("PEGA_AQUI")) {
        mensajeAj("Falta poner la llave pública en auth.js");
        return;
    }
    if (!usuario) {
        mensajeAj("Inicia sesión para activar las notificaciones");
        return;
    }
    const permiso = await Notification.requestPermission();
    if (permiso !== "granted") {
        mensajeAj("No diste permiso para las notificaciones");
        await pintarNotif();
        return;
    }
    try {
        const reg = await registroSW();
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
            sub = await reg.pushManager.subscribe({
                userVisibleOnly: true,
                applicationServerKey: llaveABytes(VAPID_PUBLICA)
            });
        }
        const datos = sub.toJSON();
        const { error } = await sb.from("suscripciones").upsert(
            {
                user_id: usuario.id,
                endpoint: datos.endpoint,
                p256dh: datos.keys.p256dh,
                auth: datos.keys.auth
            },
            { onConflict: "user_id,endpoint" }
        );
        if (error) throw error;
        reg.showNotification("Noted", {
            body: "Notificaciones activadas",
            icon: "icon-192.png"
        });
        mensajeAj("Notificaciones activadas");
    } catch (err) {
        console.error(err);
        mensajeAj("No se pudieron activar las notificaciones");
    }
    await pintarNotif();
}

async function desactivarNotif() {
    try {
        const reg = await navigator.serviceWorker.getRegistration();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
            const endpoint = sub.endpoint;
            await sub.unsubscribe();
            if (usuario) {
                await sb.from("suscripciones").delete().eq("endpoint", endpoint);
            }
        }
        mensajeAj("Notificaciones desactivadas");
    } catch (err) {
        console.error(err);
        mensajeAj("No se pudieron desactivar");
    }
    await pintarNotif();
}

btnNotif.addEventListener("click", async () => {
    const reg = notifSoportada() ? await navigator.serviceWorker.getRegistration() : null;
    const sub = reg ? await reg.pushManager.getSubscription() : null;
    if (sub && Notification.permission === "granted") {
        await desactivarNotif();
    } else {
        await activarNotif();
    }
});

pintarNotif();
