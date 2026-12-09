import { useCallback, useEffect, useState } from 'react';
import { Outlet } from 'react-router-dom';
import { listarEspacios } from '../../api/espacios';
import PageContainer from '../../components/ui/PageContainer';
import { useAuth } from '../../hooks/useAuth';
import shared from '../../styles/shared.module.css';

/**
 * Mis archivos: el explorador de Documentos de los proyectos, que recibe el espacio personal como «proyecto»
 * por el contexto del Outlet. No lleva cabecera: su nombre va en la ruta de la ventana.
 */
export default function EspacioLayout() {
  const { tieneSeccion } = useAuth();
  const [espacio, setEspacio] = useState(null);
  const [error, setError] = useState('');

  const cargar = useCallback(async () => {
    try {
      setEspacio((await listarEspacios()).personal);
      setError('');
    } catch {
      setError('No se pudieron cargar tus archivos.');
    }
  }, []);

  useEffect(() => { cargar(); }, [cargar]);

  if (!tieneSeccion('documentos')) {
    return <PageContainer><p className={shared.errorBanner}>Tu rol necesita también la sección «Documentos» para ver archivos.</p></PageContainer>;
  }
  if (error) return <PageContainer><p className={shared.errorBanner}>{error}</p></PageContainer>;
  if (!espacio) return <p className={shared.loadingText} style={{ padding: '2rem' }}>Cargando…</p>;

  return (
    <PageContainer wide>
      <Outlet key={espacio.id} context={{ proyecto: espacio, enArchivos: true }} />
    </PageContainer>
  );
}
