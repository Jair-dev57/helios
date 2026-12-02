import client from './client';

// Busqueda global o, con proyectoId, solo dentro de ese proyecto. Incluye pasajes del contenido de los documentos.
export const buscarGlobal = async (query, proyectoId) => {
  const params = { q: query };
  if (proyectoId) params.proyecto_id = proyectoId;
  const { data } = await client.get('/busqueda', { params });
  return data;
};
