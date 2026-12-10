import client from '../api/client';

// La sesion dura lo que dura el token (30 min en el backend). Mientras la persona
// use la pagina (clics, teclas, scroll, mouse) se pide uno nuevo; las consultas
// automaticas (notificaciones, recargas) no cuentan, asi una pestana olvidada si se cierra.
const REVISAR_CADA_MS = 30 * 1000;
const RENOVAR_DESPUES_DE_MS = 60 * 1000; // como mucho una renovacion por minuto
const EVENTOS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove', 'scroll'];

// Momento (ms) en que vence el token, leido de su campo exp
const vencimientoDe = (token) => {
  try {
    const carga = token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
    return JSON.parse(atob(carga)).exp * 1000;
  } catch {
    return 0;
  }
};

export const cerrarPorInactividad = () => {
  localStorage.removeItem('access_token');
  window.location.href = '/login?expirada=1';
};

/** Empieza a vigilar la sesion; devuelve la funcion que la detiene. */
export function vigilarSesion() {
  let ultimaActividad = Date.now();
  let ultimaRenovacion = Date.now();
  let renovando = false;

  const anotarActividad = () => { ultimaActividad = Date.now(); };

  const revisar = async () => {
    const token = localStorage.getItem('access_token');
    if (!token) return;
    const ahora = Date.now();
    if (ahora >= vencimientoDe(token)) {
      cerrarPorInactividad();
      return;
    }
    const huboActividad = ultimaActividad > ultimaRenovacion;
    if (!huboActividad || renovando || ahora - ultimaRenovacion < RENOVAR_DESPUES_DE_MS) return;
    renovando = true;
    try {
      const { data } = await client.post('/auth/renovar');
      // Otra pestana pudo cerrar sesion mientras tanto
      if (localStorage.getItem('access_token')) localStorage.setItem('access_token', data.access_token);
      ultimaRenovacion = Date.now();
    } catch {
      // Un 401 lo maneja el cliente (va al login); otro error se reintenta en la siguiente revision
    } finally {
      renovando = false;
    }
  };

  // Al volver a la pestana (o al despertar el equipo) se revisa de una vez
  const alVolver = () => { if (document.visibilityState === 'visible') revisar(); };

  EVENTOS.forEach((e) => window.addEventListener(e, anotarActividad, { passive: true, capture: true }));
  document.addEventListener('visibilitychange', alVolver);
  const intervalo = setInterval(revisar, REVISAR_CADA_MS);

  return () => {
    EVENTOS.forEach((e) => window.removeEventListener(e, anotarActividad, { capture: true }));
    document.removeEventListener('visibilitychange', alVolver);
    clearInterval(intervalo);
  };
}
