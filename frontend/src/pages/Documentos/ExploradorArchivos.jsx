import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronLeft, ChevronRight, ChevronDown, LayoutGrid, List, Columns3, Search, FolderPlus, Sparkles, Lock,
  Upload, FileUp, FolderUp, Cloud, Star, PenLine, Info, Eye, Download, Share2, FolderOpen, History, Tag, Archive,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { buscarEnDocumentos, descargarArchivoDocumento, guardarArchivo } from '../../api/documentos';
import IconoArchivo from '../../components/ui/IconoArchivo';
import { TIPO_ARCHIVO } from '../../components/explorador/Explorador';
import IconoCarpeta from '../../components/ui/IconoCarpeta';
import { COLORES_CARPETA } from '../../utils/coloresCarpeta';
import { fechaRelativa, fechaCompleta, formatoTamano, claseArchivo, nombreArchivo } from '../../utils/formato';
import { useVistaGuardada } from '../../hooks/useVistaGuardada';
import { entradasDelDrop } from '../../utils/subidaLocal';
import styles from './ExploradorArchivos.module.css';

const VISTAS = [
  { id: 'iconos', nombre: 'Iconos', Icono: LayoutGrid },
  { id: 'lista', nombre: 'Lista', Icono: List },
  { id: 'columnas', nombre: 'Columnas', Icono: Columns3 },
];

// Cada elemento se identifica como "c:<id>" (carpeta) o "a:<id>" (archivo)
const claveCarpeta = (id) => `c:${id}`;
const claveArchivo = (id) => `a:${id}`;

// A partir de este largo, ademas de filtrar por nombre, se busca dentro del contenido con IA
const MIN_BUSQUEDA_CONTENIDO = 3;

// Filtro por tipo de la subbarra
const TIPOS = [
  { id: 'todos', nombre: 'Todos' },
  { id: 'documentos', nombre: 'Documentos', ext: ['doc', 'docx', 'odt', 'txt', 'rtf', 'md', 'ppt', 'pptx'] },
  { id: 'hojas', nombre: 'Hojas', ext: ['xls', 'xlsx', 'csv', 'ods'] },
  { id: 'pdf', nombre: 'PDF', ext: ['pdf'] },
  { id: 'imagenes', nombre: 'Imágenes', ext: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg'] },
];
const pasaTipo = (filtro, extension) => filtro === 'todos' || TIPOS.find((t) => t.id === filtro).ext.includes((extension || '').toLowerCase());

// Columnas de la lista; todas se ordenan tocando el encabezado
const COLUMNAS = [
  { id: 'nombre', titulo: 'Nombre' },
  { id: 'modificado', titulo: 'Modificado' },
  { id: 'por', titulo: 'Por' },
  { id: 'tamano', titulo: 'Tamaño' },
  { id: 'version', titulo: 'Versión' },
];

// Clave del explorador («c:ID» / «a:ID») a la que viaja al arrastrar («c:ID» / «d:ID»)
const claveArrastre = (clave) => (clave.startsWith('a:') ? `d:${clave.slice(2)}` : clave);

// Resalta en el fragmento las palabras buscadas
function Resaltado({ texto, consulta }) {
  const palabras = consulta.toLowerCase().split(/\s+/).filter((p) => p.length > 2)
    .map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!palabras.length) return texto;
  const partes = texto.split(new RegExp(`(${palabras.join('|')})`, 'gi'));
  return partes.map((parte, i) => (i % 2 ? <mark key={i}>{parte}</mark> : parte));
}

function InputRenombrar({ valorInicial, onGuardar, onCancelar }) {
  const ref = useRef(null);
  const terminado = useRef(false);
  useEffect(() => {
    ref.current?.focus();
    ref.current?.select();
  }, []);
  const terminar = (guardar) => {
    if (terminado.current) return;
    terminado.current = true;
    const valor = ref.current.value.trim();
    if (guardar && valor && valor !== valorInicial) onGuardar(valor);
    else onCancelar();
  };
  return (
    <input
      ref={ref}
      className={styles.renombrar}
      defaultValue={valorInicial}
      aria-label="Nuevo nombre"
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === 'Enter') terminar(true);
        if (e.key === 'Escape') terminar(false);
      }}
      onBlur={() => terminar(true)}
    />
  );
}

// Marcas junto al nombre: favorito, en edicion (bloqueado), restringido y etiquetas
const Marcas = ({ item, esCarpeta, favorito, etiquetasPorId, size = 12 }) => {
  const etiquetas = esCarpeta ? [] : (item.etiquetas || []).map((id) => etiquetasPorId.get(id)).filter(Boolean);
  return (
    <>
      {favorito && (
        <span className={styles.marca} title="Favorito"><Star size={size} className={styles.estrella} aria-label="Favorito" /></span>
      )}
      {!esCarpeta && item.bloqueado_por && (
        <span className={styles.marca} title={`${item.bloqueado_por} lo está editando`}>
          <PenLine size={size} className={styles.enEdicion} aria-label={`${item.bloqueado_por} lo está editando`} />
        </span>
      )}
      {!esCarpeta && item.restringido && (
        <span className={styles.marca} title="Restringido: solo gerentes y personas elegidas">
          <Lock size={size} className={styles.candado} aria-label="Restringido" />
        </span>
      )}
      {etiquetas.length > 0 && (
        <span className={styles.puntos} title={etiquetas.map((e) => e.nombre).join(', ')} aria-label={`Etiquetas: ${etiquetas.map((e) => e.nombre).join(', ')}`}>
          {etiquetas.map((e) => <span key={e.id} className={styles.punto} style={{ background: e.color }} />)}
        </span>
      )}
    </>
  );
};

/**
 * Explorador de archivos al estilo del Finder: vistas de iconos, lista y columnas,
 * atajos de teclado y menu contextual. Cada archivo aparece solo dentro de su carpeta (carpeta_id).
 */
export default function ExploradorArchivos({
  proyectoId,
  carpetaId,
  arbol,
  carpetasPorId,
  docActivoId,
  compacto,
  atajosActivos,
  navegacion,
  acciones,
  // Claves 'd:id' y 'c:id' con estrella del usuario
  favoritos = new Set(),
  etiquetasPorId = new Map(),
  usuarioId,
  esAdministrador = false,
  // Con nombre (Mis archivos o un area), la ruta empieza en la raiz y carpetaId null la muestra
  nombreRaiz = null,
  // Texto del lugar en el panel de informacion sin nada elegido (p. ej. «Solo tú lo ves»)
  notaLugar = null,
  // Mas filtros a la derecha de la subbarra (las etiquetas)
  extraSubbarra = null,
}) {
  const [vista, cambiarVista] = useVistaGuardada('helios.vistaArchivos', VISTAS.map((v) => v.id), 'lista');
  const [panelInfo, cambiarPanelInfo] = useVistaGuardada('helios.infoArchivos', ['si', 'no'], 'si');
  // Con el visor abierto al lado no cabe el panel de informacion
  const conInfo = panelInfo === 'si' && !compacto;
  const [tipoFiltro, setTipoFiltro] = useState('todos');
  const [orden, setOrden] = useState({ col: 'nombre', dir: 1 });
  // Arrastrando un archivo o una carpeta del explorador (mover), no desde el equipo (subir)
  const [moviendo, setMoviendo] = useState(false);
  const [seleccion, setSeleccion] = useState(null);
  const [renombrando, setRenombrando] = useState(null);
  const [abiertas, setAbiertas] = useState(new Set());
  const [busqueda, setBusqueda] = useState('');
  // Resultados de la busqueda dentro del contenido: { consulta, resultados, cargando, error }
  const [contenido, setContenido] = useState(null);
  const [menu, setMenu] = useState(null);
  // Carpeta sobre la que se esta arrastrando algo desde el equipo (null = no se arrastra)
  const [destinoArrastre, setDestinoArrastre] = useState(null);
  const [menuSubir, setMenuSubir] = useState(false);
  const vistaRef = useRef(null);
  // Selectores nativos del equipo (ocultos) y carpeta a la que va lo que se elija
  const selectorArchivos = useRef(null);
  const selectorCarpeta = useRef(null);
  const destinoSelector = useRef(null);

  const hijosDe = (id) => arbol.hijos.get(id) || [];
  const archivosDe = (id) => arbol.docs.get(id) || [];

  useEffect(() => {
    setSeleccion(null);
    setBusqueda('');
    setMenu(null);
  }, [carpetaId]);

  // Busqueda en el contenido de los archivos, con espera para no llamar en cada tecla
  const consulta = busqueda.trim();
  useEffect(() => {
    if (consulta.length < MIN_BUSQUEDA_CONTENIDO || !proyectoId) {
      setContenido(null);
      return undefined;
    }
    setContenido((prev) => ({ consulta, resultados: prev?.resultados || [], cargando: true, error: false }));
    const control = new AbortController();
    const espera = setTimeout(async () => {
      try {
        const resultados = await buscarEnDocumentos(proyectoId, consulta, carpetaId, control.signal);
        setContenido({ consulta, resultados, cargando: false, error: false });
      } catch (err) {
        if (err.name !== 'CanceledError') setContenido({ consulta, resultados: [], cargando: false, error: true });
      }
    }, 400);
    return () => { clearTimeout(espera); control.abort(); };
  }, [consulta, proyectoId, carpetaId]);

  // Resumen de cada carpeta contando subcarpetas: numero de archivos, peso y ultima modificacion
  const resumen = useMemo(() => {
    const cache = new Map();
    const calcular = (id) => {
      if (cache.has(id)) return cache.get(id);
      const r = { elementos: 0, bytes: 0, ultima: null };
      for (const d of arbol.docs.get(id) || []) {
        r.elementos += 1;
        r.bytes += d.tamano || 0;
        if (!r.ultima || d.updated_at > r.ultima) r.ultima = d.updated_at;
      }
      for (const h of arbol.hijos.get(id) || []) {
        const rh = calcular(h.id);
        r.elementos += 1 + rh.elementos;
        r.bytes += rh.bytes;
        if (rh.ultima && (!r.ultima || rh.ultima > r.ultima)) r.ultima = rh.ultima;
      }
      cache.set(id, r);
      return r;
    };
    for (const c of carpetasPorId.values()) calcular(c.id);
    calcular(null); // la raiz (Mis archivos o un area): suma de las carpetas principales
    return cache;
  }, [arbol, carpetasPorId]);

  const ruta = useMemo(() => {
    const r = [];
    let actual = carpetasPorId.get(carpetaId);
    while (actual) {
      r.unshift(actual);
      actual = carpetasPorId.get(actual.carpeta_padre_id);
    }
    return r;
  }, [carpetasPorId, carpetaId]);

  // Orden de carpetas y archivos (las carpetas siempre van primero)
  const ordenar = useMemo(() => {
    const valor = (tipo, item) => {
      const esCarpeta = tipo === 'carpeta';
      if (orden.col === 'modificado') return (esCarpeta ? resumen.get(item.id)?.ultima : item.updated_at) || '';
      if (orden.col === 'por') return esCarpeta ? '' : (item.modificado_por || '').toLowerCase();
      if (orden.col === 'tamano') return esCarpeta ? resumen.get(item.id)?.bytes || 0 : item.tamano || 0;
      if (orden.col === 'version') return esCarpeta ? 0 : item.version_actual || 0;
      return item.nombre.toLowerCase();
    };
    return (tipo, lista) => [...lista].sort((a, b) => {
      const x = valor(tipo, a);
      const y = valor(tipo, b);
      return (x > y ? 1 : x < y ? -1 : a.nombre.localeCompare(b.nombre, 'es')) * orden.dir;
    });
  }, [orden, resumen]);
  const alternarOrden = (col) => setOrden((o) => ({ col, dir: o.col === col ? -o.dir : 1 }));

  // Filas visibles en orden (sirve para lista, iconos y navegacion con flechas)
  const filas = useMemo(() => {
    const texto = busqueda.trim().toLowerCase();
    const resultado = [];
    if (texto) {
      const porContenido = new Map((contenido?.resultados || []).map((r) => [r.documento_id, r]));
      // Busqueda en esta carpeta y todas sus subcarpetas
      const recorrer = (id) => {
        for (const c of arbol.hijos.get(id) || []) {
          if (c.nombre.toLowerCase().includes(texto)) resultado.push({ tipo: 'carpeta', item: c, nivel: 0 });
          recorrer(c.id);
        }
        for (const d of arbol.docs.get(id) || []) {
          if (d.nombre.toLowerCase().includes(texto) && pasaTipo(tipoFiltro, d.tipo)) {
            resultado.push({ tipo: 'archivo', item: d, nivel: 0, coincide: porContenido.get(d.id) });
            porContenido.delete(d.id);
          }
        }
      };
      recorrer(carpetaId);
      // Despues de las coincidencias por nombre, los archivos que tienen lo buscado dentro (ya vienen ordenados)
      if (porContenido.size) {
        const docsPorId = new Map();
        for (const docs of arbol.docs.values()) for (const d of docs) docsPorId.set(d.id, d);
        for (const r of porContenido.values()) {
          const d = docsPorId.get(r.documento_id);
          if (d && pasaTipo(tipoFiltro, d.tipo)) resultado.push({ tipo: 'archivo', item: d, nivel: 0, coincide: r });
        }
      }
      return resultado;
    }
    const recorrer = (id, nivel) => {
      for (const c of ordenar('carpeta', arbol.hijos.get(id) || [])) {
        resultado.push({ tipo: 'carpeta', item: c, nivel });
        if (vista === 'lista' && abiertas.has(c.id)) recorrer(c.id, nivel + 1);
      }
      for (const d of ordenar('archivo', (arbol.docs.get(id) || []).filter((x) => pasaTipo(tipoFiltro, x.tipo)))) {
        resultado.push({ tipo: 'archivo', item: d, nivel });
      }
    };
    recorrer(carpetaId, 0);
    return resultado;
  }, [arbol, carpetaId, busqueda, vista, abiertas, contenido, ordenar, tipoFiltro]);

  const claveDe = (f) => (f.tipo === 'carpeta' ? claveCarpeta(f.item.id) : claveArchivo(f.item.id));
  const buscarPorClave = (clave) => {
    if (!clave) return null;
    const [t, id] = clave.split(':');
    if (t === 'c') return { tipo: 'carpeta', item: carpetasPorId.get(+id) };
    for (const docs of arbol.docs.values()) {
      const d = docs.find((x) => x.id === +id);
      if (d) return { tipo: 'archivo', item: d };
    }
    return null;
  };

  const abrir = (clave) => {
    const el = buscarPorClave(clave);
    if (!el?.item) return;
    if (el.tipo === 'carpeta') navegacion.entrar(el.item.id);
    else acciones.ver(el.item);
  };

  const crearCarpeta = async (padreId = carpetaId) => {
    const nueva = await acciones.crearCarpeta(padreId);
    if (!nueva) return;
    if (padreId !== carpetaId) setAbiertas((prev) => new Set(prev).add(padreId));
    setSeleccion(claveCarpeta(nueva.id));
    setRenombrando(claveCarpeta(nueva.id));
  };

  const guardarNombre = async (clave, nombre) => {
    setRenombrando(null);
    const [t, id] = clave.split(':');
    await acciones.renombrar(t === 'c' ? 'carpeta' : 'archivo', +id, nombre);
    vistaRef.current?.focus();
  };

  const eliminar = (clave) => {
    const el = buscarPorClave(clave);
    if (!el?.item || !acciones.eliminarArchivo) return;
    if (el.tipo === 'carpeta') acciones.eliminarCarpeta(el.item.id);
    else acciones.eliminarArchivo(el.item.id);
  };

  // Atajos de teclado estilo Finder
  useEffect(() => {
    if (!atajosActivos) return undefined;
    const onKey = (e) => {
      const enCampo = e.target.closest?.('input, textarea, select, [contenteditable="true"]');
      const tecla = e.key.toLowerCase();
      // Ctrl+Shift+N (Chrome lo reserva para incognito; ahi funciona Alt+Shift+N)
      if (e.shiftKey && (e.ctrlKey || e.metaKey || e.altKey) && tecla === 'n') {
        e.preventDefault();
        crearCarpeta();
        return;
      }
      if (enCampo || renombrando) return;
      const ctrl = e.ctrlKey || e.metaKey;
      if (ctrl && tecla === 'i') { e.preventDefault(); cambiarPanelInfo(panelInfo === 'si' ? 'no' : 'si'); return; }
      if (ctrl && ['1', '2', '3'].includes(e.key)) { e.preventDefault(); cambiarVista(VISTAS[Number(e.key) - 1].id); return; }
      if (ctrl && tecla === 'd' && seleccion) {
        e.preventDefault();
        const el = buscarPorClave(seleccion);
        if (el?.item) acciones.alternarFavorito(el.tipo === 'carpeta' ? 'carpeta' : 'documento', el.item);
        return;
      }
      if (e.altKey && e.key === 'ArrowLeft') { e.preventDefault(); navegacion.atras(); return; }
      if (e.altKey && e.key === 'ArrowRight') { e.preventDefault(); navegacion.adelante(); return; }
      if (e.key === 'Escape') { setMenu(null); setSeleccion(null); return; }
      if (!seleccion) {
        if ((e.key === 'ArrowDown' || e.key === 'ArrowRight') && filas.length && vista !== 'columnas') {
          e.preventDefault();
          setSeleccion(claveDe(filas[0]));
        }
        return;
      }
      if (e.key === ' ') {
        const el = buscarPorClave(seleccion);
        if (el?.tipo === 'archivo') {
          e.preventDefault();
          if (docActivoId === el.item.id) acciones.cerrarVisor();
          else acciones.ver(el.item);
        }
        return;
      }
      if (e.key === 'Enter') { e.preventDefault(); abrir(seleccion); return; }
      if (e.key === 'F2') { e.preventDefault(); setRenombrando(seleccion); return; }
      if (e.key === 'Delete') { e.preventDefault(); eliminar(seleccion); return; }
      const paso = { ArrowDown: 1, ArrowUp: -1, ...(vista === 'iconos' ? { ArrowRight: 1, ArrowLeft: -1 } : {}) }[e.key];
      if (paso && vista !== 'columnas') {
        e.preventDefault();
        const i = filas.findIndex((f) => claveDe(f) === seleccion);
        const siguiente = filas[Math.min(filas.length - 1, Math.max(0, i + paso))];
        if (siguiente) setSeleccion(claveDe(siguiente));
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  });

  // Cerrar el menu de subir al hacer clic fuera
  useEffect(() => {
    if (!menuSubir) return undefined;
    const cerrar = () => setMenuSubir(false);
    document.addEventListener('click', cerrar);
    return () => document.removeEventListener('click', cerrar);
  }, [menuSubir]);

  // Cerrar el menu contextual al hacer clic fuera o al desplazarse
  useEffect(() => {
    if (!menu) return undefined;
    const cerrar = () => setMenu(null);
    document.addEventListener('click', cerrar);
    window.addEventListener('scroll', cerrar, true);
    return () => {
      document.removeEventListener('click', cerrar);
      window.removeEventListener('scroll', cerrar, true);
    };
  }, [menu]);

  const abrirMenu = (e, clave) => {
    e.preventDefault();
    e.stopPropagation();
    if (clave) setSeleccion(clave);
    setMenu({ x: Math.min(e.clientX, window.innerWidth - 240), y: Math.min(e.clientY, window.innerHeight - 320), clave });
  };

  const alternarAbierta = (id) => {
    setAbiertas((prev) => {
      const nuevo = new Set(prev);
      if (nuevo.has(id)) nuevo.delete(id);
      else nuevo.add(id);
      return nuevo;
    });
  };

  // ---------- Arrastrar y soltar: desde el equipo (subir) o dentro del explorador (mover) ----------
  const traeArchivos = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  const traeInterno = (e) => [...(e.dataTransfer?.types || [])].includes(TIPO_ARCHIVO);
  // Una carpeta no puede ir dentro de si misma ni de sus subcarpetas
  const puedeMoverA = (clave, destinoId) => {
    if (destinoId == null) return false;
    const [t, id] = clave.split(':');
    if (t === 'c') {
      for (let c = carpetasPorId.get(destinoId); c; c = carpetasPorId.get(c.carpeta_padre_id)) if (c.id === +id) return false;
      return carpetasPorId.get(+id)?.carpeta_padre_id !== destinoId;
    }
    for (const docs of arbol.docs.values()) {
      const d = docs.find((x) => x.id === +id);
      if (d) return d.carpeta_id !== destinoId;
    }
    return false;
  };
  const arrastrado = useRef(null);
  const empezarArrastre = (e, clave, nombre) => {
    arrastrado.current = claveArrastre(clave);
    e.dataTransfer.setData(TIPO_ARCHIVO, arrastrado.current);
    e.dataTransfer.setData('text/plain', nombre);
    e.dataTransfer.effectAllowed = 'copyMove';
  };
  const terminarArrastre = () => { arrastrado.current = null; setMoviendo(false); setDestinoArrastre(null); };
  const soltarInterno = (e, destinoId) => {
    e.preventDefault();
    e.stopPropagation();
    const clave = e.dataTransfer.getData(TIPO_ARCHIVO);
    terminarArrastre();
    if (clave && puedeMoverA(clave, destinoId)) acciones.mover(clave, destinoId);
  };
  // Las carpetas de la ruta tambien reciben lo que se arrastra (subir un nivel)
  const propsRuta = (id) => ({
    'data-destino': (moviendo && destinoArrastre === id) || undefined,
    onDragOver: (e) => {
      if (!traeInterno(e) || !arrastrado.current || !puedeMoverA(arrastrado.current, id)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setMoviendo(true);
      setDestinoArrastre(id);
    },
    onDragLeave: () => setDestinoArrastre(null),
    onDrop: (e) => soltarInterno(e, id),
  });
  const destinoDe = (e) => {
    const el = e.target.closest?.('[data-carpeta]');
    return el ? +el.dataset.carpeta : carpetaId;
  };
  const alArrastrarEncima = (e) => {
    if (traeInterno(e)) {
      const el = e.target.closest?.('[data-carpeta]');
      const destino = el ? +el.dataset.carpeta : null;
      if (!arrastrado.current || !puedeMoverA(arrastrado.current, destino)) {
        if (destinoArrastre !== null) setDestinoArrastre(null);
        return;
      }
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setMoviendo(true);
      if (destino !== destinoArrastre) setDestinoArrastre(destino);
      return;
    }
    if (!traeArchivos(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    // La raiz (Mis archivos o un area) es carpetaId null: se marca como 'raiz' para no confundirla con «nada»
    const destino = destinoDe(e) ?? 'raiz';
    if (destino !== destinoArrastre) setDestinoArrastre(destino);
  };
  const alSalir = (e) => {
    if (!e.currentTarget.contains(e.relatedTarget)) setDestinoArrastre(null);
  };
  const alSoltar = (e) => {
    if (traeInterno(e)) {
      const el = e.target.closest?.('[data-carpeta]');
      soltarInterno(e, el ? +el.dataset.carpeta : null);
      return;
    }
    if (!traeArchivos(e)) return;
    e.preventDefault();
    const destino = destinoDe(e);
    const entradas = entradasDelDrop(e.dataTransfer);
    setDestinoArrastre(null);
    if (entradas.length) acciones.soltarArchivos(destino, entradas);
  };
  const nombreDestino = destinoArrastre === 'raiz' ? nombreRaiz : carpetasPorId.get(destinoArrastre)?.nombre;

  // ---------- Subir desde el selector del equipo ----------
  const abrirSelector = (tipo, destino) => {
    setMenuSubir(false);
    destinoSelector.current = destino;
    (tipo === 'carpeta' ? selectorCarpeta : selectorArchivos).current?.click();
  };
  const alElegir = (e) => {
    const lista = [...e.target.files];
    e.target.value = ''; // permite volver a elegir lo mismo
    if (lista.length) acciones.elegirArchivos(destinoSelector.current, lista);
  };

  const props = (clave) => ({
    'data-sel': seleccion === clave || undefined,
    ...(clave.startsWith('c:') && {
      'data-carpeta': clave.slice(2),
      'data-destino': (destinoArrastre === +clave.slice(2) && destinoArrastre !== carpetaId) || undefined,
    }),
    onClick: (e) => { e.stopPropagation(); setSeleccion(clave); },
    onDoubleClick: () => abrir(clave),
    onContextMenu: (e) => abrirMenu(e, clave),
    draggable: renombrando !== clave,
    onDragStart: (e) => empezarArrastre(e, clave, buscarPorClave(clave)?.item?.nombre || ''),
    onDragEnd: terminarArrastre,
  });

  const nombreOInput = (clave, nombre, clase) =>
    renombrando === clave ? (
      <InputRenombrar
        valorInicial={nombre}
        onGuardar={(v) => guardarNombre(clave, v)}
        onCancelar={() => { setRenombrando(null); vistaRef.current?.focus(); }}
      />
    ) : (
      <span className={clase}>{nombre}</span>
    );

  const buscandoContenido = contenido?.cargando;
  const vacioTexto = busqueda
    ? (buscandoContenido ? 'Buscando también dentro de los archivos…' : 'Sin resultados en esta carpeta.')
    : 'Carpeta vacía. Arrastra archivos aquí o crea una carpeta con Ctrl+Shift+N.';

  // ---------- Vistas ----------
  const renderIconos = () => (
    filas.length === 0 ? <p className={styles.vacio}>{vacioTexto}</p> : (
      <div className={styles.cuadricula}>
        {filas.map((f) => {
          const clave = claveDe(f);
          const esCarpeta = f.tipo === 'carpeta';
          return (
            <div key={clave} className={styles.tarjeta} {...props(clave)} title={esCarpeta ? f.item.nombre : `${nombreArchivo(f.item.nombre, f.item.tipo)}${f.coincide ? `\n\n${f.coincide.fragmento}` : ''}`}>
              {esCarpeta ? <IconoCarpeta color={f.item.color} size={64} /> : <IconoArchivo tipo={f.item.tipo} size={56} />}
              {nombreOInput(clave, f.item.nombre, styles.etiqueta)}
              <span className={styles.subEtiqueta}>
                <Marcas item={f.item} esCarpeta={esCarpeta} favorito={favoritos.has(`${esCarpeta ? 'c' : 'd'}:${f.item.id}`)} etiquetasPorId={etiquetasPorId} size={11} />
                {esCarpeta ? `${resumen.get(f.item.id)?.elementos ?? 0} elementos` : formatoTamano(f.item.tamano)}
              </span>
            </div>
          );
        })}
      </div>
    )
  );

  const renderLista = () => (
    <table className={`${styles.lista} ${compacto ? styles.listaCompacta : ''}`}>
      <colgroup>
        <col className={styles.cNombre} />
        <col className={styles.cModificado} />
        {!compacto && <col className={styles.cPor} />}
        {!compacto && <col className={styles.cTamano} />}
        {!compacto && <col className={styles.cTipo} />}
      </colgroup>
      <thead>
        <tr>
          {COLUMNAS.slice(0, compacto ? 2 : COLUMNAS.length).map((c) => (
            <th
              key={c.id}
              className={styles.ordenable}
              onClick={() => alternarOrden(c.id)}
              aria-sort={orden.col === c.id ? (orden.dir > 0 ? 'ascending' : 'descending') : undefined}
            >
              {c.titulo}
              {orden.col === c.id && <span className={styles.flechaOrden}>{orden.dir > 0 ? '▲' : '▼'}</span>}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {filas.length === 0 && (
          <tr><td colSpan={compacto ? 2 : 5} className={styles.vacio}>{vacioTexto}</td></tr>
        )}
        {filas.map((f) => {
          const clave = claveDe(f);
          const esCarpeta = f.tipo === 'carpeta';
          const r = esCarpeta ? resumen.get(f.item.id) : null;
          const abierta = esCarpeta && abiertas.has(f.item.id);
          const fecha = esCarpeta ? r?.ultima : f.item.updated_at;
          return (
            <tr key={clave} {...props(clave)} data-activo={!esCarpeta && docActivoId === f.item.id || undefined}>
              <td>
                <div className={styles.celdaNombre} style={{ paddingLeft: `${f.nivel * 20}px` }}>
                  {esCarpeta && !busqueda ? (
                    <button
                      className={`${styles.triangulo} ${abierta ? styles.trianguloAbierto : ''}`}
                      onClick={(e) => { e.stopPropagation(); alternarAbierta(f.item.id); }}
                      aria-label={abierta ? 'Contraer' : 'Desplegar'}
                    >
                      <ChevronRight size={13} strokeWidth={2.6} />
                    </button>
                  ) : (
                    <span className={styles.trianguloEspacio} />
                  )}
                  {esCarpeta ? <IconoCarpeta color={f.item.color} size={18} /> : <IconoArchivo tipo={f.item.tipo} size={18} />}
                  {nombreOInput(clave, f.item.nombre, styles.nombre)}
                  <Marcas item={f.item} esCarpeta={esCarpeta} favorito={favoritos.has(`${esCarpeta ? 'c' : 'd'}:${f.item.id}`)} etiquetasPorId={etiquetasPorId} />
                  {compacto && !esCarpeta && f.item.version_actual > 1 && <span className={styles.version}>v{f.item.version_actual}</span>}
                </div>
                {f.coincide && (
                  <p className={styles.fragmento} title={f.coincide.fragmento}>
                    <Resaltado texto={f.coincide.fragmento} consulta={contenido.consulta} />
                  </p>
                )}
              </td>
              <td title={fechaCompleta(fecha)}>{fechaRelativa(fecha)}</td>
              {!compacto && (
                <>
                  <td>{esCarpeta ? '—' : f.item.modificado_por || '—'}</td>
                  <td className={styles.numero}>{esCarpeta ? formatoTamano(r?.bytes ?? 0) : formatoTamano(f.item.tamano)}</td>
                  <td>
                    {esCarpeta ? <span className={styles.apagado}>—</span>
                      : <span className={`${styles.version} ${f.item.version_actual > 1 ? styles.versionNueva : ''}`}>v{f.item.version_actual}</span>}
                  </td>
                </>
              )}
            </tr>
          );
        })}
      </tbody>
    </table>
  );

  const renderColumnas = () => {
    // Una columna por nivel de la ruta; al final, la ficha del archivo seleccionado
    const columnas = [{ items: arbol.hijos.get(null) || [], docs: [], activa: ruta[0]?.id }];
    ruta.forEach((c, i) => columnas.push({ items: hijosDe(c.id), docs: archivosDe(c.id), activa: ruta[i + 1]?.id }));
    const elegido = buscarPorClave(seleccion);
    const archivo = elegido?.tipo === 'archivo' ? elegido.item : null;
    return (
      <div className={styles.columnas}>
        {columnas.map((col, i) => (
          <div key={i} className={`${styles.columna} ${i === columnas.length - 1 ? styles.columnaAncha : ''}`}>
            {col.items.length + col.docs.length === 0 && <p className={styles.vacioColumna}>Vacía</p>}
            {col.items.map((c) => {
              const clave = claveCarpeta(c.id);
              return (
                <div
                  key={clave}
                  className={`${styles.filaColumna} ${c.id === col.activa ? styles.enRuta : ''}`}
                  {...props(clave)}
                  onClick={(e) => { e.stopPropagation(); navegacion.entrar(c.id); }}
                >
                  <IconoCarpeta color={c.color} size={18} />
                  {nombreOInput(clave, c.nombre, styles.nombre)}
                  <ChevronRight size={13} className={styles.flechaColumna} />
                </div>
              );
            })}
            {col.docs.map((d) => {
              const clave = claveArchivo(d.id);
              return (
                <div key={clave} className={styles.filaColumna} {...props(clave)}>
                  <IconoArchivo tipo={d.tipo} size={17} />
                  {nombreOInput(clave, d.nombre, styles.nombre)}
                  <Marcas item={d} favorito={favoritos.has(`d:${d.id}`)} etiquetasPorId={etiquetasPorId} />
                  {/* En la última columna, que ocupa el ancho que sobra, se muestran los datos del archivo */}
                  <span className={`${styles.datoColumna} ${styles.datoTipo}`}>{claseArchivo(d.tipo)}</span>
                  <span className={`${styles.datoColumna} ${styles.datoPor}`} title={d.modificado_por || ''}>{d.modificado_por || '—'}</span>
                  <span className={`${styles.datoColumna} ${styles.datoVersion}`}>v{d.version_actual}</span>
                  <span className={`${styles.datoColumna} ${styles.datoFecha}`} title={fechaCompleta(d.updated_at)}>{fechaRelativa(d.updated_at)}</span>
                  <span className={`${styles.datoColumna} ${styles.datoTamano}`}>{formatoTamano(d.tamano)}</span>
                </div>
              );
            })}
          </div>
        ))}
        {archivo && !conInfo && (
          <div className={styles.ficha}>
            <IconoArchivo tipo={archivo.tipo} size={96} />
            <h3>{archivo.nombre}.{archivo.tipo}</h3>
            <button className={styles.boton} onClick={() => acciones.ver(archivo)}>
              Vista rápida <kbd>Espacio</kbd>
            </button>
            <dl>
              <dt>Tipo</dt><dd>{claseArchivo(archivo.tipo)}</dd>
              <dt>Tamaño</dt><dd>{formatoTamano(archivo.tamano)}</dd>
              <dt>Modificado</dt><dd title={fechaCompleta(archivo.updated_at)}>{fechaRelativa(archivo.updated_at)}</dd>
              <dt>Por</dt><dd>{archivo.modificado_por || '—'}</dd>
              <dt>Versión</dt>
              <dd>
                <button className={styles.enlace} onClick={() => acciones.verVersiones(archivo)}>
                  v{archivo.version_actual} · Ver historial
                </button>
              </dd>
              <dt>Acceso</dt><dd>{archivo.restringido ? 'Restringido' : 'Todo el equipo'}</dd>
              {archivo.bloqueado_por && (
                <><dt>Edición</dt><dd>{archivo.bloqueado_por_id === usuarioId ? 'Lo estás editando tú' : `${archivo.bloqueado_por} lo está editando`}</dd></>
              )}
              {archivo.etiquetas?.length > 0 && (
                <>
                  <dt>Etiquetas</dt>
                  <dd className={styles.chipsDetalle}>
                    {archivo.etiquetas.map((id) => etiquetasPorId.get(id)).filter(Boolean).map((e) => (
                      <span key={e.id} className={styles.chip}><span className={styles.punto} style={{ background: e.color }} />{e.nombre}</span>
                    ))}
                  </dd>
                </>
              )}
              <dt>Ubicación</dt><dd>{ruta.map((c) => c.nombre).join(' / ')}</dd>
            </dl>
          </div>
        )}
      </div>
    );
  };

  // ---------- Menu contextual ----------
  const renderMenu = () => {
    const el = buscarPorClave(menu.clave);
    const esCarpeta = el?.tipo === 'carpeta';
    const esArchivo = el?.tipo === 'archivo';
    const destino = esCarpeta ? el.item.id : carpetaId;
    const hacer = (fn) => (e) => { e.stopPropagation(); setMenu(null); fn(); };
    return (
      <div className={styles.menu} style={{ left: menu.x, top: menu.y }} role="menu" onClick={(e) => e.stopPropagation()}>
        {el && (
          <>
            <button role="menuitem" onClick={hacer(() => abrir(menu.clave))}>
              {esCarpeta ? 'Abrir' : 'Vista rápida'}<span>{esCarpeta ? 'Doble clic' : 'Espacio'}</span>
            </button>
            <button role="menuitem" onClick={hacer(() => setRenombrando(menu.clave))}>Renombrar<span>F2</span></button>
            {esArchivo && (
              <button role="menuitem" onClick={hacer(() => acciones.nuevaVersion(el.item.id))}>Subir nueva versión</button>
            )}
            <button role="menuitem" onClick={hacer(() => acciones.compartir(esCarpeta ? 'carpeta' : 'documento', el.item))}>
              Compartir enlace…
            </button>
            <button role="menuitem" onClick={hacer(() => acciones.alternarFavorito(esCarpeta ? 'carpeta' : 'documento', el.item))}>
              {favoritos.has(`${esCarpeta ? 'c' : 'd'}:${el.item.id}`) ? 'Quitar de favoritos' : 'Agregar a favoritos'}
            </button>
            {esArchivo && (
              <button role="menuitem" onClick={hacer(() => acciones.editarEtiquetas(el.item))}>Etiquetas…</button>
            )}
            {esArchivo && !el.item.bloqueado_por_id && (
              <button role="menuitem" onClick={hacer(() => acciones.bloquear(el.item))}>Bloquear para editar</button>
            )}
            {esArchivo && el.item.bloqueado_por_id && (el.item.bloqueado_por_id === usuarioId || esAdministrador) && (
              <button role="menuitem" onClick={hacer(() => acciones.desbloquear(el.item))}>
                {el.item.bloqueado_por_id === usuarioId ? 'Desbloquear' : `Desbloquear (lo edita ${el.item.bloqueado_por})`}
              </button>
            )}
            {esArchivo && (
              <button role="menuitem" onClick={hacer(() => acciones.verVersiones(el.item))}>Ver versiones</button>
            )}
            {esArchivo && acciones.gestionarAcceso && (
              <button role="menuitem" onClick={hacer(() => acciones.gestionarAcceso(el.item))}>
                {el.item.restringido ? 'Cambiar acceso…' : 'Restringir acceso…'}
              </button>
            )}
            {esCarpeta && (
              <div className={styles.menuColores} aria-label="Color de la carpeta">
                {COLORES_CARPETA.map((c) => (
                  <button
                    key={c.valor}
                    title={c.nombre}
                    aria-label={c.nombre}
                    className={el.item.color === c.valor ? styles.colorActual : ''}
                    style={{ background: c.valor }}
                    onClick={hacer(() => acciones.cambiarColor(el.item.id, c.valor))}
                  />
                ))}
              </div>
            )}
            <hr />
          </>
        )}
        <button role="menuitem" onClick={hacer(() => crearCarpeta(destino))}>Nueva carpeta<span>Ctrl+Shift+N</span></button>
        <button role="menuitem" onClick={hacer(() => abrirSelector('archivos', destino))}>Subir archivos aquí</button>
        <button role="menuitem" onClick={hacer(() => abrirSelector('carpeta', destino))}>Subir carpeta aquí</button>
        {!esArchivo && (
          <button role="menuitem" onClick={hacer(() => acciones.descargarZip(destino))}>
            {esCarpeta ? 'Descargar como ZIP' : 'Descargar esta carpeta (ZIP)'}
          </button>
        )}
        {el && acciones.eliminarArchivo && (
          <>
            <hr />
            <button role="menuitem" className={styles.peligro} onClick={hacer(() => eliminar(menu.clave))}>
              Eliminar<span>Supr</span>
            </button>
          </>
        )}
      </div>
    );
  };

  // ---------- Panel de informacion ----------
  const descargar = async (doc) => {
    try {
      guardarArchivo(await descargarArchivoDocumento(doc.id), nombreArchivo(doc.nombre, doc.tipo));
    } catch {
      toast.error('No se pudo descargar el archivo.');
    }
  };
  const ubicacionDe = (carpetaIdDe) => {
    const r = [];
    for (let c = carpetasPorId.get(carpetaIdDe); c; c = carpetasPorId.get(c.carpeta_padre_id)) r.unshift(c.nombre);
    return [nombreRaiz, ...r].filter(Boolean).join(' › ') || '—';
  };
  const renderInfo = () => {
    const el = buscarPorClave(seleccion);
    if (!el?.item) {
      const actual = carpetasPorId.get(carpetaId);
      const r = resumen.get(carpetaId);
      return (
        <>
          <div className={styles.infoCabecera}>
            <IconoCarpeta color={actual?.color} size={72} />
            <h2>{actual?.nombre || nombreRaiz || 'Archivos'}</h2>
            <span className={styles.infoSub}>{r?.elementos ?? 0} elementos · {formatoTamano(r?.bytes ?? 0)}</span>
          </div>
          {notaLugar && <p className={styles.infoNota}>{notaLugar}</p>}
          <p className={styles.infoVacia}>Selecciona un archivo o una carpeta para ver sus datos.</p>
        </>
      );
    }
    const { item } = el;
    const esCarpeta = el.tipo === 'carpeta';
    const tipoFav = esCarpeta ? 'carpeta' : 'documento';
    const favorito = favoritos.has(`${esCarpeta ? 'c' : 'd'}:${item.id}`);
    const botonFavorito = (
      <button type="button" onClick={() => acciones.alternarFavorito(tipoFav, item)} className={favorito ? styles.infoActivo : ''}>
        <Star size={15} fill={favorito ? 'currentColor' : 'none'} />{favorito ? 'Favorito' : 'Favorito'}
      </button>
    );
    if (esCarpeta) {
      const r = resumen.get(item.id);
      return (
        <>
          <div className={styles.infoCabecera}>
            <IconoCarpeta color={item.color} size={72} />
            <h2>{item.nombre}</h2>
            <span className={styles.infoSub}>{r?.elementos ?? 0} elementos · {formatoTamano(r?.bytes ?? 0)}</span>
          </div>
          <div className={styles.infoBotones}>
            <button type="button" className={styles.infoPrimario} onClick={() => navegacion.entrar(item.id)}><FolderOpen size={15} />Abrir</button>
            <button type="button" onClick={() => acciones.descargarZip(item.id)}><Archive size={15} />ZIP</button>
            <button type="button" onClick={() => acciones.compartir('carpeta', item)}><Share2 size={15} />Compartir</button>
            {botonFavorito}
          </div>
          <dl className={styles.infoDatos}>
            <dt>Ubicación</dt><dd>{ubicacionDe(item.carpeta_padre_id)}</dd>
            <dt>Modificada</dt><dd title={fechaCompleta(r?.ultima)}>{r?.ultima ? fechaRelativa(r.ultima) : '—'}</dd>
          </dl>
          <div>
            <h3 className={styles.infoTitulo}>Color</h3>
            <div className={styles.menuColores}>
              {COLORES_CARPETA.map((c) => (
                <button
                  key={c.valor}
                  type="button"
                  title={c.nombre}
                  aria-label={c.nombre}
                  className={item.color === c.valor ? styles.colorActual : ''}
                  style={{ background: c.valor }}
                  onClick={() => acciones.cambiarColor(item.id, c.valor)}
                />
              ))}
            </div>
          </div>
        </>
      );
    }
    const etiquetas = (item.etiquetas || []).map((id) => etiquetasPorId.get(id)).filter(Boolean);
    return (
      <>
        <div className={styles.infoCabecera}>
          <span className={styles.miniatura}><IconoArchivo tipo={item.tipo} size={64} /></span>
          <h2>{nombreArchivo(item.nombre, item.tipo)}</h2>
          <span className={styles.infoSub}>{claseArchivo(item.tipo)} · {formatoTamano(item.tamano)}</span>
        </div>
        {item.bloqueado_por && (
          <p className={styles.infoAviso}>
            <PenLine size={14} />
            {item.bloqueado_por_id === usuarioId ? 'Lo estás editando tú' : `${item.bloqueado_por} lo está editando`}
          </p>
        )}
        <div className={styles.infoBotones}>
          <button type="button" className={styles.infoPrimario} onClick={() => acciones.ver(item)}><Eye size={15} />Vista rápida</button>
          <button type="button" onClick={() => descargar(item)}><Download size={15} />Descargar</button>
          <button type="button" onClick={() => acciones.compartir('documento', item)}><Share2 size={15} />Compartir</button>
          {botonFavorito}
        </div>
        <dl className={styles.infoDatos}>
          <dt>Ubicación</dt><dd>{ubicacionDe(item.carpeta_id)}</dd>
          <dt>Modificado</dt><dd title={fechaCompleta(item.updated_at)}>{fechaRelativa(item.updated_at)}</dd>
          <dt>Por</dt><dd>{item.modificado_por || '—'}</dd>
          <dt>Acceso</dt>
          <dd>
            {acciones.gestionarAcceso
              ? <button type="button" className={styles.enlace} onClick={() => acciones.gestionarAcceso(item)}>{item.restringido ? 'Restringido' : 'Todo el equipo'}</button>
              : item.restringido ? 'Restringido' : 'Todo el equipo'}
          </dd>
        </dl>
        <div>
          <h3 className={styles.infoTitulo}>Versiones</h3>
          <div className={styles.infoFila}>
            <span><span className={`${styles.version} ${item.version_actual > 1 ? styles.versionNueva : ''}`}>v{item.version_actual}</span> actual</span>
            <button type="button" className={styles.enlace} onClick={() => acciones.verVersiones(item)}><History size={13} /> Historial</button>
            <button type="button" className={styles.enlace} onClick={() => acciones.nuevaVersion(item.id)}><Upload size={13} /> Nueva</button>
          </div>
        </div>
        <div>
          <h3 className={styles.infoTitulo}>Etiquetas</h3>
          <div className={styles.chipsDetalle}>
            {etiquetas.map((e) => (
              <span key={e.id} className={styles.chip}><span className={styles.punto} style={{ background: e.color }} />{e.nombre}</span>
            ))}
            <button type="button" className={styles.chipAgregar} onClick={() => acciones.editarEtiquetas(item)}><Tag size={12} /> {etiquetas.length ? 'Cambiar' : 'Agregar'}</button>
          </div>
        </div>
      </>
    );
  };

  const nCarpetas = hijosDe(carpetaId).length;
  const nArchivos = archivosDe(carpetaId).length;
  const total = nCarpetas + nArchivos;

  return (
    <section className={styles.ventana} aria-label="Explorador de archivos">
      <div className={styles.barra}>
        <div className={styles.navegacion}>
          <button className={styles.botonIcono} onClick={navegacion.atras} disabled={!navegacion.puedeAtras} title="Atrás (Alt+←)" aria-label="Atrás">
            <ChevronLeft size={17} />
          </button>
          <button className={styles.botonIcono} onClick={navegacion.adelante} disabled={!navegacion.puedeAdelante} title="Adelante (Alt+→)" aria-label="Adelante">
            <ChevronRight size={17} />
          </button>
        </div>

        <nav className={styles.ruta} aria-label="Ruta">
          {nombreRaiz && (
            <span className={styles.rutaItem}>
              <button type="button" className={carpetaId === null ? styles.rutaActual : ''} onClick={() => navegacion.entrar(null)}>
                <span>{nombreRaiz}</span>
              </button>
            </span>
          )}
          {ruta.map((c, i) => (
            <span key={c.id} className={styles.rutaItem}>
              {(i > 0 || nombreRaiz) && <ChevronRight size={13} className={styles.rutaSeparador} />}
              <button
                type="button"
                className={i === ruta.length - 1 ? styles.rutaActual : ''}
                onClick={() => navegacion.entrar(c.id)}
                {...propsRuta(c.id)}
              >
                <IconoCarpeta color={c.color} size={17} />
                <span>{c.nombre}</span>
              </button>
            </span>
          ))}
        </nav>

        <div className={styles.herramientas}>
          <div className={styles.segmentos} role="group" aria-label="Vista">
            {VISTAS.map(({ id, nombre, Icono }) => (
              <button
                key={id}
                className={vista === id ? styles.segmentoActivo : ''}
                onClick={() => cambiarVista(id)}
                title={nombre}
                aria-label={`Vista de ${nombre.toLowerCase()}`}
                aria-pressed={vista === id}
              >
                <Icono size={15} />
              </button>
            ))}
          </div>
          <button
            type="button"
            className={`${styles.botonIcono} ${styles.botonInfo}`}
            aria-pressed={conInfo}
            onClick={() => cambiarPanelInfo(panelInfo === 'si' ? 'no' : 'si')}
            disabled={compacto}
            title="Información (Ctrl+I)"
            aria-label="Panel de información"
          >
            <Info size={16} />
          </button>
          <label className={styles.buscador} title="Busca por nombre y, desde 3 letras, también dentro de los archivos con IA">
            {consulta.length >= MIN_BUSQUEDA_CONTENIDO
              ? <Sparkles size={14} className={buscandoContenido ? styles.pensando : styles.ia} />
              : <Search size={14} />}
            <input
              type="search"
              value={busqueda}
              onChange={(e) => setBusqueda(e.target.value)}
              placeholder="Buscar nombre o contenido"
              aria-label="Buscar en esta carpeta por nombre o contenido"
            />
          </label>
          <button className={styles.boton} onClick={() => crearCarpeta()} title="Nueva carpeta (Ctrl+Shift+N)" aria-label="Nueva carpeta">
            <FolderPlus size={15} /> <span className={styles.textoBoton}>Nueva carpeta</span>
          </button>
          <div className={styles.subir}>
            <button
              className={`${styles.boton} ${styles.botonPrimario}`}
              onClick={(e) => { e.stopPropagation(); setMenuSubir((v) => !v); }}
              aria-haspopup="menu"
              aria-expanded={menuSubir}
            >
              <Upload size={15} /> Subir <ChevronDown size={14} />
            </button>
            {menuSubir && (
              <div className={styles.menuSubir} role="menu" onClick={(e) => e.stopPropagation()}>
                <button role="menuitem" onClick={() => abrirSelector('archivos', carpetaId)} disabled={carpetaId === null}>
                  <FileUp size={18} />
                  <span>
                    <strong>Subir archivos</strong>
                    <small>{carpetaId === null ? 'Abre una carpeta para subir archivos sueltos' : 'Uno o varios documentos'}</small>
                  </span>
                </button>
                <button role="menuitem" onClick={() => abrirSelector('carpeta', carpetaId)}>
                  <FolderUp size={18} />
                  <span><strong>Subir carpeta</strong><small>Conserva subcarpetas y estructura. Tu navegador te pedirá confirmar: elige «Enviar» o «Subir».</small></span>
                </button>
                <hr />
                <button role="menuitem" disabled>
                  <Cloud size={18} />
                  <span><strong>Conectar carpeta en la nube</strong><small>Próximamente · se mantiene sincronizada</small></span>
                </button>
              </div>
            )}
            <input ref={selectorArchivos} type="file" multiple hidden onChange={alElegir} />
            <input ref={selectorCarpeta} type="file" webkitdirectory="" hidden onChange={alElegir} />
          </div>
        </div>
      </div>

      <div className={styles.subbarra} role="group" aria-label="Filtrar por tipo">
        <span>Tipo</span>
        {TIPOS.map((t) => (
          <button key={t.id} type="button" className={styles.chipFiltro} aria-pressed={tipoFiltro === t.id} onClick={() => setTipoFiltro(t.id)}>
            {t.nombre}
          </button>
        ))}
        {extraSubbarra && <><span className={styles.separador} />{extraSubbarra}</>}
      </div>

      <div className={styles.cuerpo}>
        <div
          ref={vistaRef}
          className={`${styles.contenido} ${!moviendo && destinoArrastre === (carpetaId ?? 'raiz') ? styles.soltandoAqui : ''}`}
          tabIndex={0}
          onClick={() => setSeleccion(null)}
          onContextMenu={(e) => abrirMenu(e, null)}
          onDragEnter={alArrastrarEncima}
          onDragOver={alArrastrarEncima}
          onDragLeave={alSalir}
          onDrop={alSoltar}
        >
          {destinoArrastre !== null && (
            <div className={styles.avisoSoltar} aria-live="polite">
              {moviendo ? 'Mover a' : 'Suelta para subir a'} <strong>{nombreDestino}</strong>
            </div>
          )}
          {vista === 'iconos' && renderIconos()}
          {/* Los resultados de busqueda se muestran en lista aunque la vista sea de columnas */}
          {(vista === 'lista' || (vista === 'columnas' && busqueda)) && renderLista()}
          {vista === 'columnas' && !busqueda && renderColumnas()}
        </div>
        {conInfo && <aside className={styles.info} aria-label="Información">{renderInfo()}</aside>}
      </div>

      <div className={styles.estado}>
        <span>
          {busqueda
            ? `${filas.length} resultado${filas.length === 1 ? '' : 's'}${
              buscandoContenido ? ' · buscando dentro de los archivos…'
                : contenido?.error ? ' · no se pudo buscar dentro de los archivos' : ''}`
            : seleccion
            ? `1 de ${total} seleccionado`
            : `${nCarpetas} carpeta${nCarpetas === 1 ? '' : 's'}, ${nArchivos} archivo${nArchivos === 1 ? '' : 's'}`}
        </span>
        <span>{formatoTamano(resumen.get(carpetaId)?.bytes ?? 0)} en total</span>
      </div>

      {menu && renderMenu()}
    </section>
  );
}
