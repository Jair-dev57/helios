import { useCallback, useEffect, useState } from 'react';
import toast from 'react-hot-toast';
import { Database, Download, Loader2, ShieldCheck, TriangleAlert } from 'lucide-react';
import { obtenerRespaldos, crearRespaldo, descargarRespaldo } from '../../api/respaldos';
import { mensajeError } from '../../api/client';
import { fechaCompleta, fechaRelativa, formatoTamano } from '../../utils/formato';
import styles from './TabRespaldos.module.css';

const tipoDe = (nombre) => (nombre.endsWith('.dump') ? 'Base de datos' : 'Archivos subidos');

// Copias de seguridad automáticas: estado, copia manual y descarga (solo administradores)
export default function TabRespaldos() {
  const [estado, setEstado] = useState(null);
  const [creando, setCreando] = useState(false);

  const cargar = useCallback(() => {
    obtenerRespaldos().then(setEstado).catch(() => toast.error('No se pudo cargar el estado de las copias'));
  }, []);
  useEffect(cargar, [cargar]);

  const crear = async () => {
    setCreando(true);
    try {
      setEstado(await crearRespaldo());
      toast.success('Copia de seguridad creada');
    } catch (err) {
      toast.error(mensajeError(err, 'No se pudo crear la copia'));
    } finally {
      setCreando(false);
    }
  };

  if (!estado) return <p className={styles.nota}>Cargando…</p>;

  const ultima = estado.respaldos.find((r) => r.nombre.endsWith('.dump'));
  const listo = estado.activo && estado.pg_dump_disponible;
  const hora = `${String(estado.hora).padStart(2, '0')}:00`;

  return (
    <div className={styles.pagina}>
      <section className={styles.estado}>
        <span className={`${styles.icono} ${listo ? styles.ok : styles.alerta}`}>
          {listo ? <ShieldCheck size={20} /> : <TriangleAlert size={20} />}
        </span>
        <div className={styles.estadoTexto}>
          <h2>{listo ? 'Copias automáticas activas' : 'Copias automáticas sin funcionar'}</h2>
          {listo ? (
            <p>
              Se hace una copia cada día a las {hora} y se guardan {estado.retencion_dias} días.
              {ultima ? <> La última fue <b title={fechaCompleta(ultima.fecha)}>{fechaRelativa(ultima.fecha)}</b>.</> : ' Todavía no hay ninguna.'}
            </p>
          ) : (
            <p>
              {!estado.activo
                ? 'Están desactivadas (RESPALDOS_ACTIVOS en la configuración del servidor).'
                : 'El servidor no tiene instalado pg_dump (paquete postgresql-client), que se necesita para copiar la base de datos.'}
            </p>
          )}
        </div>
        <button type="button" className={styles.boton} onClick={crear} disabled={creando || !estado.pg_dump_disponible}>
          {creando ? <Loader2 size={15} className={styles.girar} /> : <Database size={15} />}
          {creando ? 'Creando…' : 'Crear copia ahora'}
        </button>
      </section>

      <section className={styles.lista}>
        <h3>Copias guardadas</h3>
        {estado.respaldos.length === 0 ? (
          <p className={styles.nota}>Aún no hay copias.</p>
        ) : (
          <table>
            <thead><tr><th>Archivo</th><th>Contenido</th><th>Fecha</th><th>Tamaño</th><th /></tr></thead>
            <tbody>
              {estado.respaldos.map((r) => (
                <tr key={r.nombre}>
                  <td>{r.nombre}</td>
                  <td>{tipoDe(r.nombre)}</td>
                  <td title={fechaCompleta(r.fecha)}>{fechaRelativa(r.fecha)}</td>
                  <td>{formatoTamano(r.tamano)}</td>
                  <td>
                    <button type="button" className={styles.descargar} onClick={() => descargarRespaldo(r.nombre).catch(() => toast.error('No se pudo descargar'))} aria-label={`Descargar ${r.nombre}`}>
                      <Download size={15} />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <p className={styles.nota}>Para restaurar la base de datos: <code>pg_restore -d helios --clean archivo.dump</code>. Los archivos subidos se descomprimen en la carpeta del backend.</p>
      </section>
    </div>
  );
}
