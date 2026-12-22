/* ══ CAPTURAS DE PANTALLA (alineaciones y lesionados) ══════════════════════════════════════════════
   Aquí vive lo que no es pantalla:
   · el permiso para usar la galería de fotos (se guarda en este dispositivo y se puede quitar), y
   · la preparación de cada imagen: se abre, se reduce y se vuelve a guardar como JPEG liviano antes de mandarla al servidor.
   Las fotos se procesan en el teléfono. Al volver a dibujarlas se pierden los datos ocultos de la foto (ubicación, fecha, cámara…).
   Nada se guarda: ni las imágenes ni su contenido quedan en este dispositivo (solo el «sí» del permiso). */

export const MAX_CAPTURAS = 6;                 // el servidor acepta hasta 6 por análisis
export const PERMISO_KEY = "tipsterbot:permiso-galeria:v1";

const MAX_BYTES = 420 * 1024;                  // cada captura, ya reducida (6 × 420 KB ≈ 3,4 MB en base64: cabe en los 4,5 MB de Vercel)
const MAX_ORIGINAL = 30 * 1024 * 1024;         // un archivo más grande que esto ni se intenta abrir
const MAX_PIXELES_ORIGINAL = 120e6;            // ni una imagen de más de 120 megapíxeles (el teléfono se quedaría sin memoria)
const MAX_PIXELES = 2.6e6;                     // tamaño final máximo
const LADOS = [2200, 1800, 1500, 1200, 1000];  // lado más largo a probar, de mayor a menor calidad de lectura
const CALIDADES = [0.85, 0.75, 0.65, 0.55];
const LADO_MINIATURA = 240;

/* Error con un mensaje listo para mostrarle al usuario. */
export class CapturaError extends Error {}

/* ── Permiso de galería ────────────────────────────────────────────────────────────────────────────
   Los navegadores no tienen un «permiso de galería» como las apps: solo dejan ver las fotos que tú eliges en el selector del teléfono.
   Por eso la app te pide su propio permiso ANTES de abrir el selector, lo recuerda y puedes quitarlo cuando quieras. */
export function leerPermiso() {
  try { return window.localStorage.getItem(PERMISO_KEY) === "si"; } catch (e) { return false; }
}
export function guardarPermiso() {
  try { window.localStorage.setItem(PERMISO_KEY, "si"); return true; } catch (e) { return false; }
}
export function olvidarPermiso() {
  try { window.localStorage.removeItem(PERMISO_KEY); } catch (e) { /* sin acceso al almacenamiento: no hay nada que borrar */ }
}

/* ── Archivos ───────────────────────────────────────────────────────────────────────────────────── */
const EXT_IMAGEN = /\.(jpe?g|png|webp|gif|bmp|avif|heic|heif)$/i;
const TIPOS_IMAGEN = /^image\/(jpeg|jpg|pjpeg|png|webp|gif|bmp|avif|heic|heif)$/i;
export const esImagen = f => !!f && (TIPOS_IMAGEN.test(f.type || "") || (!f.type && EXT_IMAGEN.test(f.name || "")));

/* Las imágenes que trae una lista de archivos (portapapeles o arrastre). */
export const imagenesDe = lista => Array.from((lista && lista.files) || []).filter(esImagen);

const corto = (s, n = 26) => {
  const t = String(s || "imagen");
  return t.length > n ? t.slice(0, n - 1) + "…" : t;
};

function abrir(file) {
  return new Promise((ok, mal) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    const nombre = corto(file.name);
    img.onload = () => ok({ img, url });
    img.onerror = () => {
      URL.revokeObjectURL(url);
      mal(new CapturaError(
        "No pude abrir «" + nombre + "». " +
        (/heic|heif/i.test((file.type || "") + (file.name || ""))
          ? "Es una foto en formato HEIC: elige una captura de pantalla (JPG o PNG) o cambia la cámara a «Más compatible»."
          : "Prueba con otra imagen.")
      ));
    };
    img.src = url;
  });
}

const aBlob = (canvas, calidad) =>
  new Promise(ok => {
    try { canvas.toBlob(b => ok(b), "image/jpeg", calidad); } catch (e) { ok(null); }
  });

const aBase64 = blob =>
  new Promise((ok, mal) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result || "");
      const i = s.indexOf(",");
      i === -1 ? mal(new Error("lectura")) : ok(s.slice(i + 1));
    };
    r.onerror = () => mal(new Error("lectura"));
    r.readAsDataURL(blob);
  });

/* Tamaño final: el lado más largo no pasa de `lado` y la imagen no pasa de MAX_PIXELES. Nunca se agranda. */
function tamano(w, h, lado) {
  let k = Math.min(1, lado / Math.max(w, h));
  const px = w * k * h * k;
  if (px > MAX_PIXELES) k *= Math.sqrt(MAX_PIXELES / px);
  return [Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))];
}

function dibujar(img, w, h) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  if (!g) throw new CapturaError("Este navegador no puede preparar la imagen. Prueba con otro.");
  g.fillStyle = "#ffffff"; // los PNG con transparencia quedarían negros al pasar a JPEG
  g.fillRect(0, 0, w, h);
  g.imageSmoothingEnabled = true;
  g.imageSmoothingQuality = "high";
  g.drawImage(img, 0, 0, w, h);
  return c;
}

/* Abre un archivo de imagen y lo devuelve listo para mandar:
   { id, mime: "image/jpeg", data (base64 sin prefijo), thumb (miniatura), bytes, nombre }.
   Lanza CapturaError con un mensaje claro si no se puede. */
export async function prepararCaptura(file) {
  const nombre = corto(file && file.name);
  if (!esImagen(file)) throw new CapturaError("«" + nombre + "» no es una imagen.");
  if (file.size > MAX_ORIGINAL) throw new CapturaError("«" + nombre + "» pesa demasiado (más de 30 MB). Elige otra.");
  if (file.size === 0) throw new CapturaError("«" + nombre + "» está vacía.");

  const { img, url } = await abrir(file);
  try {
    const w = img.naturalWidth, h = img.naturalHeight;
    if (!w || !h) throw new CapturaError("No pude abrir «" + nombre + "». Prueba con otra imagen.");
    if (w * h > MAX_PIXELES_ORIGINAL) throw new CapturaError("«" + nombre + "» es demasiado grande. Elige una captura de pantalla.");

    let blob = null;
    let usados = null;
    for (const lado of LADOS) {
      const [tw, th] = tamano(w, h, lado);
      if (usados && usados[0] === tw && usados[1] === th) continue; // ya se probó ese tamaño (imagen chica)
      usados = [tw, th];
      const canvas = dibujar(img, tw, th);
      for (const q of CALIDADES) {
        const b = await aBlob(canvas, q);
        if (b && b.size > 0 && b.size <= MAX_BYTES) { blob = b; break; }
      }
      if (blob) break;
    }
    if (!blob) throw new CapturaError("«" + nombre + "» pesa demasiado incluso reducida. Prueba con otra captura.");

    const [mw, mh] = tamano(w, h, LADO_MINIATURA);
    let thumb = "";
    try { thumb = dibujar(img, mw, mh).toDataURL("image/jpeg", 0.7); } catch (e) { /* sin miniatura: la captura se manda igual */ }
    const data = await aBase64(blob);
    return {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
      mime: "image/jpeg", data, thumb, bytes: blob.size, nombre
    };
  } finally {
    URL.revokeObjectURL(url);
  }
}
