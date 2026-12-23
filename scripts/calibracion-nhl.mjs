// Calibración del modelo de hockey (NHL): validación caminando hacia adelante.
//
// Uso (Node 18 o superior, sin instalar nada):
//   node scripts/calibracion-nhl.mjs                  evalúa pages/api/analyze.js de este repositorio
//   node scripts/calibracion-nhl.mjs ruta/analyze.js  evalúa otra versión de ese archivo (por ejemplo la de 0f23c5b)
//
// Qué hace:
//   1. Baja los calendarios de los 33 equipos de la NHL, temporadas 2022-23 a 2026-27 (api-web.nhle.com; la API es
//      para uso personal y no comercial, ver el README). Los guarda en la carpeta temporal del sistema, así que la
//      siguiente vez no vuelve a bajarlos.
//   2. Arma los partidos terminados (temporada regular y playoffs) con la misma lógica de producción: nhlGame y nhlRow.
//   3. Para cada partido de temporada regular de 2023-24 a 2026-27 usa solo los partidos anteriores de la MISMA
//      temporada, como si fuera en vivo, y mide la pérdida logarítmica del ganador, el hándicap -1.5, el total 5.5,
//      el total 6.5 y la doble oportunidad 1X a 60 minutos.
//
// Límites: las constantes de HOCKEY se midieron con estas mismas temporadas, así que la mejora real puede ser algo
// menor que la que sale aquí. Esto mide la calidad de las probabilidades, no si una cuota tiene valor.
//
// Sobre el archivo: pages/api/analyze.js no tiene importaciones, así que se carga tal cual como módulo y se le añade
// al final una línea que exporta el modelo. El archivo no se modifica. La raíz del repositorio es CommonJS, por eso
// Node no puede importarlo directamente.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ANALYZE_DEL_REPO = path.join(RAIZ, "pages", "api", "analyze.js");
const CACHE = path.join(os.tmpdir(), "tipsterbot-calendarios-nhl");
const EQUIPOS = ["ANA", "ARI", "BOS", "BUF", "CAR", "CBJ", "CGY", "CHI", "COL", "DAL", "DET", "EDM", "FLA", "LAK", "MIN",
  "MTL", "NJD", "NSH", "NYI", "NYR", "OTT", "PHI", "PIT", "SEA", "SJS", "STL", "TBL", "TOR", "UTA", "VAN", "VGK", "WPG", "WSH"];
const TEMPORADAS = ["20222023", "20232024", "20242025", "20252026", "20262027"];
const PRUEBAS = ["20232024", "20242025", "20252026", "20262027"];
const CLAVES = ["win", "h15", "t55", "t65", "x1"];
const NOMBRES = { win: "ganador", h15: "hándicap -1.5", t55: "total 5.5", t65: "total 6.5", x1: "1X a 60 min" };

/* ── 1. Calendarios ───────────────────────────────────────────────────── */

async function calendario(equipo, temporada) {
  const archivo = path.join(CACHE, `${equipo}_${temporada}.json`);
  if (fs.existsSync(archivo)) {
    try {
      return JSON.parse(fs.readFileSync(archivo, "utf8"));
    } catch {
      fs.rmSync(archivo); // archivo a medias (se cortó una descarga): se vuelve a bajar
    }
  }
  const url = `https://api-web.nhle.com/v1/club-schedule-season/${equipo}/${temporada}`;
  let motivo = "";
  for (let intento = 1; intento <= 4; intento++) {
    try {
      const res = await fetch(url, { headers: { accept: "application/json" } });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const cuerpo = await res.json();
      fs.mkdirSync(CACHE, { recursive: true });
      fs.writeFileSync(archivo, JSON.stringify(cuerpo));
      return cuerpo;
    } catch (e) {
      motivo = e.message;
      await new Promise(r => setTimeout(r, 1000 * intento));
    }
  }
  throw new Error(`no se pudo bajar ${url} (${motivo}). Si estás detrás de un proxy, en Node 22.21 o superior prueba con NODE_USE_ENV_PROXY=1`);
}

async function descargarCalendarios() {
  const trabajos = TEMPORADAS.flatMap(t => EQUIPOS.map(e => ({ e, t })));
  const cargas = [];
  let siguiente = 0;
  const trabajador = async () => {
    while (siguiente < trabajos.length) {
      const { e, t } = trabajos[siguiente++];
      cargas.push(await calendario(e, t));
    }
  };
  await Promise.all(Array.from({ length: 6 }, trabajador));
  return cargas;
}

/* ── 2. Modelo: se carga analyze.js tal cual, con una línea de exportación añadida en memoria ── */

async function cargarModelo(ruta) {
  const codigo = fs.readFileSync(ruta, "utf8");
  if (/^import\s/m.test(codigo))
    throw new Error(`${ruta} tiene importaciones; este script solo puede cargar un analyze.js sin ellas`);
  const exporta = "\nexport { HOCKEY, MARKETS, nhlGame, nhlRow, hockeyModel };\n";
  return import("data:text/javascript;base64," + Buffer.from(codigo + exporta, "utf8").toString("base64"));
}

/* ── 3. Partidos terminados y filas previas de cada equipo (misma temporada, la más reciente primero) ── */

function construirPartidos(D, cargas) {
  const porId = new Map();
  for (const cuerpo of cargas)
    for (const r of cuerpo.games || []) {
      if (r.gameType !== 2 && r.gameType !== 3) continue; // temporada regular y playoffs
      const g = D.nhlGame(r);
      if (!g || !g.finished) continue;
      if (!porId.has(g.id)) porId.set(g.id, { ...g, season: String(r.season) });
    }
  const partidos = [...porId.values()].sort((a, b) => a.ts - b.ts || a.id - b.id);
  const historial = new Map();
  for (const g of partidos) {
    const kl = g.season + "|" + g.home.id, kv = g.season + "|" + g.away.id;
    g.prevH = (historial.get(kl) || []).slice().reverse();
    g.prevA = (historial.get(kv) || []).slice().reverse();
    const filaL = D.nhlRow(g, g.home.id), filaV = D.nhlRow(g, g.away.id);
    if (!historial.has(kl)) historial.set(kl, []);
    if (!historial.has(kv)) historial.set(kv, []);
    historial.get(kl).push(filaL);
    historial.get(kv).push(filaV);
    // Lo que de verdad pasó en cada mercado
    const margen = g.hs - g.vs;
    const empate60 = g.last === "OT" || g.last === "SO";
    const total = g.hs + g.vs - (g.last === "SO" ? 1 : 0); // el gol de penales no cuenta como gol del partido
    g.y = {
      win: margen > 0 ? 1 : 0, h15: margen >= 2 ? 1 : 0,
      t55: total > 5.5 ? 1 : 0, t65: total > 6.5 ? 1 : 0,
      x1: empate60 || margen > 0 ? 1 : 0
    };
  }
  return partidos;
}

/* ── 4. Predicción y evaluación ───────────────────────────────────────── */

const perdida = (p, y) => {
  const q = Math.min(Math.max(p, 1e-9), 1 - 1e-9);
  return -(y * Math.log(q) + (1 - y) * Math.log(1 - q));
};
const mercado = (M, id) => M.MARKETS.hockey.find(m => m.id === id);

function predecir(M, g) {
  const V = M.HOCKEY.VENTANA;
  const prevH = g.prevH.slice(0, V), prevA = g.prevA.slice(0, V);
  if (!prevH.length || !prevA.length) return null;
  const m = M.hockeyModel(prevH, prevA, false);
  return {
    win: m.prob(mercado(M, "ganador"), "1"),
    h15: m.prob(mercado(M, "handicap"), "1", -1.5),
    t55: m.prob(mercado(M, "goles"), "MAS", 5.5),
    t65: m.prob(mercado(M, "goles"), "MAS", 6.5),
    x1: m.prob(mercado(M, "dc"), "1X")
  };
}

function evaluar(M, partidos) {
  const vacio = () => ({ n: 0, perdida: Object.fromEntries(CLAVES.map(k => [k, 0])) });
  const res = { porTemporada: Object.fromEntries(PRUEBAS.map(t => [t, vacio()])), total: vacio(), t55: [] };
  for (const g of partidos) {
    const p = predecir(M, g);
    if (!p) continue;
    for (const d of [res.porTemporada[g.season], res.total]) {
      d.n++;
      for (const k of CLAVES) d.perdida[k] += perdida(p[k], g.y[k]);
    }
    res.t55.push({ p: p.t55, y: g.y.t55 });
  }
  return res;
}

const suma = d => (d.perdida.win + d.perdida.h15 + d.perdida.t55 + d.perdida.x1) / d.n;
const temporada = t => t.slice(0, 4) + "-" + t.slice(6);
const f4 = x => x.toFixed(4);

function quintiles(arr) {
  const s = arr.slice().sort((a, b) => a.p - b.p);
  const salida = [];
  for (let i = 0; i < 5; i++) {
    const parte = s.slice(Math.floor(i * s.length / 5), Math.floor((i + 1) * s.length / 5));
    const media = k => parte.reduce((x, r) => x + r[k], 0) / parte.length * 100;
    salida.push(`${media("p").toFixed(1)}→${media("y").toFixed(1)}`);
  }
  return salida.join("   ");
}

/* ── Principal ────────────────────────────────────────────────────────── */

async function main() {
  const ruta = process.argv[2] ? path.resolve(process.argv[2]) : ANALYZE_DEL_REPO;
  console.log("Calendarios de la NHL: los usa de la caché o los baja (la primera vez puede tardar un minuto)…");
  const cargas = await descargarCalendarios();
  const D = await cargarModelo(ANALYZE_DEL_REPO); // datos: siempre con la lógica de este repositorio
  const M = ruta === ANALYZE_DEL_REPO ? D : await cargarModelo(ruta); // el modelo que se evalúa
  const partidos = construirPartidos(D, cargas);
  const prueba = partidos.filter(g => g.type === 2 && PRUEBAS.includes(g.season));
  const res = evaluar(M, prueba);

  console.log(`\nModelo evaluado: ${ruta}`);
  console.log(`Partidos terminados: ${partidos.length} (temporada regular y playoffs, 2022-23 a 2026-27)`);
  console.log("\nPérdida logarítmica por partido (menor es mejor). Suma = ganador + hándicap -1.5 + total 5.5 + 1X a 60 min.");
  console.log("Temporada de prueba     Partidos     Suma");
  for (const t of PRUEBAS)
    console.log(`${temporada(t).padEnd(23)} ${String(res.porTemporada[t].n).padStart(8)}   ${f4(suma(res.porTemporada[t]))}`);
  console.log(`${"Total".padEnd(23)} ${String(res.total.n).padStart(8)}   ${f4(suma(res.total))}`);

  console.log("\nPor mercado, en todas las pruebas:");
  for (const k of CLAVES) console.log(`  ${NOMBRES[k].padEnd(15)} ${f4(res.total.perdida[k] / res.total.n)}`);

  console.log("\nTotal 5.5 por quintiles (probabilidad predicha → frecuencia real, %):");
  console.log("  " + quintiles(res.t55));

  if (M.HOCKEY.TOTAL_BETA !== undefined) {
    const guardado = M.HOCKEY.TOTAL_BETA;
    M.HOCKEY.TOTAL_BETA = 1; // sin encoger los totales hacia la liga
    const sinEncoger = evaluar(M, prueba);
    M.HOCKEY.TOTAL_BETA = guardado;
    console.log(`\nCon los totales sin encoger (TOTAL_BETA = 1), la suma total sale ${f4(suma(sinEncoger.total))}.`);
  }
}

main().catch(e => {
  console.error("Error: " + e.message);
  process.exit(1);
});
