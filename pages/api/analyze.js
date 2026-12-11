// pages/api/analyze.js
// ─────────────────────────────────────────────────────────────────────
// Backend seguro de TipsterBot Pro.
//   1. Busca los dos equipos y sus últimos 5 partidos.
//        • Fútbol GRATIS  → football-data.org (variable FOOTBALL_DATA_TOKEN)
//        • NBA GRATIS     → BALLDONTLIE (variable BALLDONTLIE_API_KEY)
//        • Fútbol / otros → API-Sports (API-Football, API-Basketball, API-Hockey, API-Baseball)
//   2. Si hay un partido próximo entre ambos, trae las cuotas
//        • The Odds API (gratis, variable ODDS_API_KEY, opcional) o API-Sports.
//   3. Le pasa esos datos reales a una IA para que escriba el análisis
//        • Gemini (gratis, variable GEMINI_API_KEY) o Claude (ANTHROPIC_API_KEY).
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

// Gemini (plan gratis). Se prueban en orden: si el primero ya gastó su cuota gratis del día, o
// ya no existe, se sigue con el siguiente. Se puede cambiar con la variable GEMINI_MODEL en Vercel
// (un nombre o varios separados por coma).
const GEMINI_URL = "https://generativelanguage.googleapis.com/v1beta/models/";
const GEMINI_DEFAULT_MODELS = ["gemini-3.8-flash", "gemini-3.5-flash-lite"];

/* ── Error con mensaje claro para mostrar en pantalla ──────────────── */
class AppError extends Error {
  constructor(message, status = 500) {
    super(message);
    this.status = status;
  }
}

/* ── Utilidades ─────────────────────────────────────────────────────── */
const clean = (v, max) => String(v == null ? "" : v).trim().slice(0, max);

// Red de seguridad: si alguna clave llegara a aparecer en un mensaje de error, se tapa antes de mostrarlo.
const SECRET_VARS = [
  "GEMINI_API_KEY", "ANTHROPIC_API_KEY", "FOOTBALL_DATA_TOKEN", "ODDS_API_KEY", "BALLDONTLIE_API_KEY",
  "FOOTBALL_API_KEY", "BASKETBALL_API_KEY", "HOCKEY_API_KEY", "BASEBALL_API_KEY"
];
function redactSecrets(text) {
  let out = String(text == null ? "" : text);
  for (const v of SECRET_VARS) {
    const secret = process.env[v];
    if (secret && secret.length >= 8) out = out.split(secret).join("***");
  }
  return out;
}

const norm = s =>
  String(s || "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// "label" = nombre del servicio (football-data.org, Gemini…): así el mensaje de error dice CUÁL se pasó del tiempo.
async function fetchWithTimeout(url, options, ms, label) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...options, signal: ctrl.signal });
  } catch (e) {
    if (e && e.name === "AbortError") {
      const err = new AppError(
        (label || "Un servicio externo") + " tardó demasiado en responder (más de " + Math.round(ms / 1000) + " s). Intenta de nuevo.",
        504
      );
      err.timedOut = true; // permite repetir la consulta o probar otro modelo
      throw err;
    }
    throw new AppError("No se pudo conectar con " + (label || "un servicio externo") + ": " + (e && e.message), 502);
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

  const res = await fetchWithTimeout(url.toString(), { headers: { "x-apisports-key": key } }, 12000, cfg.provider);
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

/* ══ FÚTBOL 100% GRATIS: football-data.org + The Odds API ═══════════════
   Se usa cuando existe la variable FOOTBALL_DATA_TOKEN; sin ella el fútbol sigue con API-Football.
   • football-data.org (plan gratis: 12 competiciones y 10 consultas por minuto):
     equipos, últimos 5 partidos y próximo partido.
   • The Odds API (plan gratis: 500 créditos al mes): cuotas 1X2 de varias casas. Pedir las cuotas
     de una liga cuesta 1 crédito. La clave ODDS_API_KEY es opcional: sin ella no hay cuotas.   */

const FD_BASE = "https://api.football-data.org/v4";
const ODDS_BASE = "https://api.the-odds-api.com/v4";

// Las 12 competiciones del plan gratis de football-data.org, con la clave de The Odds API de
// cada una y los nombres con los que se suelen escribir (en minúsculas y sin tildes).
const FD_COMPETITIONS = [
  { code: "PL",  nombre: "Premier League",   odds: "soccer_epl",                        alias: ["premier league", "premier", "epl", "liga inglesa"] },
  { code: "ELC", nombre: "Championship",     odds: "soccer_efl_champ",                  alias: ["championship", "efl championship"] },
  { code: "PD",  nombre: "La Liga",          odds: "soccer_spain_la_liga",              alias: ["la liga", "laliga", "liga espanola", "liga de espana", "primera division", "liga ea sports"] },
  { code: "BL1", nombre: "Bundesliga",       odds: "soccer_germany_bundesliga",         alias: ["bundesliga", "liga alemana"] },
  { code: "SA",  nombre: "Serie A",          odds: "soccer_italy_serie_a",              alias: ["serie a", "liga italiana"] },
  { code: "FL1", nombre: "Ligue 1",          odds: "soccer_france_ligue_one",           alias: ["ligue 1", "ligue1", "liga francesa"] },
  { code: "DED", nombre: "Eredivisie",       odds: "soccer_netherlands_eredivisie",     alias: ["eredivisie", "liga holandesa", "liga de paises bajos"] },
  { code: "PPL", nombre: "Primeira Liga",    odds: "soccer_portugal_primeira_liga",     alias: ["primeira liga", "liga portugal", "liga portuguesa"] },
  { code: "BSA", nombre: "Brasileirão",      odds: "soccer_brazil_campeonato",          alias: ["brasileirao", "brasileirao serie a", "serie a brasil", "serie a de brasil", "campeonato brasileiro", "liga brasilena"] },
  { code: "CL",  nombre: "Champions League", odds: "soccer_uefa_champs_league",         alias: ["champions league", "champions", "uefa champions league", "liga de campeones", "ucl"] },
  { code: "EC",  nombre: "Eurocopa",         odds: "soccer_uefa_european_championship", alias: ["eurocopa", "euro", "european championship", "uefa euro"] },
  { code: "WC",  nombre: "Mundial",          odds: "soccer_fifa_world_cup",             alias: ["mundial", "copa del mundo", "world cup", "fifa world cup"] }
];
const FD_COVERAGE = FD_COMPETITIONS.map(c => c.nombre).join(", ");

// La liga que escribió el usuario → competición (gana el nombre más largo: "serie a brasil" > "serie a").
function competitionFromText(text) {
  const t = " " + norm(text) + " ";
  let best = null;
  for (const c of FD_COMPETITIONS)
    for (const a of c.alias)
      if (t.includes(" " + a + " ") && (!best || a.length > best.len)) best = { c, len: a.length };
  return best ? best.c : null;
}

/* ── Memoria de la instancia ────────────────────────────────────────────
   Vive mientras Vercel mantenga la función "caliente". Evita gastar otra vez las 10 consultas
   por minuto de football-data.org y los créditos de The Odds API al repetir un análisis.   */
const memoStore = new Map();
const MEMO_MAX = 300;
function memo(key, ttlMs, load) {
  const hit = memoStore.get(key);
  if (hit && hit.promise) return hit.promise;
  if (hit && Date.now() - hit.at < ttlMs) return Promise.resolve(hit.value);
  const promise = Promise.resolve().then(load).then(
    value => { memoStore.set(key, { at: Date.now(), value }); return value; },
    err => { memoStore.delete(key); throw err; }
  );
  memoStore.set(key, { promise });
  if (memoStore.size > MEMO_MAX) memoStore.delete(memoStore.keys().next().value);
  return promise;
}

/* ── Cliente football-data.org ──────────────────────────────────────── */

function fdError(status, detail) {
  const text = String(detail || "").slice(0, 200);
  let hint = "";
  if (status === 429)
    hint = "Plan gratis: máximo 10 consultas por minuto. Espera un minuto y reintenta.";
  else if (status === 403)
    hint = "football-data.org no dejó pasar la consulta: revisa que FOOTBALL_DATA_TOKEN esté copiada completa (sin espacios) en Vercel.";
  else if ((status === 400 || status === 401) && /token|key|auth/i.test(text))
    hint = "La FOOTBALL_DATA_TOKEN de Vercel no es válida.";
  else if (status >= 500)
    hint = "football-data.org está con fallas. Reintenta en unos minutos.";
  const err = new AppError("football-data.org " + status + (text ? ": " + text : "") + (hint ? " → " + hint : ""), 502);
  err.fdStatus = status;
  return err;
}

// opts.ms = tiempo máximo de espera (12 s por defecto); opts.retry = false desactiva la repetición.
async function fdApi(path, params = {}, opts = {}) {
  const token = process.env.FOOTBALL_DATA_TOKEN;
  if (!token) throw new AppError("Falta la variable FOOTBALL_DATA_TOKEN en Vercel.", 500);
  const url = new URL(FD_BASE + path);
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, String(v)));
  const get = ms => fetchWithTimeout(url.toString(), { headers: { "X-Auth-Token": token } }, ms, "football-data.org");
  let res;
  try {
    res = await get(opts.ms || 12000);
  } catch (e) {
    // El plan gratis a veces deja una consulta colgada y la siguiente responde enseguida: una sola repetición.
    if (opts.retry === false || !(e && e.timedOut)) throw e;
    res = await get(10000);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw fdError(res.status, body && (body.message || body.error));
  if (!body || typeof body !== "object") throw new AppError("football-data.org devolvió una respuesta ilegible.", 502);
  return body;
}

// 400 / 403 / 404 = esa consulta concreta no existe o no está permitida; 429, caídas y red = no vale seguir.
const isSoftFd = e => e instanceof AppError && (e.fdStatus === 400 || e.fdStatus === 403 || e.fdStatus === 404);

/* ── Nombres de equipos ───────────────────────────────────────────────── */

// Palabras que no identifican al club ("FC", "Club", "de"…): se ignoran al comparar nombres.
const NAME_NOISE = new Set([
  "fc", "cf", "afc", "sc", "ac", "as", "ssc", "sv", "fk", "cd", "ud", "rc", "rcd", "ca", "sk", "bv", "vfb", "vfl",
  "tsg", "fsv", "club", "de", "del", "la", "the", "and", "y", "e", "1", "04", "05", "96", "1846", "1899", "1900"
]);
const nameTokens = s => norm(s).split(" ").filter(w => w && !NAME_NOISE.has(w));

// Apodos y nombres en español/inglés que la API escribe distinto → palabra que sí aparece en su nombre.
const NICKNAMES = {
  "man utd": "manchester united", "man united": "manchester united", "manchester utd": "manchester united",
  "spurs": "tottenham", "wolves": "wolverhampton", "newcastle": "newcastle united",
  "barca": "barcelona", "atleti": "atletico madrid", "atl madrid": "atletico madrid",
  "bayern munich": "bayern", "bayern munchen": "bayern", "bayern de munich": "bayern",
  "inter milan": "inter", "internazionale": "inter", "inter de milan": "inter",
  "psg": "paris saint germain", "paris sg": "paris saint germain",
  "juve": "juventus", "gladbach": "monchengladbach", "cologne": "koln",
  "sporting lisbon": "sporting", "sporting cp": "sporting", "sporting de lisboa": "sporting",
  "athletic bilbao": "athletic", "athletic de bilbao": "athletic", "athletic club bilbao": "athletic",
  "benfica lisbon": "benfica", "benfica lisboa": "benfica", "rennes": "rennais",
  "psv eindhoven": "psv", "ajax amsterdam": "ajax", "feyenoord rotterdam": "feyenoord", "az alkmaar": "az"
};

// Ciudades y clubes que en español se escriben distinto de como los guarda la API (palabra por palabra, sin tildes):
// "Colonia" → Köln, "Maguncia" → Mainz, "Friburgo" → Freiburg… Así también funcionan "Hamburgo SV", "Eintracht de Fráncfort", etc.
const ES_WORDS = {
  colonia: "koln", maguncia: "mainz", friburgo: "freiburg", augsburgo: "augsburg", hamburgo: "hamburger",
  francfort: "frankfurt", wolfsburgo: "wolfsburg",
  napoles: "napoli", turin: "torino", genova: "genoa", florencia: "fiorentina", bolonia: "bologna",
  marsella: "marseille", niza: "nice", estrasburgo: "strasbourg",
  oporto: "porto", brujas: "brugge", salzburgo: "salzburg", praga: "praha"
};
const spanishWords = s => norm(s).split(" ").map(w => ES_WORDS[w] || w).join(" ");

// Comparación entre dos nombres de la API (cuotas ↔ partidos). 100 = mismo nombre; 80 = uno contiene al otro como palabras completas; 60 = cada palabra de uno
// es el comienzo de una del otro ("juve" → "juventus"); 50 = comparten una palabra larga; 0 = nada.
function nameSim(a, b) {
  const ta = nameTokens(a);
  const tb = nameTokens(b);
  if (!ta.length || !tb.length) return 0;
  const A = ta.join(" ");
  const B = tb.join(" ");
  if (A === B) return 100;
  const [sh, lo] = A.length <= B.length ? [A, B] : [B, A];
  if (sh.length >= 4 && (" " + lo + " ").includes(" " + sh + " ")) return 80;
  const [qs, ns] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (qs.every(w => ns.some(x => x === w || (w.length >= 4 && x.startsWith(w))))) return 60;
  if (ta.some(w => w.length >= 4 && tb.includes(w))) return 50;
  return 0;
}

const variantsOf = t => [t.name, t.shortName, t.tla].filter(Boolean);
const teamSim = (t, name) => Math.max(0, ...variantsOf(t).map(n => nameSim(n, name)));

// Lo que escribió el usuario contra un nombre oficial: todas las palabras escritas deben estar en
// el nombre ("athletic" → "Athletic Club"), pero sobrar palabras lo descarta ("Inter Miami" ≠ "Inter").
function querySim(official, query) {
  const tq = nameTokens(query);
  const tc = nameTokens(official);
  if (!tq.length || !tc.length) return 0;
  const Q = tq.join(" ");
  const C = tc.join(" ");
  if (Q === C) return 100;
  if (Q.length >= 4 && (" " + C + " ").includes(" " + Q + " ")) return 80;
  if (tq.every(w => tc.some(x => x === w || (w.length >= 4 && x.startsWith(w))))) return 60;
  return 0;
}

// El equipo que mejor coincide con lo que escribió el usuario (mínimo 60), o null.
function pickFdTeam(pool, name) {
  const key = norm(name);
  const target = NICKNAMES[key] || ALIAS[key] || spanishWords(name);
  const scored = pool
    .map(t => ({ t, s: Math.max(0, ...variantsOf(t).map(n => querySim(n, target))) }))
    .filter(x => x.s >= 60);
  if (!scored.length) return null;
  const len = x => nameTokens(x.t.name).join(" ").length;
  scored.sort((a, b) => b.s - a.s || len(a) - len(b));
  const top = scored[0];
  const rivals = scored.filter(x => x !== top && x.s === top.s);
  return {
    team: top.t,
    note: top.s < 100 && rivals.length
      ? 'Había varios equipos parecidos a "' + name + '" y usé "' + top.t.name + '". Si buscabas otro, escribe el nombre completo.'
      : null
  };
}

const fdTeamOf = t => ({
  id: t.id,
  name: t.name || t.shortName || "",
  shortName: t.shortName || "",
  tla: t.tla || "",
  logo: t.crest || null,
  country: t.area || null
});
const fdTeamList = list =>
  (Array.isArray(list) ? list : []).filter(t => t && t.id != null && (t.name || t.shortName)).map(fdTeamOf);

const fdCompetitionTeams = code =>
  memo("fd:comp-teams:" + code, 12 * 3600e3, async () =>
    fdTeamList((await fdApi("/competitions/" + code + "/teams")).teams));

const fdAllTeams = () =>
  memo("fd:all-teams", 12 * 3600e3, async () => {
    const out = [];
    for (let offset = 0; offset < 1000; offset += 500) {
      let j;
      // Es la consulta más pesada (todos los equipos de todas las ligas): más tiempo de espera y sin repetirla.
      const heavy = { ms: 20000, retry: false };
      try {
        j = await fdApi("/teams", { limit: 500, offset }, heavy);
      } catch (e) {
        // Si la API no aceptara limit/offset, se pide la lista sin parámetros (una sola página).
        if (offset === 0 && e && e.fdStatus === 400) j = await fdApi("/teams", {}, heavy);
        else throw e;
      }
      const list = Array.isArray(j.teams) ? j.teams : [];
      out.push(...list);
      if (list.length < 500) break;
    }
    return fdTeamList(out);
  });

// Primero se busca en la liga que escribió el usuario (1 consulta, pocos equipos); si falta
// alguno, en la lista completa de equipos del plan gratis.
async function fdResolveTeams(team1, team2, league) {
  const comp = competitionFromText(league);
  let r1 = null;
  let r2 = null;
  let leagueListWorked = false;
  let leaguePool = null;
  if (comp) {
    try {
      leaguePool = await fdCompetitionTeams(comp.code);
      leagueListWorked = true;
      r1 = pickFdTeam(leaguePool, team1);
      r2 = pickFdTeam(leaguePool, team2);
    } catch (e) {
      if (!isSoftFd(e)) throw e;
    }
  }
  const notFound = () => {
    const missing = [!r1 && team1, !r2 && team2].filter(Boolean).map(n => '"' + n + '"');
    // Con la liga escrita se muestran sus equipos: así se ve exactamente cómo escribir el nombre.
    const tail = leaguePool && leaguePool.length
      ? " Equipos de " + comp.nombre + " (escribe el nombre como aparece aquí): " + leaguePool.map(t => t.name).join(", ") + "."
      : " Solo cubre: " + FD_COVERAGE + " (no incluye Liga MX, MLS ni otras ligas). Revisa el nombre o escribe también la liga.";
    return new AppError("No encontré " + missing.join(" ni ") + " en los datos gratuitos de football-data.org." + tail, 404);
  };
  if (!r1 || !r2) {
    let all;
    try {
      all = await fdAllTeams();
    } catch (e) {
      const slow = !!(e && e.timedOut);
      // La búsqueda en todas las ligas no está disponible (o se pasó del tiempo): si la liga escrita sí
      // respondió, el equipo simplemente no está ahí.
      if (leagueListWorked && (slow || isSoftFd(e))) throw notFound();
      if (slow && !comp)
        throw new AppError(
          e.message + " Para evitar esta búsqueda tan pesada, escribe también la liga (por ejemplo «Bundesliga»).",
          504
        );
      if (!isSoftFd(e)) throw e;
      throw new AppError(
        e.message + " Si tu token es correcto, escribe también la liga (por ejemplo «Premier League»): así los equipos se buscan por competición.",
        e.status || 502
      );
    }
    r1 = r1 || pickFdTeam(all, team1);
    r2 = r2 || pickFdTeam(all, team2);
  }
  if (!r1 || !r2) throw notFound();
  return { t1: r1.team, t2: r2.team, notes: [r1.note, r2.note].filter(Boolean) };
}

/* ── Partidos ─────────────────────────────────────────────────────────── */

const isFdFinished = m =>
  !!(m && m.status === "FINISHED" && m.homeTeam && m.awayTeam && m.score && m.score.fullTime &&
     Number.isFinite(m.score.fullTime.home) && Number.isFinite(m.score.fullTime.away) &&
     Number.isFinite(Date.parse(m.utcDate)));

const FD_PENDING = new Set(["SCHEDULED", "TIMED"]);

// Marcador sin la tanda de penales (así se cuentan los goles del partido).
function fdGoals(sc) {
  const ft = (sc && sc.fullTime) || {};
  let h = ft.home;
  let a = ft.away;
  if (sc && sc.duration === "PENALTY_SHOOTOUT") {
    const rt = sc.regularTime;
    const et = sc.extraTime;
    const pen = sc.penalties;
    const n = v => (Number.isFinite(v) ? v : 0);
    if (rt && Number.isFinite(rt.home) && Number.isFinite(rt.away)) {
      h = n(rt.home) + n(et && et.home);
      a = n(rt.away) + n(et && et.away);
    } else if (pen && Number.isFinite(pen.home) && Number.isFinite(pen.away) && h - pen.home >= 0 && a - pen.away >= 0) {
      h -= pen.home;
      a -= pen.away;
    }
  }
  return [h, a];
}

// Temporadas a pedir (football-data las nombra por el año en que EMPIEZAN). De julio a diciembre
// la de este año; de enero a junio puede ser la de este año (Brasil) o la del año pasado (Europa),
// así que se piden las dos a la vez. Si faltan partidos, una segunda ronda con la anterior.
function fdSeasonWaves(now) {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? [[y], [y - 1]] : [[y, y - 1], [y - 2]];
}

const fdSeasonMatches = (teamId, season) =>
  memo("fd:matches:" + teamId + ":" + season, 10 * 60e3, async () => {
    const j = await fdApi("/teams/" + teamId + "/matches", { season });
    return Array.isArray(j.matches) ? j.matches : [];
  });

// Todos los partidos del equipo (terminados y por jugar) de las temporadas necesarias.
// Se detiene en cuanto hay 5 terminados. Un error en una temporada se tolera si otra respondió.
async function fdTeamMatches(teamId, now) {
  const byId = new Map();
  let ok = 0;
  let hardErr = null;
  let softErr = null;
  let incomplete = false;
  for (const wave of fdSeasonWaves(now)) {
    const results = await Promise.allSettled(wave.map(season => fdSeasonMatches(teamId, season)));
    for (const r of results) {
      if (r.status === "fulfilled") {
        ok++;
        for (const m of r.value) if (m && m.id != null) byId.set(m.id, m);
      } else if (isSoftFd(r.reason)) softErr = softErr || r.reason;
      else hardErr = hardErr || r.reason;
    }
    if ([...byId.values()].filter(isFdFinished).length >= 5) break;
  }
  if (!ok) throw hardErr || softErr;
  if (hardErr && [...byId.values()].filter(isFdFinished).length < 5) incomplete = true;
  return { matches: [...byId.values()], incomplete };
}

const fdLastFive = matches =>
  matches.filter(isFdFinished).sort((a, b) => Date.parse(b.utcDate) - Date.parse(a.utcDate)).slice(0, 5);

// Próximo partido programado entre los dos equipos (el más cercano).
function fdUpcoming(matches, idA, idB, nowMs) {
  const list = matches.filter(m => {
    if (!m || !m.homeTeam || !m.awayTeam || !FD_PENDING.has(m.status)) return false;
    const ms = Date.parse(m.utcDate);
    if (!Number.isFinite(ms) || ms < nowMs - 6 * 3600e3) return false;
    return (m.homeTeam.id === idA && m.awayTeam.id === idB) || (m.homeTeam.id === idB && m.awayTeam.id === idA);
  });
  list.sort((a, b) => Date.parse(a.utcDate) - Date.parse(b.utcDate));
  return list[0] || null;
}

function fdRow(m, teamId) {
  const home = m.homeTeam.id === teamId;
  const other = home ? m.awayTeam : m.homeTeam;
  const sc = m.score || {};
  const [gh, ga] = fdGoals(sc);
  const gf = home ? gh : ga;
  const gc = home ? ga : gh;
  let res;
  if (sc.winner === "HOME_TEAM") res = home ? "W" : "L";
  else if (sc.winner === "AWAY_TEAM") res = home ? "L" : "W";
  else if (sc.winner === "DRAW") res = "D";
  else res = gf > gc ? "W" : gf < gc ? "L" : "D";
  return {
    rival: other.name || other.shortName || "?",
    score: gh + "-" + ga + (sc.duration === "PENALTY_SHOOTOUT" ? " (pen)" : ""),
    loc: home ? "L" : "V",
    res,
    fecha: String(m.utcDate).slice(0, 10),
    competicion: (m.competition && m.competition.name) || "",
    gf, gc
  };
}

const summarizeFd = (rows, teamId) => aggregate(rows.map(m => fdRow(m, teamId)));

/* ── Cuotas: The Odds API ─────────────────────────────────────────────── */

function oddsError(status, body) {
  const code = String((body && body.error_code) || "");
  const msg = String((body && body.message) || "").slice(0, 160);
  let hint = "";
  if (code === "OUT_OF_USAGE_CREDITS" || /usage (quota|credit)/i.test(msg))
    hint = "Se acabaron los 500 créditos gratis de este mes (se renuevan el día 1).";
  else if (code === "INVALID_KEY" || status === 401)
    hint = "La ODDS_API_KEY de Vercel no es válida.";
  else if (status === 429 || code === "EXCEEDED_FREQ_LIMIT")
    hint = "Demasiadas consultas seguidas; espera unos segundos.";
  else if (status === 404 || code === "UNKNOWN_SPORT")
    hint = "No tiene cuotas de esta competición ahora (¿fuera de temporada?).";
  return new AppError("The Odds API " + status + (msg ? ": " + msg : "") + (hint ? " → " + hint : ""), 502);
}

// Todos los partidos próximos de una liga con sus cuotas 1X2 (1 crédito). Se guarda 5 minutos.
function oddsBoard(sportKey) {
  const regions = String(process.env.ODDS_REGIONS || "eu").replace(/[^a-z0-9,]/gi, "") || "eu";
  return memo("odds:" + sportKey + ":" + regions, 5 * 60e3, async () => {
    const url = new URL(ODDS_BASE + "/sports/" + sportKey + "/odds");
    url.searchParams.set("apiKey", process.env.ODDS_API_KEY);
    url.searchParams.set("regions", regions);
    url.searchParams.set("markets", "h2h");
    url.searchParams.set("oddsFormat", "decimal");
    url.searchParams.set("dateFormat", "iso");
    const res = await fetchWithTimeout(url.toString(), {}, 12000, "The Odds API");
    const header = n => (res.headers && typeof res.headers.get === "function" ? res.headers.get(n) : null);
    const body = await res.json().catch(() => null);
    if (!res.ok) throw oddsError(res.status, body);
    if (!Array.isArray(body)) throw new AppError("The Odds API devolvió una respuesta ilegible.", 502);
    const remaining = parseInt(header("x-requests-remaining"), 10);
    return { events: body, remaining: Number.isFinite(remaining) ? remaining : null };
  });
}

// El partido de The Odds API que corresponde al partido de football-data: mismos equipos
// (en cualquier orden) y hora de inicio parecida. Los nombres de ambas APIs no son idénticos.
function findOddsEvent(events, fixture, t1, t2) {
  const target = Date.parse(fixture.utcDate);
  let best = null;
  for (const ev of events) {
    if (!ev || !ev.home_team || !ev.away_team) continue;
    const ms = Date.parse(ev.commence_time);
    if (Number.isFinite(target) && Number.isFinite(ms) && Math.abs(ms - target) > 12 * 3600e3) continue;
    const a = teamSim(t1, ev.home_team);
    const b = teamSim(t2, ev.away_team);
    const c = teamSim(t1, ev.away_team);
    const d = teamSim(t2, ev.home_team);
    const score = Math.max(Math.min(a, b) >= 50 ? a + b : 0, Math.min(c, d) >= 50 ? c + d : 0);
    if (score >= 120 && (!best || score > best.score)) best = { ev, score };
  }
  return best && best.ev;
}

// Cuotas 1 / X / 2 por casa. El "1" es el equipo t1 y el "2" el t2, se llamen como se llamen en la API.
// Los dos nombres de equipo se asignan en conjunto (la combinación que más se parece), porque en un
// derbi como "Inter Milan" / "AC Milan" el nombre de uno contiene al del otro.
function oddsFromEvent(ev, t1, t2) {
  const found = {};
  for (const bm of ev.bookmakers || []) {
    const mk = (bm.markets || []).find(x => x && x.key === "h2h");
    if (!mk) continue;
    let draw = null;
    const sides = [];
    for (const oc of mk.outcomes || []) {
      const price = Number(oc && oc.price);
      if (!Number.isFinite(price) || price <= 1) continue;
      const nm = norm(oc.name);
      if (nm === "draw" || nm === "empate") draw = price;
      else sides.push({ name: oc.name, price });
    }
    if (draw === null || sides.length !== 2) continue;
    const [a, b] = sides;
    const straight = teamSim(t1, a.name) + teamSim(t2, b.name);
    const swapped = teamSim(t1, b.name) + teamSim(t2, a.name);
    if (straight === swapped) continue;
    const [o1, o2] = straight > swapped ? [a, b] : [b, a];
    if (teamSim(t1, o1.name) < 50 || teamSim(t2, o2.name) < 50) continue;
    found[bm.title || bm.key] = { "1": o1.price, X: draw, "2": o2.price };
  }
  return topBooks(found);
}

// Nunca lanza error: si no hay cuotas, el análisis sigue sin ellas y se explica por qué.
async function fdOdds(fixture, t1, t2) {
  const out = { cuotas: {}, avisos: [], notas: [] };
  if (!process.env.ODDS_API_KEY) {
    out.avisos.push("Sin cuotas: falta la variable ODDS_API_KEY en Vercel (se saca gratis en the-odds-api.com).");
    return out;
  }
  const code = fixture.competition && fixture.competition.code;
  const comp = FD_COMPETITIONS.find(c => c.code === code);
  if (!comp) {
    out.avisos.push("Sin cuotas: The Odds API no cubre la competición de este partido.");
    return out;
  }
  let board;
  try {
    board = await oddsBoard(comp.odds);
  } catch (e) {
    // Este aviso también viaja a la IA: nada de claves aunque una API repita la dirección con la clave.
    out.avisos.push("Sin cuotas. " + redactSecrets(e && e.message));
    return out;
  }
  const ev = findOddsEvent(board.events, fixture, t1, t2);
  if (!ev) {
    out.avisos.push("The Odds API aún no publica cuotas para este partido (suelen aparecer pocos días antes).");
    return out;
  }
  out.cuotas = oddsFromEvent(ev, t1, t2);
  if (!Object.keys(out.cuotas).length)
    out.avisos.push("The Odds API aún no tiene cuotas 1X2 completas para este partido.");
  if (board.remaining !== null && board.remaining <= 50)
    out.notas.push("Te quedan " + board.remaining + " créditos de The Odds API este mes (500 gratis; se renuevan el día 1).");
  return out;
}

/* ── Todo junto (misma forma de respuesta que loadFootball) ──────────── */

async function loadFootballFD(cfg, { team1, team2, league }) {
  const now = new Date();
  const nowMs = now.getTime();

  /* 1. Equipos */
  const found = await fdResolveTeams(team1, team2, league);
  let t1 = found.t1;
  let t2 = found.t2;
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);
  const avisos = [...found.notes];

  /* 2. Partidos de cada equipo → últimos 5 terminados (dato imprescindible: si falla, se corta) */
  const [h1, h2] = await Promise.all([fdTeamMatches(t1.id, now), fdTeamMatches(t2.id, now)]);
  const rows1 = fdLastFive(h1.matches);
  const rows2 = fdLastFive(h2.matches);
  // Si la consulta falló (tiempo agotado o límite de consultas), no es que el equipo "no tenga partidos".
  const noRows = (t, h) => h.incomplete
    ? new AppError(
        "football-data.org no pudo traer los partidos de " + t.name +
        " ahora mismo (se pasó del tiempo o llegó al límite de consultas). Espera un minuto y vuelve a intentar.",
        504
      )
    : new AppError("football-data.org no tiene partidos recientes de " + t.name + ".", 422);
  if (!rows1.length) throw noRows(t1, h1);
  if (!rows2.length) throw noRows(t2, h2);
  let s1 = summarizeFd(rows1, t1.id);
  let s2 = summarizeFd(rows2, t2.id);

  const short = [[t1, rows1, h1], [t2, rows2, h2]]
    .filter(([, rows, h]) => rows.length < 5 && h.incomplete)
    .map(([t]) => t.name);
  if (short.length)
    avisos.push(
      "No se pudieron traer los 5 partidos de " + short.join(" y ") +
      " (límite de consultas de football-data.org): el análisis usa los que sí llegaron."
    );
  const few = [[t1, rows1, h1], [t2, rows2, h2]]
    .filter(([, rows, h]) => rows.length < 5 && !h.incomplete)
    .map(([t, rows]) => t.name + " (" + rows.length + ")");
  if (few.length)
    avisos.push("Hay menos de 5 partidos terminados de " + few.join(" y ") + " en los datos gratuitos: la muestra es muy pequeña.");

  const viejos = [[t1, rows1], [t2, rows2]]
    .map(([t, r]) => ({ name: t.name, days: (nowMs - Date.parse(r[0].utcDate)) / 86400000 }))
    .filter(x => Number.isFinite(x.days) && x.days > 45)
    .map(x => x.name + " (hace " + Math.round(x.days) + " días)");
  if (viejos.length)
    avisos.push(
      "Los partidos más recientes de " + viejos.join(" y ") + " son antiguos: probablemente la liga está fuera de temporada " +
      "o terminó. Toma el análisis con mucha cautela."
    );

  /* 3. Próximo partido y cuotas (opcionales: si faltan, se avisa) */
  const fixture = fdUpcoming([...h1.matches, ...h2.matches], t1.id, t2.id, nowMs);
  let cuotas = {};
  const notas = [];
  if (!fixture) {
    avisos.push(
      "No hay un partido próximo programado entre ambos en football-data.org (solo cubre " + FD_COVERAGE +
      "): el análisis usa solo la forma reciente y no incluye cuotas."
    );
  } else {
    // Las cuotas 1 / X / 2 pertenecen al local y visitante OFICIALES del partido.
    if (fixture.homeTeam.id === t2.id) {
      [t1, t2] = [t2, t1];
      [s1, s2] = [s2, s1];
      avisos.push(
        "football-data.org lista a " + t1.name + " como local y a " + t2.name +
        " como visitante en este partido; se ordenaron así para que las cuotas 1 / X / 2 coincidan."
      );
    }
    const od = await fdOdds(fixture, t1, t2);
    cuotas = od.cuotas;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }

  const comp = fixture && fixture.competition;
  return {
    t1, t2, s1, s2, avisos, notas, prediccion: null, cuotas, planLimited: false,
    cols: ["1", "X", "2"],
    mercadoCuotas: "Resultado 1X2",
    when: fixture ? localDateTime(fixture.utcDate) : { fecha: null, hora: null },
    estadio: (fixture && fixture.venue) || null,
    competicion: (comp && comp.name) || null,
    liga: comp ? { nombre: comp.name, logo: comp.emblem || null } : null
  };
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

/* ══ NBA 100% GRATIS: BALLDONTLIE + The Odds API ═══════════════════════
   Se usa en baloncesto cuando existe la variable BALLDONTLIE_API_KEY y la liga es la NBA (o no se escribió
   liga). Cualquier otra liga (Euroliga, WNBA…) sigue con API-Sports.
   • BALLDONTLIE (plan gratis: equipos, jugadores y partidos con marcador, 5 consultas por minuto):
     equipos, últimos 5 partidos y próximo partido. NO trae lesiones, alineaciones ni estadísticas por jugador.
   • The Odds API (500 créditos gratis al mes, compartidos con el fútbol): cuotas de ganador del partido
     (basketball_nba). Pedir el tablero de la NBA cuesta 1 crédito. Sin ODDS_API_KEY no hay cuotas.        */

const BDL_BASE = "https://api.balldontlie.io/v1";
const NBA_ODDS_KEY = "basketball_nba";
const ET_TZ = "America/New_York"; // BALLDONTLIE fecha los partidos en hora del Este de EE. UU.
const NBA_DAYS_BACK = 40;
const NBA_DAYS_AHEAD = 14;

// ¿La liga escrita es la NBA? Sin liga se asume que sí.
function wantsNba(leagueText) {
  const t = norm(leagueText);
  if (!t) return true;
  if (/\b(g league|summer league)\b/.test(t)) return false;
  return /\bnba\b|national basketball/.test(t);
}

/* ── Cliente BALLDONTLIE ────────────────────────────────────────────── */

function bdlError(status, body) {
  const raw = body && (body.error || body.message);
  const detail = typeof raw === "string" ? raw.slice(0, 160) : "";
  let hint = "";
  if (status === 401 || status === 403)
    hint = "BALLDONTLIE no aceptó la BALLDONTLIE_API_KEY de Vercel: revisa que esté copiada completa (sin espacios ni comillas).";
  else if (status === 429)
    hint = "Plan gratis: máximo 5 consultas por minuto. Espera un minuto y vuelve a intentar.";
  else if (status >= 500)
    hint = "BALLDONTLIE está con fallas. Reintenta en unos minutos.";
  const err = new AppError("BALLDONTLIE " + status + (detail ? ": " + detail : "") + (hint ? " → " + hint : ""), 502);
  err.bdlStatus = status;
  return err;
}

// La clave va en la cabecera Authorization, sin "Bearer". Las listas (team_ids[]) repiten el parámetro.
async function bdlApi(path, params = {}) {
  const key = process.env.BALLDONTLIE_API_KEY;
  if (!key) throw new AppError("Falta la variable BALLDONTLIE_API_KEY en Vercel (gratis en app.balldontlie.io).", 500);
  const url = new URL(BDL_BASE + path);
  for (const [k, v] of Object.entries(params)) {
    if (Array.isArray(v)) v.forEach(x => url.searchParams.append(k, String(x)));
    else url.searchParams.set(k, String(v));
  }
  const get = ms => fetchWithTimeout(url.toString(), { headers: { Authorization: key } }, ms, "BALLDONTLIE");
  let res;
  try {
    res = await get(12000);
  } catch (e) {
    // Una sola repetición si la consulta se quedó colgada.
    if (!(e && e.timedOut)) throw e;
    res = await get(10000);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw bdlError(res.status, body);
  if (!body || typeof body !== "object") throw new AppError("BALLDONTLIE devolvió una respuesta ilegible.", 502);
  return body;
}

// Sigue la paginación (meta.next_cursor) hasta maxPages páginas; cada página gasta una de las 5 consultas por minuto.
async function bdlList(path, params, maxPages) {
  const rows = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const body = await bdlApi(path, cursor === null ? params : { ...params, cursor });
    if (Array.isArray(body.data)) rows.push(...body.data);
    const next = body.meta && body.meta.next_cursor;
    if (next === undefined || next === null || next === "") return { rows, truncated: false };
    cursor = next;
  }
  return { rows, truncated: true };
}

const bdlTeams = () =>
  memo("bdl:teams", 12 * 3600e3, async () => {
    const { rows } = await bdlList("/teams", {}, 2);
    const list = rows
      .filter(t => t && t.id != null && (t.full_name || t.name))
      .map(t => ({
        id: t.id,
        name: t.full_name || [t.city, t.name].filter(Boolean).join(" "),
        shortName: t.name || "",
        tla: t.abbreviation || "",
        city: t.city || "",
        conference: t.conference || "",
        logo: null,
        country: null
      }));
    // Si la lista incluyera equipos que no son de la NBA actual (sin conferencia), se dejan solo los que la tienen.
    const nba = list.filter(t => t.conference);
    return nba.length >= 20 ? nba : list;
  });

/* ── Nombres de equipos de la NBA ─────────────────────────────────────── */

// Cómo se suele escribir → apodo oficial (todo en minúsculas y sin tildes).
const NBA_ALIAS = {
  sixers: "76ers", philly: "76ers", cavs: "cavaliers", mavs: "mavericks", wolves: "timberwolves",
  twolves: "timberwolves", blazers: "trail blazers", pels: "pelicans", dubs: "warriors", grizz: "grizzlies",
  nugs: "nuggets", gs: "warriors", ny: "knicks", no: "pelicans", sa: "spurs", wsh: "wizards", pho: "suns", nj: "nets"
};

// Ciudades que en español se escriben distinto ("Nueva York" → New York).
const NBA_ES = [
  ["nueva york", "new york"], ["nueva orleans", "new orleans"], ["filadelfia", "philadelphia"],
  ["ciudad de oklahoma", "oklahoma city"], ["fenix", "phoenix"], ["salt lake city", "utah"], ["salt lake", "utah"]
];

// Distancia de edición con intercambio de letras vecinas ("lakres" → "lakers" = 1).
function editDistance(a, b, max) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
    }
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// El equipo de la NBA que escribió el usuario: nombre completo, apodo ("Lakers"), siglas ("LAL"), apodos
// de la calle ("Sixers"), ciudad en español ("Nueva York Knicks") o con una letra mal escrita ("Lakres").
// Devuelve null si no hay ninguno; si la ciudad sola puede ser dos equipos ("Los Angeles"), lanza un error.
function pickNbaTeam(teams, input) {
  let q = " " + norm(input) + " ";
  for (const [from, to] of NBA_ES) q = q.split(" " + from + " ").join(" " + to + " ");
  q = norm(q);
  if (!q) return null;
  q = NBA_ALIAS[q] || (q === "la" ? "los angeles" : q);
  const cityOf = t => { const c = norm(t.city); return c === "la" ? "los angeles" : c; }; // los Clippers figuran como "LA"
  const scored = teams
    .map(t => {
      const full = norm(t.name);
      const nick = norm(t.shortName);
      const abbr = norm(t.tla);
      const city = cityOf(t);
      let s = 0;
      if (q === full) s = 100;
      else if (q === nick || q === abbr) s = 95;
      else if (nick && (" " + q + " ").includes(" " + nick + " ")) s = 90;
      else if (city && q === city) s = 60;
      else if (nick) {
        for (const w of q.split(" ").filter(x => x.length >= 4))
          for (const n of nick.split(" ").filter(x => x.length >= 4)) {
            const max = n.length >= 7 ? 2 : 1;
            if (editDistance(w, n, max) <= max) s = 70;
          }
      }
      return { t, s };
    })
    .filter(x => x.s >= 60)
    .sort((a, b) => b.s - a.s);
  if (!scored.length) return null;
  const top = scored[0];
  const tied = scored.filter(x => x.s === top.s);
  if (tied.length > 1)
    throw new AppError('"' + clean(input, 40) + '" puede ser ' + tied.map(x => x.t.name).join(" o ") + ". Escribe el nombre completo.", 400);
  return {
    team: top.t,
    note: top.s === 70 ? 'Escribiste "' + clean(input, 40) + '"; usé "' + top.t.name + '". Si buscabas otro, escribe el nombre completo.' : null
  };
}

async function nbaResolveTeams(team1, team2) {
  const teams = await bdlTeams();
  const r1 = pickNbaTeam(teams, team1);
  const r2 = pickNbaTeam(teams, team2);
  if (!r1 || !r2) {
    const missing = [!r1 && team1, !r2 && team2].filter(Boolean).map(n => '"' + n + '"');
    const err = new AppError(
      "No encontré " + missing.join(" ni ") + " entre los equipos de la NBA (la versión gratis de baloncesto solo cubre la NBA). " +
      "Escribe el nombre como aparece aquí: " + teams.map(t => t.name).join(", ") + ".",
      404
    );
    err.notNba = true; // con una clave de API-Sports, el handler prueba ahí (Euroliga, etc.)
    throw err;
  }
  return { t1: r1.team, t2: r2.team, notes: [r1.note, r2.note].filter(Boolean) };
}

/* ── Fechas (BALLDONTLIE usa la fecha del Este de EE. UU.) ─────────────── */

const etDate = ms => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: ET_TZ, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(ms)).map(x => [x.type, x.value])
  );
  return p.year + "-" + p.month + "-" + p.day;
};
const addDays = (dateStr, n) => new Date(Date.parse(dateStr + "T00:00:00Z") + n * 86400000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / 86400000);

// "7:00 pm ET" de una fecha → instante UTC en milisegundos (o null). Respeta el horario de verano.
function etToUtcMs(dateStr, timeText) {
  const m = String(timeText || "").match(/(\d{1,2}):(\d{2})\s*([ap])\.?m/i);
  const d = String(dateStr || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m || !d) return null;
  const h = (parseInt(m[1], 10) % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
  const guess = Date.UTC(+d[1], +d[2] - 1, +d[3], h, parseInt(m[2], 10));
  try {
    const p = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        timeZone: ET_TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
      }).formatToParts(new Date(guess)).map(x => [x.type, x.value])
    );
    const asEt = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    return guess + (guess - asEt);
  } catch {
    return null;
  }
}

/* ── Partidos ─────────────────────────────────────────────────────────── */

function bdlGame(r) {
  if (!r || r.id == null || !r.home_team || !r.visitor_team || r.home_team.id == null || r.visitor_team.id == null) return null;
  const date = String(r.date || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const state = norm(r.status_state); // final, scheduled, in progress, postponed…
  const status = String(r.status || ""); // "Final", "7:00 pm ET", "3rd Qtr"…
  const hs = Number(r.home_team_score);
  const vs = Number(r.visitor_team_score);
  const scored = r.home_team_score != null && r.visitor_team_score != null && Number.isFinite(hs) && Number.isFinite(vs) && hs + vs > 0;
  const finished = (state === "final" || (!state && /^final/i.test(status))) && scored;
  const isoStatus = /^\d{4}-\d{2}-\d{2}T/.test(status);
  const upcoming = !finished && !r.postponed &&
    (state === "scheduled" || (!state && (isoStatus || /\d{1,2}:\d{2}\s*[ap]\.?m/i.test(status))));
  let ts = null;
  let exact = false;
  const iso = typeof r.datetime === "string" ? r.datetime : isoStatus ? status : null;
  if (iso && Number.isFinite(Date.parse(iso))) {
    ts = Date.parse(iso);
    exact = true;
  } else if (!finished) {
    const e = etToUtcMs(date, status);
    if (e !== null) { ts = e; exact = true; }
  }
  if (ts === null) ts = Date.parse(date + "T23:59:00Z"); // sin hora: se toma el final de ese día
  return {
    id: r.id, date, ts, exact, finished, upcoming,
    ot: Number(r.period) > 4,
    postseason: !!r.postseason,
    cup: !!r.ist_stage,
    home: { id: r.home_team.id, name: r.home_team.full_name || r.home_team.name || "?" },
    away: { id: r.visitor_team.id, name: r.visitor_team.full_name || r.visitor_team.name || "?" },
    hs, vs
  };
}

// Partidos de los dos equipos entre dos fechas, en una sola consulta (se guarda 5 minutos).
const bdlWindowGames = (ids, start, end) =>
  memo("bdl:games:" + ids.slice().sort((a, b) => a - b).join(",") + ":" + start + ":" + end, 5 * 60e3, async () => {
    const { rows } = await bdlList("/games", { "team_ids[]": ids, start_date: start, end_date: end, per_page: 100 }, 3);
    const byId = new Map();
    for (const r of rows) {
      const g = bdlGame(r);
      if (g && !byId.has(g.id)) byId.set(g.id, g);
    }
    return [...byId.values()];
  });

const ofTeam = (g, id) => g.home.id === id || g.away.id === id;

// El orden de la API no está documentado: se ordena aquí (más reciente primero).
const nbaLastFive = (games, id) =>
  games
    .filter(g => g.finished && ofTeam(g, id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id))
    .slice(0, 5);

function nbaRow(g, teamId) {
  const home = g.home.id === teamId;
  const gf = home ? g.hs : g.vs;
  const gc = home ? g.vs : g.hs;
  return {
    rival: (home ? g.away : g.home).name,
    score: g.hs + "-" + g.vs + (g.ot ? " (OT)" : ""),
    loc: home ? "L" : "V",
    res: gf > gc ? "W" : gf < gc ? "L" : "D",
    fecha: g.date,
    competicion: g.postseason ? "NBA (playoffs)" : g.cup ? "NBA Cup" : "NBA",
    gf, gc
  };
}

// Próximo partido programado entre los dos equipos (el más cercano).
function nbaUpcoming(games, idA, idB, nowMs) {
  const list = games.filter(g =>
    g.upcoming && g.ts >= nowMs - 6 * 3600e3 &&
    ((g.home.id === idA && g.away.id === idB) || (g.home.id === idB && g.away.id === idA))
  );
  list.sort((a, b) => a.ts - b.ts);
  return list[0] || null;
}

// Descanso de un equipo antes del partido: noches libres desde su último partido (0 = juega dos noches seguidas).
function nbaRest(all, lastGame, id, refDate, hasNext) {
  const gap = daysBetween(lastGame.date, refDate);
  const out = { ultimo_partido: lastGame.date };
  if (!hasNext) {
    out.dias_desde_el_ultimo_partido = gap;
    return out;
  }
  out.dias_de_descanso = Math.max(0, gap - 1);
  out.segundo_partido_en_dos_noches = gap === 1;
  out.partidos_en_los_7_dias_previos = all.filter(g => {
    const d = daysBetween(g.date, refDate);
    return g.finished && ofTeam(g, id) && d >= 1 && d <= 7;
  }).length;
  return out;
}

/* ── Cuotas de la NBA (The Odds API) ───────────────────────────────────── */

// ¿El nombre de The Odds API ("Los Angeles Clippers") es este equipo? Se compara el apodo ("Clippers").
const nickHit = (t, name) => !!t.shortName && (" " + norm(name) + " ").includes(" " + norm(t.shortName) + " ");

// El partido de The Odds API que corresponde al de BALLDONTLIE: mismos equipos y misma hora (o mismo día).
function findNbaOddsEvent(events, next, t1, t2) {
  let best = null;
  for (const ev of events) {
    if (!ev || !ev.home_team || !ev.away_team) continue;
    const pair =
      (nickHit(t1, ev.home_team) && nickHit(t2, ev.away_team)) ||
      (nickHit(t2, ev.home_team) && nickHit(t1, ev.away_team));
    const ms = Date.parse(ev.commence_time);
    if (!pair || !Number.isFinite(ms)) continue;
    const diff = next.exact ? Math.abs(ms - next.ts) : Math.abs(daysBetween(etDate(ms), next.date)) * 86400000;
    if (diff > (next.exact ? 12 * 3600e3 : 86400000)) continue;
    if (!best || diff < best.diff) best = { ev, diff };
  }
  return best && best.ev;
}

// Cuotas por casa: "1" es t1 (el local) y "2" es t2 (el visitante).
function nbaOddsFromEvent(ev, t1, t2) {
  const found = {};
  for (const bm of ev.bookmakers || []) {
    const mk = (bm.markets || []).find(x => x && x.key === "h2h");
    if (!mk) continue;
    let p1 = null;
    let p2 = null;
    for (const oc of mk.outcomes || []) {
      const price = Number(oc && oc.price);
      if (!Number.isFinite(price) || price <= 1) continue;
      const a = nickHit(t1, oc.name);
      const b = nickHit(t2, oc.name);
      if (a && !b) p1 = price;
      else if (b && !a) p2 = price;
    }
    if (p1 && p2) found[bm.title || bm.key] = { "1": p1, "2": p2 };
  }
  return topBooks(found);
}

// Nunca lanza error: si no hay cuotas, el análisis sigue sin ellas y se explica por qué.
async function nbaOdds(next, t1, t2, nowMs) {
  const out = { cuotas: {}, avisos: [], notas: [] };
  if (!process.env.ODDS_API_KEY) {
    out.avisos.push("Sin cuotas: falta la variable ODDS_API_KEY en Vercel (se saca gratis en the-odds-api.com).");
    return out;
  }
  const dias = (next.ts - nowMs) / 86400000;
  if (dias > 7) {
    out.avisos.push("El partido es dentro de " + Math.ceil(dias) + " días: las casas publican las cuotas solo unos días antes.");
    return out;
  }
  let board;
  try {
    board = await oddsBoard(NBA_ODDS_KEY);
  } catch (e) {
    out.avisos.push("Sin cuotas. " + redactSecrets(e && e.message));
    return out;
  }
  const ev = findNbaOddsEvent(board.events, next, t1, t2);
  if (!ev) {
    out.avisos.push("The Odds API aún no publica cuotas para este partido (suelen aparecer pocos días antes).");
    return out;
  }
  out.cuotas = nbaOddsFromEvent(ev, t1, t2);
  if (!Object.keys(out.cuotas).length)
    out.avisos.push("The Odds API aún no tiene cuotas de ganador completas para este partido.");
  if (board.remaining !== null && board.remaining <= 50)
    out.notas.push("Te quedan " + board.remaining + " créditos de The Odds API este mes (500 gratis; se renuevan el día 1).");
  return out;
}

// Lo que la IA debe saber de los datos de la NBA (se suma a la nota de baloncesto).
const NBA_NOTE =
  "En la NBA el descanso y las bajas pesan mucho: si 'descanso_y_calendario' indica que un equipo juega la segunda noche " +
  "seguida o viene de muchos partidos en pocos días, tenlo en cuenta. Los datos gratuitos NO traen lesiones, alineaciones " +
  "ni estadísticas por jugador: avísalo en 'alertas', usa solo lo que el usuario escriba en 'contexto_del_usuario' y baja la confianza.";

/* ── Todo junto (misma forma de respuesta que loadFootballFD) ────────── */

async function loadNbaFree(cfg, { team1, team2 }) {
  const nowMs = Date.now();

  /* 1. Equipos */
  const found = await nbaResolveTeams(team1, team2);
  let t1 = found.t1;
  let t2 = found.t2;
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);
  const avisos = [...found.notes];

  /* 2. Partidos de los dos equipos en UNA consulta (últimos 40 días y próximos 14): el plan gratis solo deja
        5 consultas por minuto. De ahí salen los últimos 5 terminados, el descanso y el próximo partido. */
  const today = etDate(nowMs);
  const all = await bdlWindowGames([t1.id, t2.id], addDays(today, -NBA_DAYS_BACK), addDays(today, NBA_DAYS_AHEAD));
  let g1 = nbaLastFive(all, t1.id);
  let g2 = nbaLastFive(all, t2.id);
  const noRows = t => new AppError(
    "BALLDONTLIE no tiene partidos terminados de " + t.name + " en los últimos " + NBA_DAYS_BACK +
    " días (¿fuera de temporada, o la temporada aún no empieza?).",
    422
  );
  if (!g1.length) throw noRows(t1);
  if (!g2.length) throw noRows(t2);
  let s1 = aggregate(g1.map(g => nbaRow(g, t1.id)));
  let s2 = aggregate(g2.map(g => nbaRow(g, t2.id)));

  const few = [[t1, g1], [t2, g2]].filter(([, g]) => g.length < 5).map(([t, g]) => t.name + " (" + g.length + ")");
  if (few.length)
    avisos.push("Hay menos de 5 partidos terminados de " + few.join(" y ") + " en los últimos " + NBA_DAYS_BACK + " días: la muestra es muy pequeña.");

  /* 3. Próximo partido y cuotas (opcionales: si faltan, se avisa) */
  const next = nbaUpcoming(all, t1.id, t2.id, nowMs);
  let cuotas = {};
  const notas = [];
  if (!next) {
    avisos.push(
      "No hay un partido próximo programado entre ambos en los próximos " + NBA_DAYS_AHEAD +
      " días en BALLDONTLIE: el análisis usa solo la forma reciente y no incluye cuotas."
    );
  } else {
    // Las cuotas 1 / 2 pertenecen al local y visitante OFICIALES del partido.
    if (next.home.id === t2.id) {
      [t1, t2] = [t2, t1];
      [s1, s2] = [s2, s1];
      [g1, g2] = [g2, g1];
      avisos.push(
        "BALLDONTLIE lista a " + t1.name + " como local y a " + t2.name +
        " como visitante en este partido; se ordenaron así para que las cuotas 1 / 2 coincidan."
      );
    }
    const od = await nbaOdds(next, t1, t2, nowMs);
    cuotas = od.cuotas;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }

  avisos.push(
    "Sin lesiones ni alineaciones: los datos gratuitos no las incluyen y en la NBA una baja importante cambia el partido. " +
    "Si sabes de alguna, escríbela en «Contexto adicional» y vuelve a analizar."
  );

  const ref = next ? next.date : today;
  const comp = next && next.postseason ? "NBA (playoffs)" : next && next.cup ? "NBA Cup" : "NBA";
  return {
    t1, t2, s1, s2, avisos, notas, prediccion: null, cuotas, planLimited: false,
    cols: ["1", "2"],
    mercadoCuotas: "Ganador del partido (local / visitante)",
    when: !next ? { fecha: null, hora: null } : next.exact ? localDateTime(new Date(next.ts).toISOString()) : { fecha: next.date, hora: null },
    estadio: null,
    competicion: comp,
    liga: { nombre: comp, logo: null },
    payloadExtra: {
      descanso_y_calendario: {
        fecha_de_referencia: ref,
        nota: "Días contados con la fecha del Este de EE. UU. (ET), la que usa la NBA.",
        local: nbaRest(all, g1[0], t1.id, ref, !!next),
        visitante: nbaRest(all, g2[0], t2.id, ref, !!next)
      }
    }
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
      "las cuotas reales y, si viene en los datos, la predicción de la API. No inventes lesiones, noticias, estadísticas ni cuotas " +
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

// Mensaje con los datos reales y el esquema que la IA debe completar (igual para Claude y Gemini).
function buildUserMsg(cfg, payload, { cols, mercadoCuotas, hasOdds }) {
  const oddsLine = cfg.key === "futbol"
    ? "solo tenemos cuotas 1X2"
    : hasOdds ? "solo tenemos cuotas del mercado '" + mercadoCuotas + "'" : "no hay cuotas para este partido";

  return (
    "Analiza este partido con los datos reales y devuelve el JSON.\n\n" +
    "DATOS REALES:\n" + JSON.stringify(payload, null, 2) + "\n\n" +
    "Esquema a completar (" + oddsLine + "; en picks_alt pon 'cuota' solo si viene en los datos, si no null):\n" +
    JSON.stringify(schemaFor(cfg, cols), null, 2)
  );
}

// Saca el objeto JSON del texto de la IA. Si el modelo se quedó sin espacio (pensando + escribiendo),
// el JSON llega cortado o ni llega: en ese caso se dice con un mensaje propio.
function parseAnalysis(raw, cut, who) {
  const cutMsg =
    "La respuesta de " + who + " se cortó por longitud antes de terminar el análisis. " +
    "Intenta de nuevo; si se repite, avisa para ampliar el límite de longitud.";
  const s = raw.indexOf("{");
  const e = raw.lastIndexOf("}");
  if (s === -1 || e <= s)
    throw new AppError(cut ? cutMsg : who + " no devolvió el análisis en el formato esperado. Intenta de nuevo.", 502);
  try {
    return JSON.parse(raw.slice(s, e + 1));
  } catch {
    throw new AppError(cut ? cutMsg : who + " devolvió un análisis incompleto. Intenta de nuevo.", 502);
  }
}

// Devuelve { analisis, ia } (ia = modelo que respondió).
async function claudeAnalysis(cfg, userMsg, t0) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AppError("Falta la variable ANTHROPIC_API_KEY en Vercel.", 500);
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

  // Si la búsqueda de datos consumió casi todo el tiempo, se avisa en vez de dejar que Vercel corte.
  const left = () => TOTAL_BUDGET_MS - (Date.now() - t0);
  if (left() < 8000)
    throw new AppError("Las consultas de datos tardaron demasiado y no quedó tiempo para el análisis. Intenta de nuevo.", 504);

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
    res = await fetchWithTimeout(ANTHROPIC_URL, request, Math.max(8000, Math.min(40000, left())), "Claude");
    if (res.ok || ![429, 500, 502, 503, 529].includes(res.status)) break;
    if (left() < 20000) break; // no queda tiempo para reintentar
    await new Promise(r => setTimeout(r, 1500));
  }

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw anthropicError(res.status, body && body.error && body.error.message, model);
  }

  const data = await res.json();
  // La respuesta puede empezar con bloques de pensamiento: solo se lee el texto.
  const raw = (data.content || [])
    .filter(b => b.type === "text")
    .map(b => b.text)
    .join("")
    .trim();
  return { analisis: parseAnalysis(raw, data.stop_reason === "max_tokens", "Claude"), ia: model };
}

/* ── Gemini (plan gratis de Google AI Studio) ───────────────────────── */

const sleep = ms => new Promise(r => setTimeout(r, ms));

function geminiModels() {
  const list = String(process.env.GEMINI_MODEL || "")
    .split(",")
    .map(s => s.trim().replace(/^models\//, ""))
    .filter(m => /^[\w.-]+$/.test(m));
  return list.length ? list : GEMINI_DEFAULT_MODELS;
}

// 401 / 403, o un 400 por clave inválida: probar otro modelo no ayuda.
const geminiAuthFailure = (status, message) =>
  status === 401 || status === 403 || (status === 400 && /api key/i.test(message));

function geminiHttpError(model, status, message) {
  let hint = "";
  if (geminiAuthFailure(status, message))
    hint = "La GEMINI_API_KEY de Vercel no es válida o no tiene permiso. Crea otra en aistudio.google.com/apikey.";
  else if (status === 404)
    hint = 'El modelo "' + model + '" no está disponible. Cambia la variable GEMINI_MODEL en Vercel.';
  else if (status === 429)
    hint = "Llegaste al límite gratuito de Gemini (por minuto o por día). Espera un minuto y reintenta; " +
           "el límite diario se renueva a medianoche (hora de California).";
  else if (status >= 500)
    hint = "Gemini está saturado o con fallas. Reintenta en unos minutos.";
  return new AppError(
    "Gemini " + status + " (" + model + ")" + (message ? ": " + message : "") + (hint ? " → " + hint : ""),
    502
  );
}

// Una consulta a Gemini. La clave va en la cabecera, nunca en la dirección.
async function geminiOnce(model, key, system, userMsg, thinking, ms) {
  const generationConfig = { maxOutputTokens: MAX_OUTPUT_TOKENS, responseMimeType: "application/json" };
  if (thinking) generationConfig.thinkingConfig = { thinkingLevel: "low" };
  let res;
  try {
    res = await fetchWithTimeout(
      GEMINI_URL + model + ":generateContent",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: userMsg }] }],
          generationConfig
        })
      },
      ms,
      "Gemini (" + model + ")"
    );
  } catch (e) {
    // Si se pasa del tiempo no se corta todo: se avisa para que se pruebe el siguiente modelo.
    if (e && e.timedOut) return { ok: false, timedOut: true, status: 504, message: e.message };
    throw e;
  }
  if (res.ok) return { ok: true, data: await res.json().catch(() => null) };
  const body = await res.json().catch(() => null);
  const e = body && body.error;
  return { ok: false, status: res.status, message: String((e && e.message) || "").slice(0, 300) };
}

// Devuelve { analisis, ia } (ia = modelo que respondió).
async function geminiAnalysis(cfg, userMsg, t0) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AppError("Falta la variable GEMINI_API_KEY en Vercel.", 500);

  const left = () => TOTAL_BUDGET_MS - (Date.now() - t0);
  if (left() < 8000)
    throw new AppError("Las consultas de datos tardaron demasiado y no quedó tiempo para el análisis. Intenta de nuevo.", 504);

  const system = systemPrompt(cfg);
  const models = geminiModels();
  // Con otro modelo de respaldo por probar, el primero no se gasta todo el tiempo (25 s como máximo):
  // si Gemini se cuelga, aún queda margen para que el siguiente modelo conteste.
  const ms = i => {
    const last = i === models.length - 1;
    return Math.max(8000, Math.min(last ? 40000 : 25000, left() - (last ? 0 : 15000)));
  };
  let lastErr = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    if (i > 0 && left() < 10000) break;

    let thinking = true;
    let r = await geminiOnce(model, key, system, userMsg, thinking, ms(i));
    // Algunos modelos no aceptan el nivel de razonamiento: se repite sin ese campo.
    if (!r.ok && r.status === 400 && /think/i.test(r.message) && !/api key/i.test(r.message)) {
      thinking = false;
      r = await geminiOnce(model, key, system, userMsg, thinking, ms(i));
    }
    // Falla pasajera de Google: un reintento (no si ya se pasó del tiempo: ahí se pasa al siguiente modelo).
    if (!r.ok && !r.timedOut && r.status >= 500 && left() > 20000) {
      await sleep(1500);
      r = await geminiOnce(model, key, system, userMsg, thinking, ms(i));
    }

    if (!r.ok) {
      lastErr = r.timedOut ? new AppError(r.message, 504) : geminiHttpError(model, r.status, r.message);
      if (geminiAuthFailure(r.status, r.message)) break;
      continue; // se pasó del tiempo, 429 (cuota), 404, 5xx u otro 400: se prueba el siguiente modelo
    }

    const cand = r.data && Array.isArray(r.data.candidates) ? r.data.candidates[0] : null;
    const parts = cand && cand.content && Array.isArray(cand.content.parts) ? cand.content.parts : [];
    // Solo el texto de la respuesta (las partes marcadas como "thought" son razonamiento).
    const raw = parts
      .filter(p => p && !p.thought && typeof p.text === "string")
      .map(p => p.text)
      .join("")
      .trim();
    const reason = cand && cand.finishReason;
    const blocked =
      (r.data && r.data.promptFeedback && r.data.promptFeedback.blockReason) ||
      (!raw && reason && reason !== "STOP" && reason !== "MAX_TOKENS" ? reason : null);
    if (!raw && blocked) {
      lastErr = new AppError("Gemini no quiso responder (motivo: " + blocked + "). Cambia el contexto o intenta de nuevo.", 502);
      continue;
    }
    try {
      return { analisis: parseAnalysis(raw, reason === "MAX_TOKENS", "Gemini"), ia: model };
    } catch (e) {
      lastErr = e; // formato roto o cortado: el siguiente modelo puede hacerlo bien
    }
  }
  throw lastErr || new AppError("Gemini no respondió. Intenta de nuevo.", 502);
}

// IA que escribe el análisis: Gemini (gratis) si hay GEMINI_API_KEY; si no, Claude con ANTHROPIC_API_KEY.
// AI_PROVIDER=gemini o AI_PROVIDER=claude fuerza una de las dos cuando están las dos claves.
function aiProvider() {
  const pref = norm(process.env.AI_PROVIDER);
  const gem = !!process.env.GEMINI_API_KEY;
  const cla = !!process.env.ANTHROPIC_API_KEY;
  if (pref === "claude" || pref === "anthropic") return cla ? "claude" : null;
  if (pref === "gemini" || pref === "google") return gem ? "gemini" : null;
  return gem ? "gemini" : cla ? "claude" : null;
}

async function aiAnalysis(provider, cfg, payload, info, t0) {
  const userMsg = buildUserMsg(cfg, payload, info);
  return provider === "gemini" ? geminiAnalysis(cfg, userMsg, t0) : claudeAnalysis(cfg, userMsg, t0);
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

    // Se validan las claves ANTES de gastar consultas de las APIs de datos.
    // Fútbol: con FOOTBALL_DATA_TOKEN se usan los datos gratis de football-data.org.
    // Baloncesto: con BALLDONTLIE_API_KEY y liga NBA (o sin liga) se usan los datos gratis de BALLDONTLIE.
    const freeFootball = cfg.key === "futbol" && !!process.env.FOOTBALL_DATA_TOKEN;
    const freeNba = cfg.key === "baloncesto" && !!process.env.BALLDONTLIE_API_KEY && wantsNba(league);
    if (!freeFootball && !freeNba && !apiKeyFor(cfg))
      throw new AppError(
        cfg.key === "futbol"
          ? "Falta la variable FOOTBALL_DATA_TOKEN en Vercel (gratis en football-data.org), o FOOTBALL_API_KEY si usas API-Football (Settings → Environment Variables)."
          : cfg.key === "baloncesto"
            ? process.env.BALLDONTLIE_API_KEY
              ? "La versión gratis de baloncesto solo cubre la NBA. Para «" + league + "» hace falta FOOTBALL_API_KEY (API-Sports) en Vercel (Settings → Environment Variables)."
              : "Falta la variable BALLDONTLIE_API_KEY en Vercel (gratis en app.balldontlie.io) para analizar la NBA, o FOOTBALL_API_KEY si usas API-Sports (Settings → Environment Variables)."
            : "Falta la variable FOOTBALL_API_KEY en Vercel (Settings → Environment Variables).",
        500
      );
    const provider = aiProvider();
    if (!provider)
      throw new AppError(
        "Falta la variable GEMINI_API_KEY en Vercel (gratis en aistudio.google.com/apikey) o, si prefieres Claude, ANTHROPIC_API_KEY (Settings → Environment Variables).",
        500
      );

    /* 1-3. Datos reales: equipos, últimos 5, próximo partido, cuotas */
    const args = { team1, team2, league };
    let nbaFree = freeNba;
    let data;
    if (cfg.key === "futbol") {
      data = await (freeFootball ? loadFootballFD : loadFootball)(cfg, args);
    } else if (freeNba) {
      try {
        data = await loadNbaFree(cfg, args);
      } catch (e) {
        // Con una clave de API-Sports, un equipo que no es de la NBA (Euroliga, etc.) se busca ahí.
        if (!(e && e.notNba && apiKeyFor(cfg))) throw e;
        nbaFree = false;
        data = await loadOther(cfg, args);
      }
    } else {
      data = await loadOther(cfg, args);
    }
    const { t1, t2, s1, s2, avisos, prediccion, cuotas } = data;
    const hasOdds = Object.keys(cuotas).length > 0;
    const tz = process.env.APP_TIMEZONE || "America/Tegucigalpa";
    // Con los datos gratis de la NBA no hay lesiones: la IA recibe esa advertencia y un tope de confianza menor.
    const aiCfg = nbaFree ? { ...cfg, maxConf: 70, nota: cfg.nota + " " + NBA_NOTE } : cfg;

    /* 4. Análisis de Claude con datos reales */
    const payload = {
      partido: t1.name + " (local) vs " + t2.name + " (visitante)",
      competicion: data.competicion || league || "No especificada",
      fecha: data.when.fecha
        ? data.when.fecha + (data.when.hora ? " " + data.when.hora + " (" + tz + ")" : "")
        : "Sin partido próximo programado",
      estadio: data.estadio,
      mercado_de_interes: market,
      cuota_objetivo_del_usuario: cuota || null,
      contexto_del_usuario: ctx || null,
      local: compactTeam(aiCfg, t1.name, s1),
      visitante: compactTeam(aiCfg, t2.name, s2)
    };
    if (cfg.key === "futbol") {
      if (!freeFootball) payload.prediccion_api_football = prediccion;
      payload.cuotas_1X2_por_casa = hasOdds ? cuotas : null;
    } else {
      payload.mercado_de_las_cuotas = hasOdds ? data.mercadoCuotas : null;
      payload.cuotas_por_casa = hasOdds ? cuotas : null;
    }
    if (data.payloadExtra) Object.assign(payload, data.payloadExtra);
    payload.avisos_de_datos = avisos;

    const ai = await aiAnalysis(
      provider, aiCfg, payload, { cols: data.cols, mercadoCuotas: data.mercadoCuotas, hasOdds }, t0
    );
    const analisis = ai.analisis;

    /* 5. Normalizar lo que devuelve Claude (no se confía en su formato) */
    const rawConf = parseFloat(String(analisis.confianza).replace(",", "."));
    let conf = Number.isFinite(rawConf) ? Math.max(0, Math.min(100, Math.round(rawConf))) : 50;
    // Con un plan de la API que no trae la temporada actual, el análisis usa partidos viejos:
    // nunca puede salir como una recomendación segura, diga lo que diga el modelo.
    if (data.planLimited) conf = Math.min(conf, PLAN_LIMITED_MAX_CONF);
    analisis.confianza = conf;
    analisis.nivel = conf >= 70 ? "strong" : conf >= 55 ? "medium" : "risky";
    analisis.pick = analisis.pick || "Sin pick claro";
    analisis.alertas = [...avisos, ...(data.notas || []), ...(Array.isArray(analisis.alertas) ? analisis.alertas : []).map(String)];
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
      analisis,
      meta: {
        datos: freeFootball ? "football-data.org + The Odds API" : nbaFree ? "BALLDONTLIE + The Odds API" : "API-Sports",
        ia: ai.ia
      }
    });
  } catch (err) {
    console.error("[analyze]", redactSecrets(err && err.message));
    const status = err instanceof AppError ? err.status : 500;
    const msg = redactSecrets(err instanceof AppError ? err.message : "Error interno: " + (err && err.message));
    return res.status(status).json({ error: msg });
  }
}
