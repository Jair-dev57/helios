import { useOutletContext } from 'react-router-dom';
import ChatDocumentos from '../../../components/asistente/ChatDocumentos';
import styles from './ProyectoAsistente.module.css';

const SUGERENCIAS = [
  'Resume los documentos del proyecto',
  '¿Qué fechas o plazos aparecen?',
  '¿Qué montos o cifras se mencionan?',
];

// Pestaña «Preguntar a la IA»: el chat limitado a los documentos de este proyecto
export default function ProyectoAsistente() {
  const { proyecto } = useOutletContext();
  return (
    <div className={styles.panel}>
      <ChatDocumentos key={proyecto.id} proyectoId={proyecto.id} nombreAlcance={proyecto.nombre} sugerencias={SUGERENCIAS} />
    </div>
  );
}
