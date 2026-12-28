// Calibración de la base de la NBA con temporadas pasadas (BALLDONTLIE, solo lectura).
// Para cada partido de temporada regular se predicen el margen y el total usando SOLO partidos anteriores a ese día:
//   ult5  → los últimos 5 terminados de cada equipo (la base de antes)
//   ult10 → los últimos 10
//   ven40 → todos los terminados de los últimos 40 días (la base de ahora)
//   temp  → todos los de la misma temporada hasta ese día (solo informativa: la descarga de la app no la trae)
// Uso:  NODE_USE_ENV_PROXY=1 node scripts/calibracion-nba.mjs             (descarga; si se corta, reanuda)
//       NODE_USE_ENV_PROXY=1 node scripts/calibracion-nba.mjs --autotest  (prueba de funciones, sin red)
// Caché: carpeta temporal del sistema, o la que indiques en CALIBRACION_NBA_DIR. Con la caché completa no consulta la API.
// Clave: si el entorno no tiene el secreto de red, pon tu clave en BALLDONTLIE_API_KEY. El script nunca la imprime.
import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";

const DIR = process.env.CALIBRACION_NBA_DIR || join(tmpdir(), "tipsterbot-calibracion-nba");
const RESULTADO = DIR + "/resultado.json";
const TEMPORADAS = [2023, 2024, 2025, 2026]; // 2026 = temporada 2026-27 (en curso)
const PAUSA_MS = 13000;                      // plan gratis: 5 peticiones por minuto
const MIN_BASE = 5;                          // cada equipo necesita al menos 5 partidos en la base
const DAY = 86400e3;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const media = (xs, f) => (xs.length ? xs.reduce((s, x) => s + f(x), 0) / xs.length : NaN);

/* ── Descarga por páginas, con reanudación ───────────────────── */
function archivos() {
  return existsSync(DIR) ? readdirSync(DIR).filter(f => /^pagina_\d{4}\.json$/.test(f)).sort() : [];
}
function paginasGuardadas() {
  const fs = archivos();
  // Solo puede quedar a medias la última escritura: se descarta y esa página se vuelve a pedir.
  if (fs.length) {
    const ult = DIR + "/" + fs[fs.length - 1];
    try { JSON.parse(readFileSync(ult, "utf8")); } catch { unlinkSync(ult); }
  }
  return archivos().map(f => JSON.parse(readFileSync(DIR + "/" + f, "utf8")));
}
async function pedir(cursor) {
  const p = new URLSearchParams();
  for (const t of TEMPORADAS) p.append("seasons[]", String(t));
  p.set("per_page", "100");
  if (cursor !== null) p.set("cursor", String(cursor));
  const url = "https://api.balldontlie.io/v1/games?" + p.toString();
  const clave = process.env.BALLDONTLIE_API_KEY;
  for (let intento = 1; intento <= 6; intento++) {
    const res = await fetch(url, clave ? { headers: { Authorization: clave } } : {});
    if (res.status === 429) { console.log("   límite de peticiones: espero 65 s"); await sleep(65000); continue; }
    if (!res.ok) throw new Error("BALLDONTLIE respondió HTTP " + res.status + ". ¿Está guardada la clave como secreto de red del entorno?");
    return res.json();
  }
  throw new Error("BALLDONTLIE siguió limitando las peticiones");
}
async function descargar() {
  mkdirSync(DIR, { recursive: true });
  const previas = paginasGuardadas();
  if (previas.length && previas[previas.length - 1].next_cursor === null) return previas.flatMap(p => p.data);
  let cursor = previas.length ? previas[previas.length - 1].next_cursor : null;
  let n = previas.length, primera = true;
  while (primera || cursor !== null) {
    if (!primera) await sleep(PAUSA_MS);
    primera = false;
    const cuerpo = await pedir(cursor);
    const sig = cuerpo.meta && cuerpo.meta.next_cursor != null ? cuerpo.meta.next_cursor : null;
    n++;
    writeFileSync(DIR + "/pagina_" + String(n).padStart(4, "0") + ".json", JSON.stringify({ data: cuerpo.data, next_cursor: sig }));
    console.log("   página " + n + ": " + cuerpo.data.length + " partidos");
    cursor = sig;
  }
  return paginasGuardadas().flatMap(p => p.data);
}

/* ── Partidos y bases ────────────────────────────────────────── */
function partido(r) {
  if (!r || !r.home_team || !r.visitor_team) return null;
  const hs = Number(r.home_team_score), vs = Number(r.visitor_team_score);
  const fin = /^final/i.test(String(r.status || "")) || r.status_state === "final";
  if (!fin || !Number.isFinite(hs) || !Number.isFinite(vs) || hs + vs <= 0) return null;
  if (/pre/i.test(String(r.season_type || ""))) return null; // temporada previa: no entra
  return {
    id: r.id, season: r.season, post: !!r.postseason,
    ms: Date.parse(String(r.date).slice(0, 10) + "T00:00:00Z"),
    local: r.home_team.id, visitante: r.visitor_team.id, hs, vs
  };
}
// Terminados de cada equipo, en orden de fecha. Cada entrada es el partido visto desde ese equipo.
function historias(partidos) {
  const por = new Map();
  const añadir = (equipo, p, gf, gc) => {
    if (!por.has(equipo)) por.set(equipo, []);
    por.get(equipo).push({ id: p.id, ms: p.ms, season: p.season, margen: gf - gc, total: gf + gc });
  };
  for (const p of partidos) { añadir(p.local, p, p.hs, p.vs); añadir(p.visitante, p, p.vs, p.hs); }
  for (const arr of por.values()) arr.sort((x, y) => x.ms - y.ms || x.id - y.id);
  return por;
}
// Posición del primer partido con fecha >= ms: todo lo anterior a esa posición es ANTERIOR al partido analizado.
function primerIndiceDesde(arr, ms) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid].ms < ms) lo = mid + 1; else hi = mid; }
  return lo;
}
const BASES = {
  ult5:  (arr, p) => { const k = primerIndiceDesde(arr, p.ms); return arr.slice(Math.max(0, k - 5), k); },
  ult10: (arr, p) => { const k = primerIndiceDesde(arr, p.ms); return arr.slice(Math.max(0, k - 10), k); },
  ven40: (arr, p) => {
    const k = primerIndiceDesde(arr, p.ms), desde = p.ms - 40 * DAY;
    let i = k; while (i > 0 && arr[i - 1].ms >= desde) i--;
    return arr.slice(i, k);
  },
  temp:  (arr, p) => {
    const k = primerIndiceDesde(arr, p.ms);
    let i = k; while (i > 0 && arr[i - 1].season === p.season) i--;
    return arr.slice(i, k);
  }
};

/* ── Predicción y métricas ───────────────────────────────────── */
// Predicción del margen local − visitante y del total, con la base dada; el error es predicción − realidad.
function fila(f, v, HA) {
  const [bl, bv] = f.bases[v];
  const predM = media(bl, x => x.margen) - media(bv, x => x.margen) + HA;
  const predT = (media(bl, x => x.total) + media(bv, x => x.total)) / 2;
  const realM = f.p.hs - f.p.vs, realT = f.p.hs + f.p.vs;
  return { em: predM - realM, et: predT - realT, acierto: (predM > 0) === (realM > 0) };
}
function metricas(lista) {
  const n = lista.length;
  if (!n) return { n: 0 };
  const mae = k => lista.reduce((s, x) => s + Math.abs(x[k]), 0) / n;
  const rmse = k => Math.sqrt(lista.reduce((s, x) => s + x[k] * x[k], 0) / n);
  const sesgo = k => lista.reduce((s, x) => s + x[k], 0) / n;
  return {
    n,
    mae_margen: mae("em"), rmse_margen: rmse("em"), sesgo_margen: sesgo("em"),
    acierto_ganador: lista.filter(x => x.acierto).length / n,
    mae_total: mae("et"), rmse_total: rmse("et"), sesgo_total: sesgo("et")
  };
}

/* ── Principal ───────────────────────────────────────────────── */
async function main() {
  const crudos = await descargar();
  const partidos = crudos.map(partido).filter(Boolean);
  const por = historias(partidos);
  // Solo temporada regular, y solo si las cuatro bases tienen al menos MIN_BASE partidos por equipo (misma muestra para todas).
  const F = [];
  for (const p of partidos) {
    if (p.post) continue;
    const aL = por.get(p.local) || [], aV = por.get(p.visitante) || [];
    const bases = {};
    let ok = true;
    for (const [v, f] of Object.entries(BASES)) {
      const bl = f(aL, p), bv = f(aV, p);
      if (bl.length < MIN_BASE || bv.length < MIN_BASE) { ok = false; break; }
      bases[v] = [bl, bv];
    }
    if (ok) F.push({ p, bases });
  }
  const realM = F.map(f => f.p.hs - f.p.vs), realT = F.map(f => f.p.hs + f.p.vs);
  const HA = media(realM, x => x);      // ventaja de local medida en la muestra (la misma para todas las bases)
  const totalMedio = media(realT, x => x);
  const tamanoBase = v => media(F.flatMap(f => [f.bases[v][0].length, f.bases[v][1].length]), x => x);
  const variantes = Object.keys(BASES);
  const res = {
    partidos_descargados: crudos.length, partidos_evaluados: F.length,
    ventaja_de_local: HA, tamano_medio_de_base: Object.fromEntries(variantes.map(v => [v, tamanoBase(v)])),
    por_variante: {}, por_temporada: {}, constante: null
  };
  for (const v of variantes) res.por_variante[v] = metricas(F.map(f => fila(f, v, HA)));
  for (const t of TEMPORADAS) {
    res.por_temporada[t] = {};
    for (const v of variantes) res.por_temporada[t][v] = metricas(F.filter(f => f.p.season === t).map(f => fila(f, v, HA)));
  }
  // Referencia sin información de los equipos: margen = ventaja de local; total = promedio de la muestra.
  res.constante = metricas(F.map((f, i) => ({
    em: HA - realM[i], et: totalMedio - realT[i], acierto: (HA > 0) === (realM[i] > 0)
  })));
  writeFileSync(RESULTADO, JSON.stringify(res, null, 2));

  const d = x => (Number.isFinite(x) ? x.toFixed(2) : "–");
  const pct = x => (Number.isFinite(x) ? (100 * x).toFixed(1) + " %" : "–");
  const linea = (nombre, m) => console.log(
    nombre.padEnd(10) + " | " + String(m.n).padStart(5) + " | " + d(m.mae_margen).padStart(10) + " | " +
    d(m.rmse_margen).padStart(11) + " | " + pct(m.acierto_ganador).padStart(15) + " | " + d(m.mae_total).padStart(9) + " | " + d(m.rmse_total).padStart(10)
  );
  console.log("\nPartidos descargados: " + crudos.length + " · evaluados (temporada regular, bases completas): " + F.length);
  console.log("Ventaja de local medida: " + d(HA) + " puntos · total medio: " + d(totalMedio));
  console.log("Tamaño medio de la base por equipo: " + variantes.map(v => v + " " + d(tamanoBase(v))).join(" · ") + "\n");
  console.log("base       |     n | MAE margen | RMSE margen | acierto ganador | MAE total | RMSE total");
  for (const v of variantes) linea(v, res.por_variante[v]);
  linea("constante", res.constante);
  for (const t of TEMPORADAS) {
    console.log("\nTemporada " + t + " (" + t + "-" + String((t + 1) % 100).padStart(2, "0") + "):");
    for (const v of variantes) linea(v, res.por_temporada[t][v]);
  }
  console.log("\nResultado guardado en " + RESULTADO);
}

/* ── Prueba de funciones (sin red, sin datos reales) ─────────── */
function autotest() {
  let fallos = 0;
  const ok = (c, m) => { console.log((c ? "OK   " : "FAIL ") + m); if (!c) fallos++; };
  const D0 = Date.parse("2025-01-10T00:00:00Z");
  const dia = d => D0 + d * DAY;
  const juego = (id, d, margen, season = 2024) => ({ id, ms: dia(d), season, margen, total: 200 });
  // Ordenados por fecha, como los deja historias(). El partido analizado es el del día 0.
  const arr = [juego(0, -100, 20, 2023), juego(1, -60, 10), juego(2, -30, -5), juego(3, -10, 3),
    juego(4, -2, 7), juego(5, -1, 1), juego(6, 0, 50), juego(7, 5, -40)];
  const G = { ms: D0, season: 2024 };
  const ids = b => b.map(x => x.id).join(",");
  ok(ids(BASES.ult5(arr, G)) === "1,2,3,4,5", "ult5: los 5 últimos antes del día del partido");
  ok(ids(BASES.ult10(arr, G)) === "0,1,2,3,4,5", "ult10: hasta 10 anteriores (aquí hay 6)");
  ok(ids(BASES.ven40(arr, G)) === "2,3,4,5", "ven40: solo los de los últimos 40 días");
  ok(ids(BASES.temp(arr, G)) === "1,2,3,4,5", "temp: solo la misma temporada");
  ok(Math.abs(media(BASES.ult5(arr, G), x => x.margen) - 3.2) < 1e-9, "ult5: margen medio 3.2");
  ok(Math.abs(media(BASES.ven40(arr, G), x => x.margen) - 1.5) < 1e-9, "ven40: margen medio 1.5");
  ok(Object.values(BASES).every(f => f(arr, G).every(x => x.ms < G.ms)), "ninguna base usa el día del partido ni los posteriores");
  const base = { status: "Final", status_state: "final", home_team_score: 100, visitor_team_score: 90,
    home_team: { id: 1 }, visitor_team: { id: 2 }, date: "2025-01-09", season: 2024, postseason: false };
  ok(partido(base) !== null, "partido terminado se acepta");
  ok(partido({ ...base, status: "7:30 pm ET", status_state: "scheduled", home_team_score: 0, visitor_team_score: 0 }) === null, "partido programado se descarta");
  ok(partido({ ...base, season_type: "preseason", date: "2024-10-05" }) === null, "temporada previa se descarta");
  // Predicción de una fila: local con margen medio 3.2 (ult5), visitante con 0; ventaja 2; real +5 → error 0.2.
  const f = { p: { hs: 105, vs: 100 }, bases: { ult5: [arr.slice(1, 6), [{ margen: 0, total: 200 }]] } };
  const r = fila(f, "ult5", 2);
  ok(Math.abs(r.em - (3.2 + 2 - 5)) < 1e-9, "fila: error de margen = predicción − real");
  console.log(fallos ? fallos + " FALLO(S)" : "Prueba de código OK (sin datos reales)");
  process.exit(fallos ? 1 : 0);
}

if (process.argv.includes("--autotest")) autotest();
else main().catch(e => { console.error("ERROR: " + e.message); process.exit(1); });
