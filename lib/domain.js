const LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const SCHEME_RE = /^[a-z][a-z0-9+.-]*:\/\//i;

/**
 * Convierte lo que escribe la persona (dominio o URL) en un dominio normalizado:
 * minúsculas, sin esquema, ruta, puerto ni prefijo "www.".
 * Lanza un Error con un mensaje en español si la entrada no es válida.
 */
export function normalizeDomain(input) {
  if (typeof input !== 'string') {
    throw new Error('Introduce un dominio o una URL.');
  }

  let raw = input.trim();
  if (!raw) {
    throw new Error('Introduce un dominio o una URL.');
  }
  if (/\s/.test(raw)) {
    throw new Error('El dominio no puede contener espacios.');
  }

  if (!SCHEME_RE.test(raw)) {
    raw = `http://${raw}`;
  }

  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error('No parece un dominio válido. Prueba con algo como youtube.com.');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error('Solo se pueden bloquear direcciones http o https.');
  }
  if (url.username || url.password) {
    throw new Error('Escribe solo el dominio, sin usuario ni contraseña.');
  }

  let host = url.hostname.toLowerCase();
  if (host.endsWith('.')) {
    host = host.slice(0, -1);
  }
  if (host.startsWith('www.')) {
    host = host.slice(4);
  }

  if (!host) {
    throw new Error('No parece un dominio válido. Prueba con algo como youtube.com.');
  }
  if (host.includes(':') || /^[0-9.]+$/.test(host)) {
    throw new Error('Introduce un dominio (por ejemplo, youtube.com), no una dirección IP.');
  }
  if (host.length > 253) {
    throw new Error('El dominio es demasiado largo.');
  }

  const labels = host.split('.');
  if (labels.length < 2) {
    throw new Error('Introduce un dominio completo, por ejemplo youtube.com.');
  }
  if (!labels.every((label) => LABEL_RE.test(label))) {
    throw new Error('No parece un dominio válido. Prueba con algo como youtube.com.');
  }

  return host;
}

/** Patrón de permiso opcional que cubre http y https para el dominio y sus subdominios. */
export function originPatternForDomain(domain) {
  return `*://*.${domain}/*`;
}

/** Devuelve el dominio si es seguro para construir una URL, o null. */
export function safeDomain(value) {
  if (typeof value !== 'string') return null;
  if (value.length > 253) return null;
  try {
    return normalizeDomain(value) === value ? value : null;
  } catch {
    return null;
  }
}

/** URL raíz que se usa para volver al sitio tras una gracia. */
export function siteUrlForDomain(domain) {
  const safe = safeDomain(domain);
  if (!safe) throw new Error('Dominio no válido.');
  return `https://${safe}/`;
}
