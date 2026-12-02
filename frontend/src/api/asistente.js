import client from './client';

// Pregunta a la IA sobre los documentos: { pregunta, proyecto_id?, carpeta_id?, cliente_id?, historial }
export const preguntarIA = async (datos) => {
  const { data } = await client.post('/asistente/preguntar', datos);
  return data;
};

// Busqueda rapida en el contenido: no usa la IA ni gasta cupo
export const busquedaRapida = async (q, alcance = {}) => {
  const { data } = await client.get('/asistente/contenido', { params: { q, ...alcance } });
  return data;
};

export const cupoIA = async () => {
  const { data } = await client.get('/asistente/cupo');
  return data;
};
