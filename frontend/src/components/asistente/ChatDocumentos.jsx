import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUp, Sparkles, Zap, Copy, Check, Loader2 } from 'lucide-react';
import { preguntarIA, busquedaRapida, cupoIA } from '../../api/asistente';
import { mensajeError } from '../../api/client';
import IconoArchivo from '../ui/IconoArchivo';
import styles from './ChatDocumentos.module.css';

const MODOS = [
  { id: 'ia', nombre: 'Preguntar con IA', Icono: Sparkles },
  { id: 'rapida', nombre: 'Búsqueda rápida', Icono: Zap },
];

const enlaceDocumento = (f) => `/proyectos/${f.proyecto_id}/documentos?doc=${f.documento_id}`;

// **negrita** dentro de una linea
const enLinea = (texto, citar) => texto.split(/(\*\*[^*]+\*\*|\[\d+\])/g).map((parte, i) => {
  if (/^\*\*[^*]+\*\*$/.test(parte)) return <strong key={i}>{parte.slice(2, -2)}</strong>;
  const cita = /^\[(\d+)\]$/.exec(parte);
  if (cita) {
    return <button key={i} type="button" className={styles.cita} onClick={() => citar(Number(cita[1]))} aria-label={`Fuente ${cita[1]}`}>{cita[1]}</button>;
  }
  return parte;
});

// Parrafos y viñetas simples; lo demas del texto se deja tal cual
function Texto({ texto, citar }) {
  const bloques = [];
  texto.split('\n').forEach((linea) => {
    if (!linea.trim()) return;
    const item = /^\s*[-*•]\s+(.*)$/.exec(linea);
    const ultimo = bloques[bloques.length - 1];
    if (item) {
      if (ultimo?.tipo === 'lista') ultimo.items.push(item[1]);
      else bloques.push({ tipo: 'lista', items: [item[1]] });
    } else {
      bloques.push({ tipo: 'p', texto: linea });
    }
  });
  return bloques.map((b, i) => (b.tipo === 'lista'
    ? <ul key={i}>{b.items.map((t, j) => <li key={j}>{enLinea(t, citar)}</li>)}</ul>
    : <p key={i}>{enLinea(b.texto, citar)}</p>));
}

function Fuente({ fuente, mostrarProyecto, resaltada }) {
  return (
    <Link to={enlaceDocumento(fuente)} className={`${styles.fuente} ${resaltada ? styles.fuenteResaltada : ''}`} id={`fuente-${fuente.n}`}>
      <span className={styles.fuenteCabecera}>
        <span className={styles.cita}>{fuente.n}</span>
        <IconoArchivo tipo={fuente.tipo} size={18} />
        <span className={styles.fuenteNombre}>{fuente.nombre}</span>
        {mostrarProyecto && (
          <span className={styles.fuenteProyecto}>
            <i style={{ background: fuente.proyecto_color || 'var(--accent)' }} />{fuente.proyecto_nombre}
          </span>
        )}
      </span>
      <span className={styles.fuenteTexto}>{fuente.fragmento}</span>
    </Link>
  );
}

function Fuentes({ fuentes, mostrarProyecto, resaltada }) {
  if (!fuentes?.length) return null;
  return (
    <div className={styles.fuentes}>
      <span className={styles.fuentesTitulo}>Fuentes</span>
      {fuentes.map((f) => <Fuente key={f.n} fuente={f} mostrarProyecto={mostrarProyecto} resaltada={resaltada === f.n} />)}
    </div>
  );
}

function Mensaje({ mensaje, mostrarProyecto }) {
  const [resaltada, setResaltada] = useState(null);
  const [copiado, setCopiado] = useState(false);

  if (mensaje.rol === 'usuario') return <div className={styles.usuario}>{mensaje.texto}</div>;

  const citar = (n) => {
    setResaltada(n);
    document.getElementById(`fuente-${n}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  };
  const copiar = async () => {
    try { await navigator.clipboard.writeText(mensaje.texto); setCopiado(true); setTimeout(() => setCopiado(false), 1500); } catch { /* sin permiso */ }
  };

  return (
    <div className={styles.ia}>
      <span className={styles.avatarIA}>{mensaje.tipo === 'rapida' ? <Zap size={15} /> : <Sparkles size={15} />}</span>
      <div className={styles.iaCuerpo}>
        {mensaje.error
          ? <p className={styles.error}>{mensaje.texto}</p>
          : <div className={styles.texto}><Texto texto={mensaje.texto} citar={citar} /></div>}
        <Fuentes fuentes={mensaje.fuentes} mostrarProyecto={mostrarProyecto} resaltada={resaltada} />
        {mensaje.tipo === 'ia' && !mensaje.error && (
          <div className={styles.pieMensaje}>
            <button type="button" onClick={copiar}>{copiado ? <Check size={13} /> : <Copy size={13} />}{copiado ? 'Copiado' : 'Copiar'}</button>
            {mensaje.desde_cache && <span>Respuesta guardada · sin gasto de IA</span>}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Chat para preguntar por el contenido de los documentos.
 * Con proyectoId consulta ese proyecto (y carpetaId, esa carpeta); sin el, toda la empresa.
 * mensajes / onMensajes permiten que la pagina guarde el historial; sin ellos el chat lleva su propio estado.
 */
export default function ChatDocumentos({ proyectoId, carpetaId, clienteId, nombreAlcance, sugerencias = [], mensajes: externos, onMensajes, alcanceExtra }) {
  const [propios, setPropios] = useState([]);
  const mensajes = externos ?? propios;
  const [texto, setTexto] = useState('');
  const [modo, setModo] = useState('ia');
  const [enviando, setEnviando] = useState(false);
  const [cupo, setCupo] = useState(null);
  const fin = useRef(null);
  const campo = useRef(null);
  const global = !proyectoId;

  const guardar = (lista) => (onMensajes ? onMensajes(lista) : setPropios(lista));

  useEffect(() => { cupoIA().then(setCupo).catch(() => {}); }, []);
  useEffect(() => { fin.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [mensajes, enviando]);

  const enviar = async (preguntaDirecta) => {
    const pregunta = (preguntaDirecta ?? texto).trim();
    if (pregunta.length < 3 || enviando) return;
    const alcance = { proyecto_id: proyectoId, carpeta_id: carpetaId, cliente_id: clienteId };
    const conPregunta = [...mensajes, { rol: 'usuario', texto: pregunta }];
    guardar(conPregunta);
    setTexto('');
    setEnviando(true);
    try {
      if (modo === 'rapida') {
        const fuentes = await busquedaRapida(pregunta, Object.fromEntries(Object.entries(alcance).filter(([, v]) => v != null)));
        guardar([...conPregunta, {
          rol: 'ia', tipo: 'rapida', fuentes,
          texto: fuentes.length ? `${fuentes.length} ${fuentes.length === 1 ? 'pasaje coincide' : 'pasajes coinciden'} con «${pregunta}».` : `No encontré pasajes que coincidan con «${pregunta}».`,
        }]);
      } else {
        // Solo las ultimas preguntas y respuestas viajan al servidor, que recorta aun mas
        const historial = mensajes.filter((m) => !m.error && m.tipo !== 'rapida').slice(-4).map(({ rol, texto: t }) => ({ rol, texto: t }));
        const r = await preguntarIA({ pregunta, ...alcance, historial });
        guardar([...conPregunta, { rol: 'ia', tipo: 'ia', texto: r.respuesta, fuentes: r.fuentes, desde_cache: r.desde_cache }]);
        setCupo({ usadas: r.usadas, limite: r.limite });
      }
    } catch (err) {
      guardar([...conPregunta, { rol: 'ia', tipo: 'ia', error: true, texto: mensajeError(err, 'No se pudo completar la consulta.') }]);
      cupoIA().then(setCupo).catch(() => {});
    } finally {
      setEnviando(false);
      campo.current?.focus();
    }
  };

  const alTeclear = (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(); }
  };

  const sinCupo = cupo && cupo.usadas >= cupo.limite;
  const vacio = mensajes.length === 0;

  const composer = (
    <div className={styles.composer}>
      <textarea
        ref={campo}
        className={styles.campo}
        rows={vacio ? 2 : 1}
        value={texto}
        onChange={(e) => setTexto(e.target.value)}
        onKeyDown={alTeclear}
        placeholder={modo === 'ia' ? 'Pregunta sobre tus documentos…' : 'Busca una palabra, un dato o una frase…'}
        aria-label="Pregunta"
        maxLength={600}
      />
      <div className={styles.composerPie}>
        <div className={styles.herramientas}>
          <div className={styles.segmento} role="group" aria-label="Modo">
            {MODOS.map(({ id, nombre, Icono }) => (
              <button key={id} type="button" className={modo === id ? styles.segmentoActivo : ''} onClick={() => setModo(id)} aria-pressed={modo === id}>
                <Icono size={13} />{nombre}
              </button>
            ))}
          </div>
          <span className={styles.alcance}>{nombreAlcance}</span>
          {alcanceExtra}
        </div>
        <button type="button" className={styles.enviar} onClick={() => enviar()} disabled={enviando || texto.trim().length < 3 || (modo === 'ia' && sinCupo)} aria-label="Enviar">
          {enviando ? <Loader2 size={17} className={styles.girar} /> : <ArrowUp size={18} />}
        </button>
      </div>
    </div>
  );

  return (
    <div className={styles.chat}>
      {vacio ? (
        <div className={styles.inicio}>
          <span className={styles.logo}><Sparkles size={24} /></span>
          <h2>{global ? '¿Qué quieres saber de los documentos?' : `¿Qué quieres saber de ${nombreAlcance}?`}</h2>
          <p>Pregunta en lenguaje natural. Respondo con lo que dicen los documentos y te muestro de dónde sale.</p>
          <div className={styles.inicioComposer}>{composer}</div>
          {sugerencias.length > 0 && (
            <div className={styles.sugerencias}>
              {sugerencias.map((s) => <button key={s} type="button" onClick={() => enviar(s)}>{s}</button>)}
            </div>
          )}
        </div>
      ) : (
        <>
          <div className={styles.mensajes}>
            <div className={styles.columna}>
              {mensajes.map((m, i) => <Mensaje key={i} mensaje={m} mostrarProyecto={global} />)}
              {enviando && <div className={styles.ia}><span className={styles.avatarIA}><Sparkles size={15} /></span><span className={styles.pensando}>{modo === 'ia' ? 'Leyendo los documentos…' : 'Buscando…'}</span></div>}
              <div ref={fin} />
            </div>
          </div>
          <div className={styles.pie}>{composer}</div>
        </>
      )}
      <p className={styles.nota}>
        {cupo && <span className={sinCupo ? styles.notaAlerta : ''}>Consultas IA hoy: {cupo.usadas} / {cupo.limite} · la búsqueda rápida no cuenta. </span>}
        La IA responde con lo que hay en los documentos; revisa siempre las fuentes.
      </p>
    </div>
  );
}
