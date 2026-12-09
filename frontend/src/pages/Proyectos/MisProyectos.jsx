import { Navigate, useSearchParams } from 'react-router-dom';
import PageContainer from '../../components/ui/PageContainer';
import { useAuth } from '../../hooks/useAuth';
import Proyectos from './Proyectos';

/**
 * Todos los proyectos (el explorador). Enlaces viejos: ?ver=clientes lleva a Clientes (ahora en la barra
 * lateral).
 */
export default function MisProyectos() {
  const { tieneSeccion } = useAuth();
  const [params] = useSearchParams();
  const soloClientes = !tieneSeccion('proyectos') && tieneSeccion('clientes');
  if (params.get('ver') === 'clientes' || soloClientes) return <Navigate to="/proyectos/clientes" replace />;
  if (!tieneSeccion('proyectos')) return <PageContainer><p>Tu rol no tiene acceso a proyectos ni a clientes.</p></PageContainer>;

  return (
    <PageContainer wide>
      <Proyectos />
    </PageContainer>
  );
}
