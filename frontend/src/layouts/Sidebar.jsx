import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Layers, Users, Settings, LogOut, X, ChevronsLeft, ListChecks, CalendarDays,
  Activity, House, FolderOpen, Clock, Share2, Trash2, Archive,
} from 'lucide-react';
import { listarMisTareas, EVENTO_MIS_TAREAS } from '../api/tareas';
import { useAuth } from '../hooks/useAuth';
import MarcaEmpresa from '../components/ui/MarcaEmpresa';
import FavoritosLateral from './FavoritosLateral';
import styles from './Sidebar.module.css';

const ARCHIVOS = ['archivos', 'documentos'];
// Menu de cada modulo; cada opcion aparece solo si el rol tiene su seccion (o todas, si es una lista)
const MODULOS = {
  proyectos: {
    titulo: 'Proyectos',
    // Como la barra lateral de un explorador: lugares, Favoritos fijados y Clientes
    grupos: [
      {
        items: [
          { to: '/proyectos/recientes', label: 'Recientes', Icon: Clock, seccion: 'proyectos' },
          { to: '/proyectos', label: 'Todos los proyectos', Icon: Layers, seccion: 'proyectos', activoEnProyectos: true, inicio: true },
          { to: '/proyectos/compartidos', label: 'Compartidos', Icon: Share2, seccion: 'proyectos' },
        ],
      },
      { titulo: 'Favoritos', favoritos: 'proyectos', items: [] },
      {
        titulo: 'Clientes',
        items: [{ to: '/proyectos/clientes', label: 'Todos los clientes', Icon: Users, seccion: 'clientes' }],
      },
    ],
    pie: [{ to: '/proyectos/archivados', label: 'Archivados', Icon: Archive, seccion: 'proyectos' }],
  },
  archivos: {
    titulo: 'Archivos',
    grupos: [
      {
        items: [
          { to: '/archivos/recientes', label: 'Recientes', Icon: Clock, seccion: ARCHIVOS },
          { to: '/archivos', label: 'Mis archivos', end: true, Icon: FolderOpen, seccion: ARCHIVOS },
          { to: '/archivos/compartidos', label: 'Compartidos', Icon: Share2, seccion: ARCHIVOS },
        ],
      },
      { titulo: 'Favoritos', favoritos: 'archivos', items: [] },
    ],
    pie: [{ to: '/archivos/papelera', label: 'Papelera', Icon: Trash2, seccion: ARCHIVOS }],
  },
};

const rutasDe = (modulo) => MODULOS[modulo].grupos.flatMap((g) => g.items.map((i) => i.to)).concat((MODULOS[modulo].pie || []).map((i) => i.to));
const moduloDe = (pathname) => Object.keys(MODULOS).find((m) => (
  m === 'archivos' ? pathname === '/archivos' || pathname.startsWith('/archivos/') : rutasDe(m).some((r) => pathname === r || pathname.startsWith(`${r}/`))
));

// Titulo del menu del modulo en esta ruta, o null si la pagina no tiene menu (Inicio, Mis tareas, Actividad...)
export const tituloMenu = (pathname) => MODULOS[moduloDe(pathname)]?.titulo ?? null;

// Pendientes de «Mis tareas»: se recalcula al navegar y cuando la pagina avisa un cambio
function usePendientes(activo) {
  const { pathname } = useLocation();
  const [pendientes, setPendientes] = useState(0);
  useEffect(() => {
    if (!activo) return undefined;
    let cancelado = false;
    const contar = () => listarMisTareas()
      .then((t) => { if (!cancelado) setPendientes(t.filter((x) => !x.terminada).length); })
      .catch(() => {});
    contar();
    window.addEventListener(EVENTO_MIS_TAREAS, contar);
    return () => { cancelado = true; window.removeEventListener(EVENTO_MIS_TAREAS, contar); };
  }, [activo, pathname]);
  return pendientes;
}

/**
 * Riel con los modulos (Inicio, Mis tareas, Proyectos, Calendario, Archivos, Actividad) y, al lado, el menu
 * del modulo actual (solo Proyectos y Archivos tienen menu).
 * Colapsar (Ctrl+B) oculta el menu del modulo; el riel siempre queda.
 */
const Sidebar = ({ abierto, onCerrar, colapsado = false, onColapsar }) => {
  const { tieneSeccion, logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();

  const handleLogout = () => {
    logout();
    navigate('/login');
  };

  // alguna: basta una de las secciones (Mis proyectos reune proyectos y clientes)
  const permitido = (item) => [].concat(item.seccion || [])[item.alguna ? 'some' : 'every'](tieneSeccion);
  const verArchivos = ARCHIVOS.every(tieneSeccion);
  const contadores = { misTareas: usePendientes(tieneSeccion('mis_tareas')) };

  const modulo = moduloDe(pathname);
  // El modulo Proyectos abre en Todos los proyectos, o en su primera opcion permitida
  const itemsProyectos = MODULOS.proyectos.grupos.flatMap((g) => g.items).filter(permitido);
  const inicioProyectos = (itemsProyectos.find((i) => i.inicio) || itemsProyectos[0])?.to;

  const grupos = modulo
    ? MODULOS[modulo].grupos
      .map((g) => (g.favoritos ? g : { ...g, items: g.items.filter(permitido) }))
      .filter((g) => g.items.length || (g.favoritos && tieneSeccion(g.favoritos === 'proyectos' ? 'proyectos' : 'documentos')))
    : [];
  const pie = modulo ? (MODULOS[modulo].pie || []).filter(permitido) : [];

  const claseRiel = (activo) => `${styles.rielItem} ${activo ? styles.rielActivo : ''}`;
  // Pulsar el modulo abierto con su menu oculto vuelve a mostrar el menu
  const abrirMenuDe = (m) => () => {
    if (colapsado && modulo === m) onColapsar?.();
    onCerrar?.();
  };
  const claseItem = ({ isActive }) => `${styles.navItem} ${isActive ? styles.navItemActive : ''}`;

  // activoEnProyectos: Mis proyectos, tambien dentro de un proyecto
  const itemMenu = ({ to, label, end, Icon, contador, activoEnProyectos }) => {
    const n = contador ? contadores[contador] : 0;
    const contenido = (
      <>
        {Icon && <Icon size={16} strokeWidth={1.4} className={styles.navIcon} />}
        <span className={styles.texto}>{label}</span>
        {n > 0 && <span className={styles.contador}>{n}</span>}
      </>
    );
    const clase = (isActive) => `${claseItem({ isActive })} ${Icon ? '' : styles.sinIcono}`;
    if (activoEnProyectos) {
      const propio = /^\/proyectos(\/\d+(\/.*)?)?$/.test(pathname);
      return (
        <Link key={to} to={to} onClick={onCerrar} className={clase(propio)} aria-current={propio ? 'page' : undefined} title={label}>
          {contenido}
        </Link>
      );
    }
    return (
      <NavLink key={to} to={to} end={end} onClick={onCerrar} className={({ isActive }) => clase(isActive)} title={label}>
        {contenido}
      </NavLink>
    );
  };

  return (
    <>
      {abierto && <div className={styles.overlay} onClick={onCerrar} />}
      <aside className={`${styles.sidebar} ${abierto ? styles.sidebarAbierto : ''} ${colapsado ? styles.colapsado : ''}`}>
        <nav className={styles.riel} aria-label="Módulos">
          <MarcaEmpresa tamanoLogo={40} vertical className={styles.marca} classNameNombre={styles.nombreEmpresa} />
          <button className={styles.cerrarBtn} onClick={onCerrar} aria-label="Cerrar menu">
            <X size={20} />
          </button>

          <NavLink to="/" end onClick={onCerrar} className={({ isActive }) => claseRiel(isActive)}>
            <House size={18} strokeWidth={1.4} /> <span>Inicio</span>
          </NavLink>
          {tieneSeccion('mis_tareas') && (
            <NavLink to="/mis-tareas" onClick={onCerrar} className={({ isActive }) => claseRiel(isActive)}>
              <ListChecks size={18} strokeWidth={1.4} /> <span>Mis tareas</span>
              {contadores.misTareas > 0 && <span className={styles.rielContador}>{contadores.misTareas}</span>}
            </NavLink>
          )}
          {inicioProyectos && (
            <NavLink to={inicioProyectos} onClick={abrirMenuDe('proyectos')} className={claseRiel(modulo === 'proyectos')}>
              <Layers size={18} strokeWidth={1.4} /> <span>Proyectos</span>
            </NavLink>
          )}
          {tieneSeccion('calendario') && (
            <NavLink to="/calendario" onClick={onCerrar} className={({ isActive }) => claseRiel(isActive)}>
              <CalendarDays size={18} strokeWidth={1.4} /> <span>Calendario</span>
            </NavLink>
          )}
          {verArchivos && (
            <NavLink to="/archivos" onClick={abrirMenuDe('archivos')} className={claseRiel(modulo === 'archivos')}>
              <FolderOpen size={18} strokeWidth={1.4} /> <span>Archivos</span>
            </NavLink>
          )}
          <NavLink to="/actividad" onClick={onCerrar} className={({ isActive }) => claseRiel(isActive)}>
            <Activity size={18} strokeWidth={1.4} /> <span>Actividad</span>
          </NavLink>

          <div className={styles.rielPie}>
            {/* Todos entran a Configuracion (Mi perfil); Empresa y Usuarios dependen de la seccion */}
            <NavLink
              to="/configuracion"
              onClick={onCerrar}
              className={({ isActive }) => `${styles.rielBoton} ${isActive ? styles.rielActivo : ''}`}
              aria-label="Configuración"
              title="Configuración"
            >
              <Settings size={17} strokeWidth={1.4} />
            </NavLink>
            <button type="button" className={`${styles.rielBoton} ${styles.salir}`} onClick={handleLogout} aria-label="Cerrar sesión" title="Cerrar sesión">
              <LogOut size={17} strokeWidth={1.4} />
            </button>
          </div>
        </nav>

        {modulo && (
          <nav className={styles.menu} aria-label={MODULOS[modulo].titulo}>
            <div className={styles.menuCabecera}>
              <h2 className={styles.menuTitulo}>{MODULOS[modulo].titulo}</h2>
              {/* Para volver a mostrarlo: el boton de la barra superior, el modulo en el riel o Ctrl+B */}
              <button
                type="button"
                className={`${styles.ocultarMenu} ${styles.soloEscritorio}`}
                onClick={onColapsar}
                aria-expanded="true"
                aria-label={`Ocultar menú de ${MODULOS[modulo].titulo}`}
                title="Ocultar menú (Ctrl+B)"
              >
                <ChevronsLeft size={16} strokeWidth={1.4} />
              </button>
            </div>
            <div className={styles.nav}>
              {grupos.map((g) => (g.favoritos ? <FavoritosLateral key="favoritos" modo={g.favoritos} onCerrar={onCerrar} /> : (
                <div key={g.titulo || 'principal'} className={styles.grupo}>
                  {g.titulo && <span className={styles.grupoTitulo}>{g.titulo}</span>}
                  {g.items.map(itemMenu)}
                </div>
              )))}
            </div>
            {pie.length > 0 && <div className={styles.footer}>{pie.map(itemMenu)}</div>}
          </nav>
        )}
      </aside>
    </>
  );
};

export default Sidebar;
