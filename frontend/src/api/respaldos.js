import client from './client';

export const obtenerRespaldos = async () => {
  const { data } = await client.get('/respaldos');
  return data;
};

export const crearRespaldo = async () => {
  const { data } = await client.post('/respaldos', {}, { timeout: 30 * 60 * 1000 });
  return data;
};

// Los archivos se piden con el token, así que se bajan como blob y se guardan desde aquí
export const descargarRespaldo = async (nombre) => {
  const { data } = await client.get(`/respaldos/${encodeURIComponent(nombre)}/descargar`, { responseType: 'blob' });
  const url = URL.createObjectURL(data);
  const enlace = document.createElement('a');
  enlace.href = url;
  enlace.download = nombre;
  enlace.click();
  URL.revokeObjectURL(url);
};
