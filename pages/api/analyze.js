// pages/api/analyze.js
// ─────────────────────────────────────────────────────────────────────
// Backend seguro de TipsterBot Pro.
//   1. Busca los dos equipos y sus últimos 5 partidos en API-Sports
//      (API-Football, API-Basketball, API-Hockey o API-Baseball).
//   2. Si hay un partido próximo entre ambos, trae las cuotas
//      (y la predicción de la API, solo en fútbol).
//   3. Le pasa esos datos reales a Claude para que escriba el análisis.
// Las API keys viven solo aquí (variables de entorno de Vercel).
// ─────────────────────────────────────────────────────────────────────

export const config = { maxDuration: 60 };

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
// Se puede cambiar sin tocar código: variable ANTHROPIC_MODEL en Vercel.
const DEFAULT_MODEL = "claude-sonnet-5-5";
// Los modelos 5.5 "piensan" antes de responder (viene activado por defecto) y esos tokens
// cuentan dentro de max_tokens. Con 2000 la respuesta podía cortarse a medias.
// Es solo un tope: se paga únicamente lo que el modelo realmente genera.
const MAX_OUTPUT_TOKENS = 8000;
// Vercel corta la función a los 60 s: se deja margen para contestar con un error claro.
const TOTAL_BUDGET_MS = 56000;

/* ── Error con mensaje claro para mostrar en pantalla ──────────────── */
class AppError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.status = status;
  }
}

/* ── Utilidades ─────────────────────────────────────────────────────── */
const clean = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

const norm = s =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

async function fetchWithTimeout(url, options, ms) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    if (e && e.name === "AbortError")
      throw new AppError("Un servicio externo tardó demasiado en responder. Intenta de nuevo.", 504);
    throw new AppError("No se pudo conectar con un servicio externo: " + (e && e.message), 502);
  } finally {
    clearTimeout(timer);
  }
}

function localDateTime(iso) {
  if (!iso) return { fecha: null, hora: null };
  const tz = process.env.APP_TIMEZONE || "America/Tegucigalpa";
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23"
    }).formatToParts(new Date(iso));
    const p = Object.fromEntries(parts.map(x => [x.type, x.value]));
    return { fecha: p.year + "-" + p.month + "-" + p.day, hora: p.hour + ":" + p.minute };
  } catch {
    return { fecha: iso.slice(0, 10), hora: iso.slice(11, 16) };
  }
}

/* ══ DEPORTES SOPORTADOS ═══════════════════════════════════════════════
   Los cuatro usan la misma cuenta y la misma clave de API-Sports
   (cabecera x-apisports-key); solo cambia la dirección de cada API.      */

const SPORTS = {
  futbol: {
    key: "futbol", nombre: "fútbol", provider: "API-Football",
    base: "https://v3.football.api-sports.io",
    unidad: "Goles", unidadKey: "goles", sinEmpates: false,
    mercadoDefault: "1X2 (Resultado)",
    ejemplos: '"Manchester City", "Germany"'
  },
  baloncesto: {
    key: "baloncesto", nombre: "baloncesto", provider: "API-Basketball",
    base: "https://v1.basketball.api-sports.io", keyVar: "BASKETBALL_API_KEY",
    unidad: "Puntos", unidadKey: "puntos", sinEmpates: true,
    mercadoDefault: "Ganador del partido",
    ejemplos: '"Los Angeles Lakers", "Boston Celtics"',
    // NBA y Euroliga usan "2026-2027"; las ligas de año calendario (WNBA…) usan "2026".
    seasons: (y, m) => m >= 7
      ? [y + "-" + (y + 1), String(y), (y - 1) + "-" + y]
      : [(y - 1) + "-" + y, String(y), String(y - 1)],
    maxConf: 75,
    nota:
      "En baloncesto no hay empates (si hay empate se juega prórroga) y los marcadores son altos: " +
      "pesa más la diferencia de puntos que el simple ganado/perdido. La ventaja de local existe, pero es moderada.",
    altEjemplo: "Más de 220.5 puntos totales"
  },
  hockey: {
    key: "hockey", nombre: "hockey sobre hielo", provider: "API-Hockey",
    base: "https://v1.hockey.api-sports.io", keyVar: "HOCKEY_API_KEY",
    unidad: "Goles", unidadKey: "goles", sinEmpates: true,
    mercadoDefault: "Ganador del partido",
    ejemplos: '"Boston Bruins", "Toronto Maple Leafs"',
    // La temporada 2026-27 de la NHL se guarda como "2026".
    seasons: (y, m) => (m >= 7 ? [String(y), String(y - 1)] : [String(y - 1), String(y)]),
    maxConf: 65,
    nota:
      "En hockey sobre hielo los marcadores son bajos y hay mucha varianza (portero, suerte, prórroga y penales). " +
      "En este análisis un partido decidido en prórroga o penales cuenta como victoria o derrota. " +
      "Fíjate en 'mercado_de_las_cuotas': puede ser 'Ganador del partido' (dos opciones) o 1X2 de tiempo reglamentario (tres).",
    altEjemplo: "Menos de 5.5 goles totales"
  },
  beisbol: {
    key: "beisbol", nombre: "béisbol", provider: "API-Baseball",
    base: "https://v1.baseball.api-sports.io", keyVar: "BASEBALL_API_KEY",
    unidad: "Carreras", unidadKey: "carreras", sinEmpates: true,
    mercadoDefault: "Ganador del partido",
    ejemplos: '"New York Yankees", "Boston Red Sox"',
    seasons: y => [String(y), String(y - 1)],
    maxConf: 65,
    nota:
      "En béisbol no hay empates y el lanzador abridor es el factor más importante, pero NO viene en los datos: " +
      "menciónalo siempre en 'alertas' y no supongas quién lanza. Cinco partidos dicen poco de la calidad real de un equipo.",
    altEjemplo: "Más de 8.5 carreras totales"
  }
};

const SPORT_NAMES = {
  "futbol": "futbol", "soccer": "futbol",
  "baloncesto": "baloncesto", "basquetbol": "baloncesto", "basquet": "baloncesto",
  "basket": "baloncesto", "basketball": "baloncesto",
  "beisbol": "beisbol", "baseball": "beisbol",
  "hockey": "hockey", "hockey sobre hielo": "hockey", "ice hockey": "hockey"
};

// Sin deporte (llamadas antiguas) se asume fútbol. null = deporte todavía no disponible.
function resolveSport(raw) {
  const n = norm(raw);
  if (!n) return SPORTS.futbol;
  return SPORTS[SPORT_NAMES[n]] || null;
}

/* ══ CLIENTE API-SPORTS (mismo formato de respuesta en los 4 deportes) ═ */

// Clave de API-Sports: la misma FOOTBALL_API_KEY sirve para todos los deportes.
// Solo si una API pidiera su propia clave se usaría BASKETBALL_API_KEY, etc.
const apiKeyFor = cfg => (cfg.keyVar && process.env[cfg.keyVar]) || process.env.FOOTBALL_API_KEY || "";

// El orden importa: el aviso de cuota diaria también dice "upgrade your plan".
function apiErrorKind(msg) {
  const m = msg.toLowerCase();
  if (m.includes("limit") || m.includes("too many") || m.includes("requests")) return "limit";
  if (m.includes("application key") || m.includes("api key") || m.includes("token")) return "key";
  if (m.includes("plan") || m.includes("subscription")) return "plan";
  return "other";
}

function apiHint(cfg, kind, detail) {
  if (kind === "limit")
    return "Llegaste al límite de consultas de " + cfg.provider + " (por día o por minuto).";
  if (kind === "key")
    return cfg.key === "futbol"
      ? "La FOOTBALL_API_KEY configurada en Vercel no es válida."
      : "La clave configurada en Vercel (FOOTBALL_API_KEY) no es válida para " + cfg.provider + ".";
  if (kind === "plan")
    return /season/i.test(detail || "")
      ? "Tu plan de " + cfg.provider + " no incluye esa temporada (el plan gratis solo trae temporadas pasadas)."
      : "Tu plan de " + cfg.provider + " no incluye esta consulta.";
  return "";
}

async function sportApi(cfg, endpoint, params = {}) {
  const key = apiKeyFor(cfg);
  if (!key) throw new AppError("Falta la variable FOOTBALL_API_KEY en Vercel.", 500);

  const url = new URL(cfg.base + endpoint);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));

  const res = await fetchWithTimeout(url.toString(), { headers: { "x-apisports-key": key } }, 12000);
  if (!res.ok) throw new AppError(cfg.provider + " respondió HTTP " + res.status + ".", 502);

  const json = await res.json().catch(() => null);
  if (!json) throw new AppError(cfg.provider + " devolvió una respuesta ilegible.", 502);

  // API-Sports responde 200 aunque haya error: el detalle viene en "errors".
  const e = json.errors;
  const detail = Array.isArray(e)
    ? e.join("; ")
    : typeof e === "string" ? e
    : e ? Object.values(e).join("; ") : "";
  if (detail) {
    const kind = apiErrorKind(detail);
    const hint = apiHint(cfg, kind, detail);
    const err = new AppError(cfg.provider + ": " + detail + (hint ? " → " + hint : ""), 502);
    err.kind = kind; // limit | key | plan | other
    err.detail = detail; // texto original de la API (de ahí se lee qué temporadas incluye el plan)
    throw err;
  }
  return Array.isArray(json.response) ? json.response : [];
}

const footApi = (endpoint, params) => sportApi(SPORTS.futbol, endpoint, params);

/* ══ EQUIPOS (los 4 deportes) ══════════════════════════════════════════ */

// Nombres en español → nombre que usa la API (solo los que difieren).
const ALIAS = {
  "alemania": "Germany", "espana": "Spain", "inglaterra": "England", "francia": "France",
  "italia": "Italy", "brasil": "Brazil", "estados unidos": "USA", "eeuu": "USA", "ee uu": "USA",
  "paises bajos": "Netherlands", "holanda": "Netherlands", "belgica": "Belgium", "croacia": "Croatia",
  "suiza": "Switzerland", "suecia": "Sweden", "dinamarca": "Denmark", "polonia": "Poland",
  "japon": "Japan", "corea del sur": "South Korea", "marruecos": "Morocco", "egipto": "Egypt",
  "tunez": "Tunisia", "argelia": "Algeria", "sudafrica": "South Africa", "arabia saudita": "Saudi Arabia",
  "catar": "Qatar", "nueva zelanda": "New Zealand", "noruega": "Norway", "escocia": "Scotland",
  "gales": "Wales", "turquia": "Turkey", "costa de marfil": "Ivory Coast", "camerun": "Cameroon",
  "cabo verde": "Cape Verde", "jordania": "Jordan", "republica checa": "Czech Republic",
  "grecia": "Greece", "rusia": "Russia", "ucrania": "Ukraine", "irlanda": "Ireland",
  "hungria": "Hungary", "rumania": "Romania", "eslovaquia": "Slovakia", "eslovenia": "Slovenia",
  "finlandia": "Finland", "islandia": "Iceland", "curazao": "Curacao"
};

// true = competición de selecciones, false = de clubes, null = sin pista.
function wantsNational(leagueText) {
  const t = norm(leagueText);
  if (!t) return null;
  if (/club/.test(t)) return false;
  if (/mundial|world cup|copa america|eurocopa|euro 20|nations|eliminatori|qualif|amistos|friendl|seleccion|gold cup|asian cup|afcon|eurobasket|olimp|olymp|fiba|iihf|world baseball|premier 12/.test(t))
    return true;
  return false;
}

// Equipos menores o paralelos que no se quieren por defecto en baloncesto/hockey/béisbol.
const LESSER = /\b(u ?\d{2}|women|womens|femenino|reserves?|youth|juniors?|academy|g league|summer league|ii|iii)\b/;

// Fútbol devuelve { team: {...} }; los otros deportes devuelven el equipo directamente.
function pickTeam(results, name, nationalPref, strict) {
  const target = norm(ALIAS[norm(name)] || name);
  const wantsLesser = LESSER.test(target);
  const scored = results.map(r => {
    const t = r.team || r;
    const n = norm(t.name);
    const match = n === target || n.includes(target) || target.includes(n);
    let s = 0;
    if (n === target) s += 100;
    else if (match) s += 30;
    if (nationalPref === true && t.national) s += 50;
    if (nationalPref === false && !t.national) s += 20;
    if (strict && !wantsLesser && LESSER.test(n)) s -= 40;
    return { t, s, match };
  });
  scored.sort((a, b) => b.s - a.s);
  const best = scored[0];
  if (!best) return null;
  if (strict && best.s < 100 && scored.some(x => x !== best && x.match))
    best.t._note =
      'Había varios equipos parecidos a "' + name + '" y usé "' + best.t.name +
      '". Si buscabas otro, escribe el nombre completo.';
  return best.t;
}

async function findTeam(cfg, name, nationalPref) {
  const n = norm(name);
  const variants = [n];
  if (ALIAS[n] && norm(ALIAS[n]) !== n) variants.push(norm(ALIAS[n]));

  for (const q of variants) {
    if (q.length < 3) continue;
    const results = await sportApi(cfg, "/teams", { search: q });
    if (results.length) return pickTeam(results, name, nationalPref, cfg.key !== "futbol");
  }
  throw new AppError(
    'No encontré el equipo "' + name + '" en ' + cfg.provider +
    '. Prueba con el nombre completo, en inglés si es una selección (ej: ' + cfg.ejemplos + ").",
    404
  );
}

const countryName = c => (typeof c === "string" ? c : (c && c.name) || null);

/* ══ ESTADÍSTICAS DE LOS ÚLTIMOS 5 (iguales para los 4 deportes) ═══════ */

function aggregate(ultimos5) {
  const n = ultimos5.length;
  const count = r => ultimos5.filter(m => m.res === r).length;
  const sum = k => ultimos5.reduce((a, m) => a + m[k], 0);
  return {
    partidos: n,
    ganados: count("W"),
    empatados: count("D"),
    perdidos: count("L"),
    goles_a: sum("gf"),
    goles_c: sum("gc"),
    prom_a: n ? (sum("gf") / n).toFixed(1) : "0.0",
    prom_c: n ? (sum("gc") / n).toFixed(1) : "0.0",
    forma: ultimos5.map(m => m.res),
    ultimos5
  };
}

/* ══ FÚTBOL (API-Football) ═════════════════════════════════════════════
   El plan gratis de API-Football BLOQUEA los parámetros last= y next= ("Free plans do
   not have access to the Last parameter"). Por eso se pide la temporada de cada equipo
   (fixtures?team=ID&season=AAAA) y los últimos 5 terminados y el próximo partido se
   calculan aquí, igual que en los otros deportes.                                    */

const FINISHED = new Set(["FT", "AET", "PEN"]);
const NOT_STARTED = new Set(["NS", "TBD"]);

// La temporada se nombra por el año en que EMPIEZA (la 2026-27 es "2026"); las ligas de
// año calendario usan el año. Se prueban de la más nueva a la más vieja.
function footballSeasons(now) {
  const y = now.getUTCFullYear();
  return [y, y - 1, y - 2];
}

// "Free plans do not have access to this season, try from 2022 to 2024." → { lo: 2022, hi: 2024 }
function planSeasonRange(detail) {
  const m = /from\s+(\d{4})\s+to\s+(\d{4})/i.exec(String(detail || ""));
  if (!m) return null;
  const lo = parseInt(m[1], 10);
  const hi = parseInt(m[2], 10);
  return lo <= hi ? { lo, hi } : null;
}

const isFinishedFixture = f =>
  !!(f && f.fixture && f.fixture.status && FINISHED.has(f.fixture.status.short));

// Hora del partido en milisegundos (timestamp en segundos; si falta, la fecha ISO).
function fixtureMs(f) {
  const fx = f && f.fixture;
  if (!fx) return NaN;
  return typeof fx.timestamp === "number" ? fx.timestamp * 1000 : Date.parse(fx.date);
}

const MAX_SEASON_CALLS = 4; // por equipo: cuida las 100 consultas diarias del plan gratis
const PLAN_LIMITED_MAX_CONF = 25; // tope de confianza si el plan solo trae temporadas pasadas

// Todos los partidos del equipo (terminados y por jugar) en las temporadas candidatas.
// Se detiene en cuanto hay 5 terminados. Si el plan no incluye una temporada, la API dice
// cuáles sí ("try from 2022 to 2024") y se sigue con esas.
async function teamFixtures(teamId, seasons) {
  const byId = new Map();
  const tried = new Set();
  let queue = [...seasons];
  let range = null;
  let lastErr = null;
  let ok = 0;

  while (queue.length && tried.size < MAX_SEASON_CALLS) {
    const season = queue.shift();
    if (tried.has(season)) continue;
    tried.add(season);
    let rows;
    try {
      rows = await footApi("/fixtures", { team: teamId, season });
    } catch (e) {
      // Cuota, clave o red caída: seguir con otras temporadas solo gastaría consultas.
      if (!(e instanceof AppError) || !e.kind || e.kind === "limit" || e.kind === "key") throw e;
      lastErr = e; // la API rechazó ESA temporada (formato o plan): se prueba otra
      const r = e.kind === "plan" ? planSeasonRange(e.detail) : null;
      if (r) {
        range = r;
        queue = [];
        for (let s = r.hi; s >= r.lo; s--) queue.push(s);
      }
      continue;
    }
    ok++;
    for (const f of rows) {
      const id = f && f.fixture && f.fixture.id;
      if (id != null && !byId.has(id)) byId.set(id, f);
    }
    if ([...byId.values()].filter(isFinishedFixture).length >= 5) break;
  }
  if (!ok && lastErr) throw lastErr;
  return { fixtures: [...byId.values()], range };
}

const footLastFive = fixtures =>
  fixtures.filter(isFinishedFixture).sort((a, b) => fixtureMs(b) - fixtureMs(a)).slice(0, 5);

// Próximo partido programado entre los dos equipos (el más cercano), sin usar next=.
function footUpcoming(fixtures, idA, idB, nowMs) {
  const list = fixtures.filter(f => {
    const fx = f && f.fixture;
    const t = f && f.teams;
    if (!fx || !t || !t.home || !t.away || !fx.status || !NOT_STARTED.has(fx.status.short)) return false;
    const ms = fixtureMs(f);
    if (!Number.isFinite(ms) || ms < nowMs - 6 * 3600 * 1000) return false;
    return (t.home.id === idA && t.away.id === idB) || (t.home.id === idB && t.away.id === idA);
  });
  list.sort((a, b) => fixtureMs(a) - fixtureMs(b));
  return list[0] || null;
}

// Estadísticas calculadas SOLO con esos últimos 5 partidos (más reciente primero).
function summarize(rows, teamId) {
  return aggregate(rows.map(f => {
    const home = f.teams.home.id === teamId;
    const me = home ? f.teams.home : f.teams.away;
    const other = home ? f.teams.away : f.teams.home;
    const gf = (home ? f.goals.home : f.goals.away) || 0;
    const gc = (home ? f.goals.away : f.goals.home) || 0;
    let res = "D";
    if (me.winner === true) res = "W";
    else if (other.winner === true) res = "L";
    else if (gf > gc) res = "W";
    else if (gf < gc) res = "L";
    return {
      rival: other.name,
      score: f.goals.home + "-" + f.goals.away + (f.fixture.status.short === "PEN" ? " (pen)" : ""),
      loc: home ? "L" : "V",
      res,
      fecha: (f.fixture.date || "").slice(0, 10),
      competicion: (f.league && f.league.name) || "",
      gf, gc
    };
  }));
}

async function getPrediction(fixtureId) {
  const rows = await footApi("/predictions", { fixture: fixtureId });
  const p = rows[0] && rows[0].predictions;
  if (!p) return null;
  return {
    ganador: p.winner && p.winner.name,
    consejo: p.advice,
    porc_local: p.percent && p.percent.home,
    porc_empate: p.percent && p.percent.draw,
    porc_vis: p.percent && p.percent.away
  };
}

const PREFERRED_BOOKS = ["bet365", "betway", "bwin", "1xbet", "betfair", "william hill", "pinnacle", "unibet", "marathonbet", "10bet"];
const bookRank = name => {
  const i = PREFERRED_BOOKS.indexOf(name.toLowerCase());
  return i === -1 ? 99 : i;
};

// Deja las 8 casas más conocidas primero (los nombres vienen de la propia API).
function topBooks(found) {
  const out = {};
  Object.keys(found)
    .sort((a, b) => bookRank(a) - bookRank(b))
    .slice(0, 8)
    .forEach(n => { out[n] = found[n]; });
  return out;
}

async function getOdds(fixtureId) {
  const rows = await footApi("/odds", { fixture: fixtureId });
  const found = {};
  for (const item of rows) {
    for (const bm of item.bookmakers || []) {
      const bet = (bm.bets || []).find(b => b.id === 1 || b.name === "Match Winner");
      if (!bet) continue;
      const o = {};
      for (const v of bet.values || []) {
        const odd = parseFloat(v.odd);
        if (!Number.isFinite(odd)) continue;
        if (v.value === "Home") o["1"] = odd;
        else if (v.value === "Draw") o["X"] = odd;
        else if (v.value === "Away") o["2"] = odd;
      }
      if (o["1"] && o["X"] && o["2"]) found[bm.name] = o;
    }
  }
  return topBooks(found);
}

function bestFor(cuotas, col) {
  let best = null;
  for (const [casa, o] of Object.entries(cuotas)) {
    if (o[col] && (!best || o[col] > best.valor)) best = { casa, col, valor: o[col] };
  }
  return best;
}

/* ══ BALONCESTO, HOCKEY Y BÉISBOL (API-Basketball / Hockey / Baseball) ══
   Estas APIs no tienen "last=5": se pide la temporada de cada equipo y los
   últimos 5 partidos terminados se calculan aquí. Como el formato de la
   temporada cambia según la liga ("2026-2027" o "2026"), se prueban varios
   en orden. Los marcadores se leen con tolerancia (número u objeto).      */

// Marcador: número (hockey) u objeto con "total" (baloncesto, béisbol).
function scoreOf(v) {
  if (v == null) return null;
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return /^\s*\d+\s*$/.test(v) ? parseInt(v, 10) : null;
  if (typeof v === "object") {
    for (const k of ["total", "score", "runs", "final"]) {
      const n = scoreOf(v[k]);
      if (n !== null) return n;
    }
  }
  return null;
}

// Desempate "2-1" (penales o prórroga), por si el marcador final llegara empatado.
function tiebreakOf(periods) {
  if (!periods || typeof periods !== "object") return null;
  for (const k of ["penalties", "overtime"]) {
    const m = typeof periods[k] === "string" && periods[k].match(/(\d+)\s*-\s*(\d+)/);
    if (m) return [parseInt(m[1], 10), parseInt(m[2], 10)];
  }
  return null;
}

const FINISHED_OTHER = new Set(["FT", "AOT", "AP"]); // terminado / tras prórroga / tras penales

function normGame(r) {
  if (!r || !r.teams || !r.teams.home || !r.teams.away) return null;
  const st = r.status || {};
  const short = String(st.short || "").toUpperCase();
  const long = String(st.long || "");
  const sh = scoreOf(r.scores && r.scores.home);
  const sa = scoreOf(r.scores && r.scores.away);
  const done = FINISHED_OTHER.has(short) || (/finish|after (over)?time|after penalt/i.test(long) && !/not /i.test(long));
  const ts = typeof r.timestamp === "number" ? r.timestamp * 1000 : Date.parse(r.date);
  return {
    id: r.id,
    ts: Number.isFinite(ts) ? ts : null,
    finished: done && sh !== null && sa !== null,
    upcoming: short === "NS",
    ot: short === "AOT" || /after (over)?time/i.test(long),
    so: short === "AP" || /after penalt/i.test(long),
    home: r.teams.home,
    away: r.teams.away,
    sh, sa,
    tb: tiebreakOf(r.periods),
    liga: (r.league && r.league.name) || "",
    ligaLogo: (r.league && r.league.logo) || null,
    estadio: typeof r.venue === "string" ? r.venue : (r.venue && r.venue.name) || null
  };
}

// Todos los partidos del equipo en la temporada (terminados y por jugar).
async function teamGames(cfg, team, seasons) {
  const byId = new Map();
  let ok = 0;
  let lastErr = null;
  for (const season of seasons) {
    let rows;
    try {
      rows = await sportApi(cfg, "/games", { team: team.id, season });
    } catch (e) {
      // Cuota, clave o red caída: seguir con otras temporadas solo gastaría consultas.
      if (!(e instanceof AppError) || !e.kind || e.kind === "limit" || e.kind === "key") throw e;
      lastErr = e; // la API rechazó ESA temporada (formato o plan): se prueba la siguiente
      continue;
    }
    ok++;
    for (const r of rows) {
      const g = normGame(r);
      if (g && g.id != null && !byId.has(g.id)) byId.set(g.id, g);
    }
    if ([...byId.values()].filter(g => g.finished).length >= 5) break;
  }
  if (!ok && lastErr) throw lastErr;
  return [...byId.values()];
}

const lastFiveOf = games =>
  games.filter(g => g.finished).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 5);

function summarizeGames(cfg, games, teamId) {
  return aggregate(games.map(g => {
    const home = g.home.id === teamId;
    const other = home ? g.away : g.home;
    const gf = home ? g.sh : g.sa;
    const gc = home ? g.sa : g.sh;
    let res = gf > gc ? "W" : gf < gc ? "L" : "D";
    if (res === "D" && cfg.sinEmpates && g.tb && g.tb[0] !== g.tb[1]) {
      const tbMe = home ? g.tb[0] : g.tb[1];
      const tbOther = home ? g.tb[1] : g.tb[0];
      res = tbMe > tbOther ? "W" : "L";
    }
    return {
      rival: other.name,
      score: g.sh + "-" + g.sa + (g.so ? " (SO)" : g.ot ? " (OT)" : ""),
      loc: home ? "L" : "V",
      res,
      fecha: g.ts ? new Date(g.ts).toISOString().slice(0, 10) : "",
      competicion: g.liga,
      gf, gc
    };
  }));
}

// Próximo partido programado entre los dos equipos (el más cercano).
function findUpcoming(games, idA, idB, nowMs) {
  const list = games.filter(g =>
    g.upcoming && g.ts !== null && g.ts >= nowMs - 6 * 3600 * 1000 &&
    ((g.home.id === idA && g.away.id === idB) || (g.home.id === idB && g.away.id === idA))
  );
  list.sort((a, b) => a.ts - b.ts);
  return list[0] || null;
}

// Mercados del partido completo. Se descartan mitades, cuartos, entradas, hándicaps y totales.
const BET_BAD = /half|quarter|period|inning|1st|2nd|3rd|4th|first|second|third|fourth|handicap|over|under|total|odd|even|team|both|double|exact|race|margin|spread|draw no|without|asian/;
const BET_OK = /^(3 ?way|1x2|match result|full time result|home away|money ?line|match winner|winner)\b/;

function outcomeCol(value) {
  const v = norm(value);
  if (v === "home" || v === "1") return "1";
  if (v === "away" || v === "2") return "2";
  if (v === "draw" || v === "x" || v === "tie") return "X";
  return null;
}

// Prefiere "Ganador del partido" (2 opciones); si no existe, 1X2 de tiempo reglamentario.
// Los mercados se reconocen por nombre porque sus números de ID cambian según el deporte.
async function getOddsOther(cfg, gameId) {
  const rows = await sportApi(cfg, "/odds", { game: gameId });
  const two = {};
  const three = {};
  for (const item of rows) {
    for (const bm of item.bookmakers || []) {
      for (const bet of bm.bets || []) {
        const n = norm(bet.name);
        if (!n || BET_BAD.test(n) || !BET_OK.test(n)) continue;
        const o = {};
        for (const v of bet.values || []) {
          const col = outcomeCol(v.value);
          const odd = parseFloat(v.odd);
          if (col && Number.isFinite(odd)) o[col] = odd;
        }
        if (!o["1"] || !o["2"]) continue;
        const bucket = o["X"] ? three : two;
        if (!bucket[bm.name]) bucket[bm.name] = o;
      }
    }
  }
  if (Object.keys(two).length)
    return { cuotas: topBooks(two), cols: ["1", "2"], mercado: "Ganador del partido (local / visitante)" };
  if (Object.keys(three).length)
    return { cuotas: topBooks(three), cols: ["1", "X", "2"], mercado: "Resultado 1X2 (tiempo reglamentario)" };
  return { cuotas: {}, cols: null, mercado: null };
}

/* ══ CARGA DE DATOS POR DEPORTE ════════════════════════════════════════
   Los dos devuelven lo mismo: equipos, estadísticas, avisos, cuotas y los
   datos del partido, para que el resto del flujo sea igual en todos.     */

async function loadFootball(cfg, { team1, team2, league }) {
  /* 1. Equipos */
  const natPref = wantsNational(league);
  let [t1, t2] = await Promise.all([findTeam(cfg, team1, natPref), findTeam(cfg, team2, natPref)]);
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);

  /* 2. Temporada de cada equipo → últimos 5 terminados (dato imprescindible: si falla,
        se avisa y se corta). El próximo partido sale de esas mismas listas. */
  const now = new Date();
  const nowMs = now.getTime();
  const seasons = footballSeasons(now);
  const [h1, h2] = await Promise.all([teamFixtures(t1.id, seasons), teamFixtures(t2.id, seasons)]);
  const rows1 = footLastFive(h1.fixtures);
  const rows2 = footLastFive(h2.fixtures);
  if (!rows1.length) throw new AppError("API-Football no tiene partidos recientes de " + t1.name + ".", 422);
  if (!rows2.length) throw new AppError("API-Football no tiene partidos recientes de " + t2.name + ".", 422);
  let s1 = summarize(rows1, t1.id);
  let s2 = summarize(rows2, t2.id);

  const avisos = [];

  // Partidos viejos = fuera de temporada, o un plan de la API sin la temporada actual.
  const range = h1.range || h2.range; // temporadas que incluye el plan, si la API las informó
  const viejos = [[t1, rows1], [t2, rows2]]
    .map(([t, r]) => ({ name: t.name, days: (nowMs - fixtureMs(r[0])) / 86400000 }))
    .filter(x => Number.isFinite(x.days) && x.days > 45)
    .map(x => x.name + " (hace " + Math.round(x.days) + " días)");
  const planLimited = !!range && viejos.length > 0;
  if (planLimited)
    avisos.push(
      "Tu plan gratuito de API-Football solo incluye las temporadas " + range.lo + " a " + range.hi +
      ", así que no puede traer los partidos de ahora: lo más reciente que hay de " + viejos.join(" y ") +
      " es antiguo, y tampoco hay próximo partido ni cuotas. Para analizar partidos actuales hace falta un " +
      "plan de pago de API-Football. Este resultado NO sirve para apostar."
    );
  else if (viejos.length)
    avisos.push(
      "Los partidos más recientes de " + viejos.join(" y ") + " son antiguos: puede ser fuera de temporada, " +
      "o tu plan de API-Football no incluye la temporada actual. Toma el análisis con mucha cautela."
    );

  /* 3. Partido próximo, predicción y cuotas (opcionales: si fallan, se avisa) */
  let prediccion = null;
  let cuotas = {};

  const fixture = footUpcoming([...h1.fixtures, ...h2.fixtures], t1.id, t2.id, nowMs);
  if (!fixture && !planLimited)
    avisos.push("No hay un partido próximo programado entre ambos en API-Football: el análisis usa solo la forma reciente y no incluye cuotas.");

  // Las cuotas 1 / X / 2 pertenecen al local y visitante OFICIALES del partido:
  // si el usuario los escribió al revés, se ordenan como en API-Football.
  const officialHome = fixture && fixture.teams && fixture.teams.home;
  if (officialHome && officialHome.id === t2.id) {
    [t1, t2] = [t2, t1];
    [s1, s2] = [s2, s1];
    avisos.push(
      "API-Football lista a " + t1.name + " como local y a " + t2.name +
      " como visitante en este partido; se ordenaron así para que las cuotas 1 / X / 2 coincidan."
    );
  }

  if (fixture) {
    const [pr, od] = await Promise.allSettled([
      getPrediction(fixture.fixture.id),
      getOdds(fixture.fixture.id)
    ]);
    if (pr.status === "fulfilled") prediccion = pr.value;
    else avisos.push("Sin predicción de API-Football. " + pr.reason.message);
    if (od.status === "fulfilled") cuotas = od.value;
    else avisos.push("Sin cuotas. " + od.reason.message);
    if (od.status === "fulfilled" && !Object.keys(cuotas).length)
      avisos.push("API-Football aún no publica cuotas 1X2 para este partido.");
  }

  return {
    t1, t2, s1, s2, avisos, prediccion, cuotas, planLimited,
    cols: ["1", "X", "2"],
    mercadoCuotas: "Resultado 1X2",
    when: fixture ? localDateTime(fixture.fixture.date) : { fecha: null, hora: null },
    estadio: (fixture && fixture.fixture.venue && fixture.fixture.venue.name) || null,
    competicion: (fixture && fixture.league && fixture.league.name) || null,
    liga: fixture && fixture.league ? { nombre: fixture.league.name, logo: fixture.league.logo } : null
  };
}

async function loadOther(cfg, { team1, team2, league }) {
  /* 1. Equipos */
  const natPref = wantsNational(league);
  let [t1, t2] = await Promise.all([findTeam(cfg, team1, natPref), findTeam(cfg, team2, natPref)]);
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);

  /* 2. Temporada de cada equipo → últimos 5 terminados (imprescindible) */
  const now = new Date();
  const nowMs = now.getTime();
  const seasons = cfg.seasons(now.getUTCFullYear(), now.getUTCMonth() + 1);
  const [all1, all2] = await Promise.all([teamGames(cfg, t1, seasons), teamGames(cfg, t2, seasons)]);
  const rows1 = lastFiveOf(all1);
  const rows2 = lastFiveOf(all2);
  const busque = " (busqué en las temporadas " + seasons.join(", ") + ")";
  if (!rows1.length) throw new AppError(cfg.provider + " no tiene partidos recientes de " + t1.name + "." + busque, 422);
  if (!rows2.length) throw new AppError(cfg.provider + " no tiene partidos recientes de " + t2.name + "." + busque, 422);
  let s1 = summarizeGames(cfg, rows1, t1.id);
  let s2 = summarizeGames(cfg, rows2, t2.id);

  const avisos = [];
  [t1, t2].forEach(t => { if (t._note) avisos.push(t._note); });

  // Partidos viejos = fuera de temporada, o un plan de la API sin la temporada actual.
  const viejos = [[t1, rows1], [t2, rows2]]
    .filter(([, r]) => r[0].ts !== null && (nowMs - r[0].ts) / 86400000 > 45)
    .map(([t, r]) => t.name + " (hace " + Math.round((nowMs - r[0].ts) / 86400000) + " días)");
  if (viejos.length)
    avisos.push(
      "Los partidos más recientes de " + viejos.join(" y ") + " son antiguos: puede ser fuera de temporada, " +
      "o tu plan de " + cfg.provider + " no incluye la temporada actual. Toma el análisis con mucha cautela."
    );

  /* 3. Partido próximo entre ambos y cuotas (opcionales: si fallan, se avisa) */
  const next = findUpcoming([...all1, ...all2], t1.id, t2.id, nowMs);
  if (!next)
    avisos.push("No hay un partido próximo programado entre ambos en " + cfg.provider + ": el análisis usa solo la forma reciente y no incluye cuotas.");

  if (next && next.home.id === t2.id) {
    [t1, t2] = [t2, t1];
    [s1, s2] = [s2, s1];
    avisos.push(
      cfg.provider + " lista a " + t1.name + " como local y a " + t2.name +
      " como visitante en este partido; se ordenaron así para que las cuotas coincidan."
    );
  }

  let cuotas = {};
  let cols = null;
  let mercadoCuotas = null;
  if (next) {
    const dias = (next.ts - nowMs) / 86400000;
    if (dias > 10) {
      avisos.push(
        "El partido es dentro de " + Math.ceil(dias) + " días y " + cfg.provider +
        " publica las cuotas solo entre 1 y 7 días antes."
      );
    } else {
      try {
        const od = await getOddsOther(cfg, next.id);
        cuotas = od.cuotas;
        cols = od.cols;
        mercadoCuotas = od.mercado;
        if (!Object.keys(cuotas).length)
          avisos.push(cfg.provider + " aún no publica cuotas de ganador del partido (las publica entre 1 y 7 días antes).");
      } catch (e) {
        avisos.push("Sin cuotas. " + e.message);
      }
    }
  }

  return {
    t1, t2, s1, s2, avisos, prediccion: null, cuotas,
    cols: cols || (cfg.sinEmpates ? ["1", "2"] : ["1", "X", "2"]),
    mercadoCuotas,
    when: next ? localDateTime(new Date(next.ts).toISOString()) : { fecha: null, hora: null },
    estadio: (next && next.estadio) || null,
    competicion: (next && next.liga) || null,
    liga: next && next.liga ? { nombre: next.liga, logo: next.ligaLogo } : null
  };
}

/* ══ CLAUDE ════════════════════════════════════════════════════════════ */

function anthropicError(status, detail, model) {
  const low = (detail || "").toLowerCase();
  let hint = "";
  if (low.includes("credit balance"))
    hint = "Tu cuenta de Anthropic no tiene saldo. Agrega crédito en console.anthropic.com → Plans & Billing.";
  else if (status === 401 || status === 403)
    hint = "La ANTHROPIC_API_KEY de Vercel no es válida o fue eliminada.";
  else if (status === 404 || low.includes("model"))
    hint = 'El modelo "' + model + '" no está disponible. Cambia la variable ANTHROPIC_MODEL en Vercel.';
  else if (status === 429)
    hint = "Alcanzaste el límite de uso de Anthropic. Espera un minuto y reintenta.";
  else if (status >= 500)
    hint = "Anthropic está saturado o con fallas. Reintenta en unos minutos.";
  return new AppError(
    "Anthropic " + status + (detail ? ": " + detail : "") + (hint ? " → " + hint : ""),
    502
  );
}

function compactTeam(cfg, name, s) {
  const o = {
    equipo: name,
    forma_mas_reciente_primero: s.forma.join(""),
    ganados: s.ganados
  };
  if (!cfg.sinEmpates || s.empatados) o.empatados = s.empatados;
  o.perdidos = s.perdidos;
  o[cfg.unidadKey + "_a_favor"] = s.goles_a;
  o[cfg.unidadKey + "_en_contra"] = s.goles_c;
  o.promedio_a_favor = s.prom_a;
  o.promedio_en_contra = s.prom_c;
  o.partidos = s.ultimos5.map(m => ({
    fecha: m.fecha, rival: m.rival, marcador: m.score,
    condicion: m.loc === "L" ? "local" : "visitante",
    resultado: m.res, competicion: m.competicion
  }));
  return o;
}

function systemPrompt(cfg) {
  if (cfg.key === "futbol")
    return (
      "Eres un tipster profesional de fútbol con 15 años de experiencia. " +
      "Analizas SOLO con los datos que recibes: forma de los últimos 5 partidos de cada equipo, goles, " +
      "la predicción de API-Football y las cuotas reales. No inventes lesiones, noticias, estadísticas ni cuotas " +
      "que no estén en los datos; si falta algo, dilo en 'alertas' y baja la confianza. " +
      "El fútbol tiene mucha varianza: la confianza rara vez supera 75. " +
      "Si 'avisos_de_datos' advierte que los partidos son antiguos o que el plan de la API no incluye la temporada actual, repítelo en 'alertas' y baja mucho la confianza. " +
      "Calcula la probabilidad implícita de las cuotas (1/cuota) y solo habla de valor positivo (+EV) si tu estimación " +
      "es claramente mayor que la implícita; si no hay cuotas, no hables de +EV. " +
      "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
    );
  return (
    "Eres un tipster profesional de " + cfg.nombre + " con 15 años de experiencia. " +
    "Analizas SOLO con los datos que recibes: forma de los últimos 5 partidos de cada equipo, " +
    cfg.unidadKey + " a favor y en contra y las cuotas reales. " +
    "No inventes lesiones, noticias, descansos, alineaciones, estadísticas ni cuotas que no estén en los datos; " +
    "si falta algo, dilo en 'alertas' y baja la confianza. " +
    cfg.nota + " " +
    "Cinco partidos son una muestra pequeña: la confianza rara vez supera " + cfg.maxConf + ". " +
    "Si 'avisos_de_datos' advierte que los partidos son antiguos, repítelo en 'alertas' y baja mucho la confianza. " +
    "Calcula la probabilidad implícita de las cuotas (1/cuota) y solo habla de valor positivo (+EV) si tu estimación " +
    "es claramente mayor que la implícita; si no hay cuotas, no hables de +EV. " +
    "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
  );
}

function schemaFor(cfg, cols) {
  if (cfg.key === "futbol")
    return {
      resumen: "2-3 frases sobre el partido y el momento de cada equipo",
      pick: "Selección recomendada, ej: 'Victoria Colombia (2)' o 'Doble oportunidad X2'",
      pick_col: "'1', 'X' o '2' si el pick equivale exactamente a ese resultado 1X2; si no, null",
      confianza: 60,
      stake: "unidades sugeridas de 1 a 5 (1 = mínimo), ej: '2/5 unidades'",
      razon: "Razonamiento basado únicamente en los datos recibidos",
      ev: "texto corto sobre el valor frente a las cuotas, o null si no hay cuotas",
      alertas: ["limitaciones de los datos o riesgos a vigilar"],
      picks_alt: [{ mercado: "ej: Menos de 2.5 goles", cuota: null, conf: 55 }],
      analisis_mercado: "Lectura de las cuotas; si no hay cuotas, indícalo"
    };
  return {
    resumen: "2-3 frases sobre el partido y el momento de cada equipo",
    pick: "Selección recomendada, ej: 'Gana el local (1)' o '" + cfg.altEjemplo + "'",
    pick_col: cols.includes("X")
      ? "'1', 'X' o '2' si el pick equivale exactamente a ese resultado 1X2; si no, null"
      : "'1' (gana el local) o '2' (gana el visitante) si el pick equivale exactamente a ese ganador; si no, null",
    confianza: 60,
    stake: "unidades sugeridas de 1 a 5 (1 = mínimo), ej: '2/5 unidades'",
    razon: "Razonamiento basado únicamente en los datos recibidos",
    ev: "texto corto sobre el valor frente a las cuotas, o null si no hay cuotas",
    alertas: ["limitaciones de los datos o riesgos a vigilar"],
    picks_alt: [{ mercado: "ej: " + cfg.altEjemplo, cuota: null, conf: 55 }],
    analisis_mercado: "Lectura de las cuotas; si no hay cuotas, indícalo"
  };
}

async function claudeAnalysis(cfg, payload, { cols, mercadoCuotas, hasOdds }, t0) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AppError("Falta la variable ANTHROPIC_API_KEY en Vercel.", 500);
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

  // Si la búsqueda de datos consumió casi todo el tiempo, se avisa en vez de dejar que Vercel corte.
  const left = () => TOTAL_BUDGET_MS - (Date.now() - t0);
  if (left() < 8000)
    throw new AppError("Las consultas de datos tardaron demasiado y no quedó tiempo para el análisis. Intenta de nuevo.", 504);

  const oddsLine = cfg.key === "futbol"
    ? "solo tenemos cuotas 1X2"
    : hasOdds ? "solo tenemos cuotas del mercado '" + mercadoCuotas + "'" : "no hay cuotas para este partido";

  const userMsg =
    "Analiza este partido con los datos reales y devuelve el JSON.\n\n" +
    "DATOS REALES:\n" + JSON.stringify(payload, null, 2) + "\n\n" +
    "Esquema a completar (" + oddsLine + "; en picks_alt pon 'cuota' solo si viene en los datos, si no null):\n" +
    JSON.stringify(schemaFor(cfg, cols), null, 2);

  const request = {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "x-api-key": key,
      "anthropic-version": "2023-06-01"
    },
    body: JSON.stringify({
      model,
      max_tokens: MAX_OUTPUT_TOKENS,
      system: systemPrompt(cfg),
      messages: [{ role: "user", content: userMsg }]
    })
  };

  let res;
  for (let attempt = 0; attempt < 2; attempt++) {
    res = await fetchWithTimeout(ANTHROPIC_URL, request, Math.max(8000, Math.min(40000, left())));
    if (res.ok || ![429, 500, 502, 503, 529].includes(res.status)) break;
    if (left() < 20000) break; // no queda tiempo para reintentar
    await new Promise(r => setTimeout(r, 1500));
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw anthropicError(res.status, body && body.error && body.error.message, model);
  }

  const data = await res.json();
  // Si el modelo se quedó sin espacio (pensando + escribiendo), el JSON llega cortado o ni llega.
  const cut = data.stop_reason === "max_tokens";
  const cutMsg =
    "La respuesta de Claude se cortó por longitud antes de terminar el análisis. " +
    "Intenta de nuevo; si se repite, avisa para ampliar el límite de longitud.";
  // La respuesta puede empezar con bloques de pensamiento: solo se lee el texto.
  const raw = (data.content || [])
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("")
    .trim();
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s === -1 || e <= s)
    throw new AppError(cut ? cutMsg : "Claude no devolvió el análisis en el formato esperado. Intenta de nuevo.", 502);
  try {
    return JSON.parse(raw.slice(s, e + 1));
  } catch {
    throw new AppError(cut ? cutMsg : "Claude devolvió un análisis incompleto. Intenta de nuevo.", 502);
  }
}

/* ══ HANDLER ═══════════════════════════════════════════════════════════ */

export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).json({ error: "Método no permitido" });

  const t0 = Date.now();
  try {
    const b = req.body || {};
    const team1 = clean(b.team1, 60);
    const team2 = clean(b.team2, 60);
    const league = clean(b.league, 80);
    const cuota = clean(b.cuota, 10);
    const ctx = clean(b.ctx, 600);
    const sport = clean(b.sport, 30);

    if (!team1 || !team2) throw new AppError("Escribe el equipo local y el visitante.", 400);
    const cfg = resolveSport(sport);
    if (!cfg)
      throw new AppError(
        'Por ahora el bot analiza fútbol, baloncesto, béisbol y hockey. "' + sport + '" todavía no está disponible.',
        400
      );
    const market = clean(b.market, 40) || cfg.mercadoDefault;
    if (norm(team1) === norm(team2))
      throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);

    // Se validan las claves ANTES de gastar consultas de la API de datos.
    if (!apiKeyFor(cfg))
      throw new AppError("Falta la variable FOOTBALL_API_KEY en Vercel (Settings → Environment Variables).", 500);
    if (!process.env.ANTHROPIC_API_KEY)
      throw new AppError("Falta la variable ANTHROPIC_API_KEY en Vercel (Settings → Environment Variables).", 500);

    /* 1-3. Datos reales: equipos, últimos 5, próximo partido, cuotas */
    const data = cfg.key === "futbol"
      ? await loadFootball(cfg, { team1, team2, league })
      : await loadOther(cfg, { team1, team2, league });
    const { t1, t2, s1, s2, avisos, prediccion, cuotas } = data;
    const hasOdds = Object.keys(cuotas).length > 0;
    const tz = process.env.APP_TIMEZONE || "America/Tegucigalpa";

    /* 4. Análisis de Claude con datos reales */
    const payload = {
      partido: t1.name + " (local) vs " + t2.name + " (visitante)",
      competicion: data.competicion || league || "No especificada",
      fecha: data.when.fecha ? data.when.fecha + " " + data.when.hora + " (" + tz + ")" : "Sin partido próximo programado",
      estadio: data.estadio,
      mercado_de_interes: market,
      cuota_objetivo_del_usuario: cuota || null,
      contexto_del_usuario: ctx || null,
      local: compactTeam(cfg, t1.name, s1),
      visitante: compactTeam(cfg, t2.name, s2)
    };
    if (cfg.key === "futbol") {
      payload.prediccion_api_football = prediccion;
      payload.cuotas_1X2_por_casa = hasOdds ? cuotas : null;
    } else {
      payload.mercado_de_las_cuotas = hasOdds ? data.mercadoCuotas : null;
      payload.cuotas_por_casa = hasOdds ? cuotas : null;
    }
    payload.avisos_de_datos = avisos;

    const analisis = await claudeAnalysis(
      cfg, payload, { cols: data.cols, mercadoCuotas: data.mercadoCuotas, hasOdds }, t0
    );

    /* 5. Normalizar lo que devuelve Claude (no se confía en su formato) */
    const rawConf = parseFloat(String(analisis.confianza).replace(",", "."));
    let conf = Number.isFinite(rawConf) ? Math.max(0, Math.min(100, Math.round(rawConf))) : 50;
    // Con un plan de la API que no trae la temporada actual, el análisis usa partidos viejos:
    // nunca puede salir como una recomendación segura, diga lo que diga el modelo.
    if (data.planLimited) conf = Math.min(conf, PLAN_LIMITED_MAX_CONF);
    analisis.confianza = conf;
    analisis.nivel = conf >= 70 ? "strong" : conf >= 55 ? "medium" : "risky";
    analisis.pick = analisis.pick || "Sin pick claro";
    analisis.alertas = [...avisos, ...(Array.isArray(analisis.alertas) ? analisis.alertas : []).map(String)];
    analisis.picks_alt = (Array.isArray(analisis.picks_alt) ? analisis.picks_alt : []).filter(p => p && p.mercado);

    // Solo se acepta una columna que exista en las cuotas mostradas (en 2 opciones no hay "X").
    const col = analisis.pick_col == null ? "" : String(analisis.pick_col).trim().toUpperCase();
    const mejor = data.cols.includes(col) ? bestFor(cuotas, col) : null;

    return res.status(200).json({
      deporte: cfg.key,
      unidad: cfg.unidad,
      sinEmpates: cfg.sinEmpates,
      local: { nombre: t1.name, logo: t1.logo, pais: countryName(t1.country), ...s1 },
      visitante: { nombre: t2.name, logo: t2.logo, pais: countryName(t2.country), ...s2 },
      partido: {
        fecha: data.when.fecha,
        hora: data.when.hora,
        estadio: data.estadio,
        liga: data.liga || (league ? { nombre: league, logo: null } : null)
      },
      prediccion_api: prediccion,
      cuotas,
      cuotas_cols: data.cols,
      cuotas_mercado: hasOdds ? data.mercadoCuotas : null,
      mejor,
      analisis
    });
  } catch (err) {
    console.error("[analyze]", err && err.message);
    const status = err instanceof AppError ? err.status : 500;
    const msg = err instanceof AppError ? err.message : "Error interno: " + (err && err.message);
    return res.status(status).json({ error: msg });
  }
}
