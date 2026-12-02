import { useState, useRef, useEffect, useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Search, Folder, ListTodo, FileText, Users, Sparkles, TextSearch } from 'lucide-react';
import { buscarGlobal } from '../api/busqueda';
import IconoArchivo from '../components/ui/IconoArchivo';
import styles from './BusquedaGlobal.module.css';

const SECCIONES = [
  { key: 'proyectos', label: 'Proyectos', icon: Folder },
  { key: 'tareas', label: 'Tareas', icon: ListTodo },
  { key: 'documentos', label: 'Documentos', icon: FileText },
  { key: 'clientes', label: 'Clientes', icon: Users },
];

// Id del proyecto abierto (/proyectos/12, /proyectos/12/tareas...), o null en cualquier otra pantalla
const proyectoDeLaRuta = (pathname) => {
  const m = /^\/proyectos\/(\d+)(\/|$)/.exec(pathname);
  return m ? Number(m[1]) : null;
};

/**
 * Buscador de la barra superior: global (todo lo que se puede ver) o, dentro de un proyecto,
 * solo de ese proyecto. Encuentra por nombre y por el contenido de los documentos.
 */
const BusquedaGlobal = () => {
  const { pathname } = useLocation();
  const proyectoId = proyectoDeLaRuta(pathname);
  const [soloProyecto, setSoloProyecto] = useState(true);
  const alcanceId = proyectoId && soloProyecto ? proyectoId : null;

  const [query, setQuery] = useState('');
  const [resultados, setResultados] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [abierto, setAbierto] = useState(false);
  const contenedorRef = useRef(null);
  const debounceRef = useRef(null);
  const navigate = useNavigate();

  // Al entrar a otro proyecto el buscador vuelve a buscar solo en el
  useEffect(() => { setSoloProyecto(true); }, [proyectoId]);

  useEffect(() => {
    const manejarClickFuera = (e) => {
      if (contenedorRef.current && !contenedorRef.current.contains(e.target)) {
        setAbierto(false);
      }
    };
    document.addEventListener('mousedown', manejarClickFuera);
    return () => document.removeEventListener('mousedown', manejarClickFuera);
  }, []);

  const ejecutarBusqueda = useCallback(async (texto, proyecto) => {
    if (texto.trim().length < 2) {
      setResultados(null);
      return;
    }
    setCargando(true);
    try {
      setResultados(await buscarGlobal(texto.trim(), proyecto));
    } catch (err) {
      console.error('Error en busqueda:', err);
      setResultados(null);
    } finally {
      setCargando(false);
    }
  }, []);

  // Al cambiar de alcance se repite la busqueda
  useEffect(() => {
    if (query.trim().length >= 2) ejecutarBusqueda(query, alcanceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [alcanceId]);

  const manejarCambio = (e) => {
    const valor = e.target.value;
    setQuery(valor);
    setAbierto(true);
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => ejecutarBusqueda(valor, alcanceId), 400);
  };

  const cerrar = () => {
    setAbierto(false);
    setQuery('');
    setResultados(null);
  };

  const irAResultado = (item) => {
    cerrar();
    if (item.entidad_tipo === 'proyecto') {
      navigate(`/proyectos/${item.entidad_id}`);
    } else if (item.entidad_tipo === 'tarea' && item.proyecto_id) {
      navigate(`/proyectos/${item.proyecto_id}/tareas`);
    } else if (item.entidad_tipo === 'documento' && item.proyecto_id) {
      navigate(`/proyectos/${item.proyecto_id}/documentos?doc=${item.entidad_id}`);
    } else if (item.entidad_tipo === 'cliente') {
      navigate(`/proyectos/clientes/${item.entidad_id}`);
    }
  };

  const irAPasaje = (p) => {
    cerrar();
    navigate(`/proyectos/${p.proyecto_id}/documentos?doc=${p.documento_id}`);
  };

  const pasajes = resultados?.contenido || [];
  const hayResultados = resultados && (pasajes.length > 0 || SECCIONES.some((s) => resultados[s.key]?.length > 0));

  return (
    <div className={styles.contenedor} ref={contenedorRef}>
      <div className={styles.inputWrapper}>
        {/* Desde 3 letras también se busca dentro de los documentos con IA: el logo lo avisa y late mientras piensa */}
        {query.trim().length >= 3
          ? <Sparkles size={16} className={cargando ? styles.pensando : styles.iconoIA} aria-hidden="true" />
          : <Search size={16} className={styles.iconoBusqueda} aria-hidden="true" />}
        <input
          type="text"
          placeholder={alcanceId ? 'Buscar en este proyecto…' : 'Buscar proyectos, tareas, documentos, clientes...'}
          value={query}
          onChange={manejarCambio}
          onFocus={() => query.trim().length >= 2 && setAbierto(true)}
          title="Busca por nombre y, desde 3 letras, también dentro de los documentos con IA"
          className={styles.input}
          aria-label="Buscar"
        />
        {proyectoId && (
          <div className={styles.alcance} role="group" aria-label="Dónde buscar">
            <button type="button" className={soloProyecto ? styles.alcanceActivo : ''} aria-pressed={soloProyecto} onClick={() => setSoloProyecto(true)}>Este proyecto</button>
            <button type="button" className={!soloProyecto ? styles.alcanceActivo : ''} aria-pressed={!soloProyecto} onClick={() => setSoloProyecto(false)}>Todo</button>
          </div>
        )}
      </div>

      {abierto && query.trim().length >= 2 && (
        <div className={styles.dropdown}>
          {!cargando && !hayResultados && (
            <div className={styles.sinResultados}>Sin resultados para "{query}"</div>
          )}
          {SECCIONES.map(({ key, label, icon: Icon }) => {
            const items = resultados?.[key] || [];
            if (items.length === 0) return null;
            return (
              <div key={key} className={styles.seccion}>
                <div className={styles.seccionTitulo}>{label}</div>
                {items.map((item) => (
                  <button
                    key={`${item.entidad_tipo}-${item.entidad_id}`}
                    className={styles.resultado}
                    onClick={() => irAResultado(item)}
                  >
                    <Icon size={15} className={styles.resultadoIcono} />
                    <span className={styles.resultadoTitulo}>{item.titulo}</span>
                    {item.similitud < 1 && <Sparkles size={12} className={styles.marcaIA} aria-label="Encontrado por significado (IA)"><title>Encontrado por significado (IA)</title></Sparkles>}
                  </button>
                ))}
              </div>
            );
          })}
          {pasajes.length > 0 && (
            <div className={styles.seccion}>
              <div className={styles.seccionTitulo}><TextSearch size={12} /> En el contenido de los documentos <Sparkles size={11} className={styles.marcaIA} aria-hidden="true" /></div>
              {pasajes.map((p) => (
                <button key={`${p.documento_id}`} className={`${styles.resultado} ${styles.pasaje}`} onClick={() => irAPasaje(p)}>
                  <IconoArchivo tipo={p.tipo} size={18} />
                  <span className={styles.pasajeCuerpo}>
                    <span className={styles.pasajeCabecera}>
                      <span className={styles.resultadoTitulo}>{p.nombre}</span>
                      {p.coincidencia === 'semantica' && <Sparkles size={12} className={styles.marcaIA} aria-label="Encontrado por significado (IA)"><title>Encontrado por significado (IA)</title></Sparkles>}
                      {!alcanceId && <span className={styles.pasajeProyecto}><i style={{ background: p.proyecto_color || 'var(--accent)' }} />{p.proyecto_nombre}</span>}
                    </span>
                    <span className={styles.pasajeTexto}>{p.fragmento}</span>
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export default BusquedaGlobal;
