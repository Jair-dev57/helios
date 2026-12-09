import { useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { X, Check, Layers, CalendarDays, Building2, Trash2 } from 'lucide-react';
import { crearProyecto, actualizarProyecto } from '../../api/proyectos';
import { listarClientes, crearCliente } from '../../api/clientes';
import { listarUsuarios } from '../../api/usuarios';
import { mensajeError } from '../../api/client';
import { useAuth } from '../../hooks/useAuth';
import Avatar from '../../components/ui/Avatar';
import CrearEnLinea from './CrearEnLinea';
import IconoProyecto from '../../components/ui/IconoProyecto';
import { COLORES_CARPETA, colorProyecto } from '../../utils/coloresCarpeta';
import { ESTADOS_PROYECTO, NOMBRE_ESTADO, abrirCalendario, normalizarFecha } from '../../utils/formato';
import shared from '../../styles/shared.module.css';
import f from '../../styles/formulario.module.css';

const COLOR_ESTADO = {
  activo: 'var(--success)',
  pausado: 'var(--warning)',
  completado: 'var(--info)',
  cancelado: 'var(--text-muted)',
};

const fechaLegible = (aaaammdd) => {
  const [a, m, d] = aaaammdd.split('-').map(Number);
  const fecha = new Date(a, m - 1, d);
  return fecha.toLocaleDateString('es-CO', {
    day: 'numeric',
    month: 'short',
    year: fecha.getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
  });
};

/**
 * Crear o editar un proyecto: nombre y descripcion arriba, propiedades en una fila, color y las personas del proyecto.
 * proyecto: el que se edita (o nada para crear). onGuardado(proyecto) al terminar.
 * onEliminar: si se pasa (editando y con permiso), muestra «Eliminar proyecto» en el pie.
 */
export default function ModalProyecto({ proyecto, clienteInicial, onClose, onGuardado, onEliminar }) {
  const { user, esAdministrador } = useAuth();
  const [form, setForm] = useState(() => ({
    nombre: proyecto?.nombre || '',
    descripcion: proyecto?.descripcion || '',
    estado: proyecto?.estado || 'activo',
    fecha_vencimiento: proyecto?.fecha_vencimiento ? proyecto.fecha_vencimiento.slice(0, 10) : '',
    cliente_id: proyecto?.cliente_id || clienteInicial || '',
    // Vacio al crear: toma un color automatico segun su id
    color: proyecto ? colorProyecto(proyecto) : '',
    miembro_ids: proyecto?.miembro_ids || [],
  }));
  const [clientes, setClientes] = useState([]);
  const [usuarios, setUsuarios] = useState([]);
  const [creandoEn, setCreandoEn] = useState(null);
  const [guardando, setGuardando] = useState(false);

  // Las personas del proyecto las elige un gerente
  const puedeCambiarPersonas = esAdministrador;
  const cambiar = (campo, valor) => setForm((actual) => ({ ...actual, [campo]: valor }));

  useEffect(() => {
    listarClientes().then(setClientes).catch(() => {});
    listarUsuarios().then((u) => setUsuarios(u.filter((x) => x.activo))).catch(() => {});
  }, []);

  const guardar = async () => {
    if (!form.nombre.trim() || guardando) return;
    setGuardando(true);
    try {
      const payload = {
        nombre: form.nombre.trim(),
        descripcion: form.descripcion,
        estado: form.estado,
        cliente_id: form.cliente_id ? Number(form.cliente_id) : null,
        fecha_vencimiento: form.fecha_vencimiento ? `${normalizarFecha(form.fecha_vencimiento)}T00:00:00Z` : null,
        color: form.color || null,
      };
      if (puedeCambiarPersonas) payload.miembro_ids = form.miembro_ids;
      const guardado = proyecto ? await actualizarProyecto(proyecto.id, payload) : await crearProyecto(payload);
      toast.success(proyecto ? 'Proyecto actualizado' : 'Proyecto creado');
      onGuardado?.(guardado);
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo guardar el proyecto'));
      setGuardando(false);
    }
  };

  // Escape cierra y Ctrl+Enter guarda, desde cualquier campo
  useEffect(() => {
    const alTeclear = (e) => {
      if (e.key === 'Escape' && !creandoEn) onClose();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) guardar();
    };
    window.addEventListener('keydown', alTeclear);
    return () => window.removeEventListener('keydown', alTeclear);
  });

  const crearClienteNuevo = async (nombre) => {
    try {
      const cliente = await crearCliente({ nombre });
      setClientes((prev) => [...prev, cliente]);
      cambiar('cliente_id', cliente.id);
      setCreandoEn(null);
      toast.success('Cliente creado');
    } catch (err) {
      toast.error('No se pudo crear el cliente');
      throw err;
    }
  };

  const cliente = clientes.find((c) => c.id === Number(form.cliente_id));
  const elegidos = form.miembro_ids.map((id) => usuarios.find((u) => u.id === id)).filter(Boolean);
  const disponibles = usuarios.filter((u) => !form.miembro_ids.includes(u.id));
  const vistaPrevia = { id: proyecto?.id, nombre: form.nombre || '?', color: form.color };

  return (
    <div className={f.fondo} onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form
        className={f.modal}
        role="dialog"
        aria-modal="true"
        aria-label={proyecto ? 'Editar proyecto' : 'Nuevo proyecto'}
        onSubmit={(e) => { e.preventDefault(); guardar(); }}
      >
        <div className={f.barra}>
          <span className={f.ruta}>
            <Layers size={15} /> Proyectos › <b>{proyecto ? 'Editar proyecto' : 'Nuevo proyecto'}</b>
          </span>
          <button type="button" className={f.cerrar} onClick={onClose} aria-label="Cerrar">
            <X size={18} />
          </button>
        </div>

        <div className={f.cuerpo}>
          <div className={f.cabecera}>
            <IconoProyecto proyecto={vistaPrevia} size={52} />
            <div className={f.textos}>
              <input
                className={f.titulo}
                value={form.nombre}
                onChange={(e) => cambiar('nombre', e.target.value)}
                placeholder="Nombre del proyecto"
                aria-label="Nombre del proyecto"
                maxLength={200}
                required
                autoFocus
              />
              <textarea
                className={f.descripcion}
                rows={2}
                value={form.descripcion}
                onChange={(e) => cambiar('descripcion', e.target.value)}
                placeholder="Añade una descripción…"
                aria-label="Descripción"
                maxLength={500}
              />
            </div>
          </div>

          <div className={f.propiedades}>
            <label className={`${f.propiedad} ${cliente ? '' : f.propiedadVacia}`}>
              <Building2 size={15} />
              {cliente ? cliente.nombre : 'Sin cliente'}
              <select
                value={form.cliente_id}
                onChange={(e) => (e.target.value === 'nuevo' ? setCreandoEn('cliente') : cambiar('cliente_id', e.target.value))}
                aria-label="Cliente"
              >
                <option value="">Sin cliente</option>
                {/* Los desactivados no se pueden elegir; el que ya tiene el proyecto si se muestra */}
                {clientes.filter((c) => c.activo || c.id === proyecto?.cliente_id).map((c) => (
                  <option key={c.id} value={c.id}>{c.nombre}</option>
                ))}
                {esAdministrador && <option value="nuevo">+ Nuevo cliente…</option>}
              </select>
            </label>
            <label className={f.propiedad}>
              <span className={f.punto} style={{ background: COLOR_ESTADO[form.estado] }} />
              {NOMBRE_ESTADO[form.estado]}
              <select value={form.estado} onChange={(e) => cambiar('estado', e.target.value)} aria-label="Estado">
                {ESTADOS_PROYECTO.map((e) => <option key={e} value={e}>{NOMBRE_ESTADO[e]}</option>)}
              </select>
            </label>
            <label className={`${f.propiedad} ${form.fecha_vencimiento ? '' : f.propiedadVacia}`}>
              <CalendarDays size={15} />
              <span className={f.clave}>Entrega</span>
              {form.fecha_vencimiento ? fechaLegible(normalizarFecha(form.fecha_vencimiento)) : 'Sin fecha'}
              <input
                type="date"
                onClick={abrirCalendario}
                value={form.fecha_vencimiento}
                onChange={(e) => cambiar('fecha_vencimiento', e.target.value)}
                onBlur={(e) => cambiar('fecha_vencimiento', normalizarFecha(e.target.value))}
                aria-label="Fecha de entrega"
              />
            </label>
          </div>

          {creandoEn === 'cliente' && (
            <CrearEnLinea placeholder="Nombre del cliente" onCrear={crearClienteNuevo} onCancelar={() => setCreandoEn(null)} />
          )}

          <section className={f.seccion}>
            <h3 className={f.seccionTitulo}>Color</h3>
            <div className={f.paleta} role="radiogroup" aria-label="Color del proyecto">
              {COLORES_CARPETA.map((c) => (
                <button
                  key={c.valor}
                  type="button"
                  role="radio"
                  aria-checked={form.color === c.valor}
                  aria-label={c.nombre}
                  title={c.nombre}
                  style={{ background: c.valor }}
                  onClick={() => cambiar('color', c.valor)}
                >
                  {form.color === c.valor && <Check size={12} strokeWidth={3} />}
                </button>
              ))}
            </div>
          </section>

          <section className={f.seccion}>
            <h3 className={f.seccionTitulo}>Personas del proyecto</h3>
            <div className={f.panel}>
              <div className={f.chips}>
                {elegidos.map((u) => (
                  <span key={u.id} className={f.chip}>
                    <Avatar usuario={u} size={22} />
                    {u.id === user?.id ? 'Tú' : u.nombre}
                    {puedeCambiarPersonas && (
                      <button
                        type="button"
                        onClick={() => cambiar('miembro_ids', form.miembro_ids.filter((id) => id !== u.id))}
                        aria-label={`Quitar a ${u.nombre}`}
                      >
                        <X size={12} />
                      </button>
                    )}
                  </span>
                ))}
                {puedeCambiarPersonas && disponibles.length > 0 && (
                  <label className={f.agregar}>
                    + Agregar persona
                    <select
                      value=""
                      onChange={(e) => cambiar('miembro_ids', [...form.miembro_ids, Number(e.target.value)])}
                      aria-label="Agregar persona"
                    >
                      <option value="" disabled>Elegir…</option>
                      {disponibles.map((u) => (
                        <option key={u.id} value={u.id}>{u.nombre} · {u.es_administrador ? 'Gerente' : 'Desarrollador'}</option>
                      ))}
                    </select>
                  </label>
                )}
              </div>
              <p>
                {elegidos.length === 0 ? 'Aún no hay nadie. ' : ''}
                Solo estas personas y los gerentes ven el proyecto, y solo a ellas se les pueden asignar tareas.
                {puedeCambiarPersonas && proyecto ? ' Si quitas a alguien, sus tareas pendientes quedan sin asignar.' : ''}
              </p>
            </div>
            {!puedeCambiarPersonas && <p className={f.nota}>Solo un gerente puede cambiar las personas del proyecto.</p>}
          </section>
        </div>

        <div className={f.pie}>
          <span className={f.pieIzquierda}>
            {onEliminar ? (
              <button
                type="button"
                className={shared.btnDanger}
                onClick={onEliminar}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
              >
                <Trash2 size={14} /> Eliminar proyecto
              </button>
            ) : (
              <span className={f.atajo}><kbd>Ctrl</kbd> + <kbd>Enter</kbd> para guardar</span>
            )}
          </span>
          <button type="button" className={shared.btnSecondary} onClick={onClose}>Cancelar</button>
          <button type="submit" className={shared.btnPrimary} disabled={guardando || !form.nombre.trim()}>
            {guardando ? 'Guardando…' : proyecto ? 'Guardar cambios' : 'Crear proyecto'}
          </button>
        </div>
      </form>
    </div>
  );
}
