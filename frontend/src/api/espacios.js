import client from './client';

// { personal }: el espacio personal se crea la primera vez
export const listarEspacios = async () => {
  const response = await client.get('/espacios');
  return response.data;
};

// Ruta de un espacio en la app (los enlaces a /proyectos/:id de un espacio se redirigen aqui)
export const rutaEspacio = () => '/archivos';

// Donde abrir un documento o carpeta segun este en un proyecto o en Mis archivos.
// objeto: { tipo: 'documento' | 'carpeta', id, proyecto_id, proyecto_tipo }
export const rutaObjeto = (objeto) => {
  const base = objeto.proyecto_tipo === 'personal' ? '/archivos' : `/proyectos/${objeto.proyecto_id}/documentos`;
  return `${base}?${objeto.tipo === 'carpeta' ? 'carpeta' : 'doc'}=${objeto.id}`;
};

// Clave de un documento o carpeta («d:ID» / «c:ID»): la misma de los Favoritos de la barra lateral
export const claveObjeto = (objeto) => `${objeto.tipo === 'documento' ? 'd' : 'c'}:${objeto.id}`;

// Nombre del lugar: "Mis archivos", el del espacio o el del proyecto
export const nombreLugar = (objeto) => (objeto.proyecto_tipo === 'personal' ? 'Mis archivos' : objeto.proyecto_nombre);
