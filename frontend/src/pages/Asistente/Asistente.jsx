import { useCallback, useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { listarClientes } from '../../api/clientes';
import { useAuth } from '../../hooks/useAuth';
import ChatDocumentos from '../../components/asistente/ChatDocumentos';
import styles from './Asistente.module.css';

const SUGERENCIAS = [
  '¿Qué plazos de entrega aparecen en los contratos?',
  '¿En qué documento se habla de…?',
  'Resume los últimos documentos subidos',
];
const MAX_CONVERSACIONES = 30;

const nueva = () => ({ id: `${Date.now()}`, titulo: 'Nueva conversación', mensajes: [] });

// Las conversaciones se guardan en este navegador, por usuario
function useConversaciones(usuarioId) {
  const clave = `helios_asistente_${usuarioId}`;
  const [lista, setLista] = useState(() => {
    try {
      const guardadas = JSON.parse(localStorage.getItem(clave) || '[]');
      return guardadas.length ? guardadas : [nueva()];
    } catch { return [nueva()]; }
  });
  const [activaId, setActivaId] = useState(() => lista[0].id);

  useEffect(() => {
    try { localStorage.setItem(clave, JSON.stringify(lista.filter((c) => c.mensajes.length).slice(0, MAX_CONVERSACIONES))); } catch { /* sin espacio */ }
  }, [lista, clave]);

  const activa = lista.find((c) => c.id === activaId) || lista[0];

  const guardarMensajes = useCallback((mensajes) => {
    setLista((prev) => prev.map((c) => (c.id === activa.id
      ? { ...c, mensajes, titulo: c.mensajes.length || !mensajes.length ? c.titulo : mensajes[0].texto.slice(0, 60) }
      : c)));
  }, [activa.id]);

  const crear = () => {
    if (activa.mensajes.length === 0) return;
    const c = nueva();
    setLista((prev) => [c, ...prev]);
    setActivaId(c.id);
  };
  const borrar = (id) => {
    setLista((prev) => {
      const resto = prev.filter((c) => c.id !== id);
      return resto.length ? resto : [nueva()];
    });
    if (id === activa.id) setActivaId((prev) => (lista.find((c) => c.id !== id)?.id ?? prev));
  };
  return { lista, activa, setActivaId, guardarMensajes, crear, borrar };
}

// Asistente general: pregunta por los documentos de todos los proyectos a los que se tiene acceso
export default function Asistente() {
  const { user } = useAuth();
  const { lista, activa, setActivaId, guardarMensajes, crear, borrar } = useConversaciones(user?.id);
  const [clientes, setClientes] = useState([]);
  const [clienteId, setClienteId] = useState('');

  useEffect(() => { listarClientes().then(setClientes).catch(() => {}); }, []);

  const filtroCliente = useMemo(() => (
    <select className={styles.filtro} value={clienteId} onChange={(e) => setClienteId(e.target.value)} aria-label="Filtrar por cliente">
      <option value="">Todos los clientes</option>
      {clientes.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
    </select>
  ), [clientes, clienteId]);

  const visibles = lista.filter((c) => c.mensajes.length);

  return (
    <div className={styles.pagina}>
      <aside className={styles.historial} aria-label="Conversaciones">
        <button type="button" className={styles.nueva} onClick={crear}><Plus size={15} />Nueva conversación</button>
        <div className={styles.lista}>
          {visibles.length === 0 && <p className={styles.vacio}>Tus conversaciones aparecerán aquí.</p>}
          {visibles.map((c) => (
            <div key={c.id} className={`${styles.item} ${c.id === activa.id ? styles.itemActivo : ''}`}>
              <button type="button" onClick={() => setActivaId(c.id)} title={c.titulo}>{c.titulo}</button>
              <button type="button" className={styles.borrar} onClick={() => borrar(c.id)} aria-label="Eliminar conversación"><Trash2 size={13} /></button>
            </div>
          ))}
        </div>
      </aside>
      <section className={styles.chat}>
        <ChatDocumentos
          key={`${activa.id}-${clienteId}`}
          clienteId={clienteId ? Number(clienteId) : undefined}
          nombreAlcance="Todos los proyectos"
          alcanceExtra={filtroCliente}
          sugerencias={SUGERENCIAS}
          mensajes={activa.mensajes}
          onMensajes={guardarMensajes}
        />
      </section>
    </div>
  );
}
