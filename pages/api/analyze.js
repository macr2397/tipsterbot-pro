// pages/api/analyze.js
// ─────────────────────────────────────────────────────────────────────
// Backend seguro de TipsterBot Pro.
//   1. Busca los dos equipos y sus últimos 5 partidos.
//        • Fútbol GRATIS  → football-data.org (variable FOOTBALL_DATA_TOKEN)
//        • NBA GRATIS     → BALLDONTLIE (variable BALLDONTLIE_API_KEY)
//        • NFL GRATIS     → BALLDONTLIE NFL (la misma variable BALLDONTLIE_API_KEY)
//        • NHL y MLB GRATIS → APIs oficiales abiertas de la NHL y la MLB (no piden clave)
//        • Fútbol / otros → API-Sports (API-Football, API-Basketball, API-Hockey, API-Baseball)
//   2. Si hay un partido próximo entre ambos, trae las cuotas
//        • The Odds API (gratis, variable ODDS_API_KEY, opcional) o API-Sports.
//   3. Le pasa esos datos reales a una IA para que escriba el análisis
//        • Gemini (gratis, variable GEMINI_API_KEY) o Claude (ANTHROPIC_API_KEY).
// Las API keys viven solo aquí (variables de entorno de Vercel).
// ─────────────────────────────────────────────────────────────────────

// bodyParser: con capturas de pantalla la consulta pesa hasta ~4 MB (Next.js solo acepta 1 MB si no se indica).
// Vercel rechaza por su cuenta lo que pase de 4,5 MB; la app deja las capturas por debajo de este tope.
export const config = { maxDuration: 180, api: { bodyParser: { sizeLimit: "4mb" } } };

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
// Se puede cambiar sin tocar código: variable ANTHROPIC_MODEL en Vercel.
const DEFAULT_MODEL = "claude-sonnet-5-5";
// Los modelos 5.5 "piensan" antes de responder (viene activado por defecto) y esos tokens
// cuentan dentro de max_tokens. Con 2000 la respuesta podía cortarse a medias.
// Es solo un tope: se paga únicamente lo que el modelo realmente genera.
const MAX_OUTPUT_TOKENS = 8000;
// Vercel corta la función a los 180 s (maxDuration arriba; requiere el plan Pro). Este presupuesto cubre el análisis
// principal y la revisión de otros mercados (cuando la confianza queda por debajo de 60 %). Se dejan 4 s para contestar.
const TOTAL_BUDGET_MS = 176000;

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
  },
  // Fútbol americano (NFL). Solo con los datos gratis de BALLDONTLIE: no hay API-Sports de respaldo para este deporte.
  americano: {
    key: "americano", nombre: "fútbol americano (NFL)", provider: "BALLDONTLIE",
    unidad: "Puntos", unidadKey: "puntos", sinEmpates: true,
    mercadoDefault: "Ganador del partido",
    ejemplos: '"Kansas City Chiefs", "Philadelphia Eagles"',
    maxConf: 65,
    nota:
      "En la NFL se juega un solo partido por semana (17 en toda la temporada), así que cada resultado pesa mucho y hay muchísima varianza: " +
      "un solo partido malo o una derrota por un gol de campo cambian la lectura. Los puntos llegan en bloques de 3 (gol de campo) y 7 " +
      "(touchdown con punto extra), y por eso importan mucho los márgenes de 3 y de 7 en el hándicap. Los empates existen pero son rarísimos. " +
      "La ventaja de local existe, pero es pequeña. Lo que más mueve un partido (el mariscal de campo titular y las lesiones) NO viene en los datos.",
    altEjemplo: "Más de 44.5 puntos totales"
  }
};

const SPORT_NAMES = {
  "futbol": "futbol", "soccer": "futbol",
  "baloncesto": "baloncesto", "basquetbol": "baloncesto", "basquet": "baloncesto",
  "basket": "baloncesto", "basketball": "baloncesto",
  "beisbol": "beisbol", "baseball": "beisbol",
  "hockey": "hockey", "hockey sobre hielo": "hockey", "ice hockey": "hockey",
  "americano": "americano", "futbol americano": "americano", "football americano": "americano",
  "american football": "americano", "nfl": "americano"
};

// Sin deporte (llamadas antiguas) se asume fútbol. null = deporte todavía no disponible.
function resolveSport(raw) {
  const n = norm(raw);
  if (!n) return SPORTS.futbol;
  return SPORTS[SPORT_NAMES[n]] || null;
}

/* ══ MERCADOS ══════════════════════════════════════════════════════════════
   Cada deporte tiene su lista de mercados (la misma que se ve en la pantalla). De cada mercado se sabe cómo
   se liquida, qué estadística de los últimos 5 partidos le sirve y qué mercado de The Odds API trae sus cuotas.

   Los mercados que hoy no tienen datos gratuitos (córners, tarjetas, fueras de juego, remates, props de jugadores)
   ya están listos: en cuanto una API de pago llene estos campos OPCIONALES, el análisis los usa solo.
     • En cada partido reciente de un equipo (las filas de «ultimos5»):
         h1   = { f, c }   anotado y recibido en la 1ª mitad (fútbol: goles; baloncesto: puntos)
         reg3 = "W"|"D"|"L"  resultado a los 60 minutos (hockey)
         ext  = { corners_f, corners_c, tarjetas_f, tarjetas_c, fueras_f, fueras_c, remates_f, remates_c }  (fútbol)
     • En lo que devuelve cada loader: jugador = { valores: [ ... ] } con la estadística del jugador elegido en sus
       últimos partidos (más reciente primero), para los mercados de jugador.                                         */

const num = v => (typeof v === "number" && Number.isFinite(v) ? v : null);
const round1 = n => Math.round(n * 10) / 10;
const halfLine = n => Math.floor(n) + 0.5; // la línea "x.5" más cercana
const signed = n => (n > 0 ? "+" + n : String(n));
const MIN_ROWS = 3; // con menos partidos con el dato no hay estadística que valga
const NO_DATA_MAX_CONF = 40; // tope de confianza si el mercado no tiene datos
const PARTIAL_DATA_MAX_CONF = 60; // tope si los datos son incompletos

const OU = ["MAS", "MENOS"];

const FALTA_EXTRA_FUTBOL =
  "Las fuentes gratuitas no traen córners, tarjetas, fueras de juego ni remates de estos partidos recientes " +
  "(en la Premier, la Eredivisie, la Primeira Liga y el Championship salen de football-data.co.uk, solo si cruzan con el partido): no hay estadísticas propias de este mercado.";
const FALTA_JUGADOR =
  "Las fuentes gratuitas no incluyen estadísticas por jugador (ni alineaciones ni si va a jugar): no hay forma de medir su rendimiento reciente.";

// Estadística de un mercado: cómo se lee de cada partido reciente (a favor / en contra). null = ese partido no trae el dato.
const rowF = r => num(r.gf);
const rowC = r => num(r.gc);
const h1F = r => (r.h1 ? num(r.h1.f) : null);
const h1C = r => (r.h1 ? num(r.h1.c) : null);
const extOf = k => r => (r.ext ? num(r.ext[k]) : null);
// Hockey: el marcador oficial suma el gol de los penales al ganador (3-2 en penales = 2-2 en goles), pero en el total no cuenta.
const noPenF = r => (num(r.gf) === null ? null : num(r.gf) - (r.pen === "W" ? 1 : 0));
const noPenC = r => (num(r.gc) === null ? null : num(r.gc) - (r.pen === "L" ? 1 : 0));
const STAT_DEFS = {
  goles:     { nombre: "goles", f: rowF, c: rowC },
  goles_hockey: { nombre: "goles", f: noPenF, c: noPenC },
  goles_1t:  { nombre: "goles del primer tiempo", f: h1F, c: h1C, falta: "No llegó el marcador del primer tiempo de los partidos recientes (la fuente gratuita no lo trae)." },
  corners:   { nombre: "córners", f: extOf("corners_f"), c: extOf("corners_c"), falta: FALTA_EXTRA_FUTBOL },
  tarjetas:  { nombre: "tarjetas", f: extOf("tarjetas_f"), c: extOf("tarjetas_c"), falta: FALTA_EXTRA_FUTBOL },
  fueras:    { nombre: "fueras de juego", f: extOf("fueras_f"), c: extOf("fueras_c"), falta: FALTA_EXTRA_FUTBOL },
  remates:   { nombre: "remates a puerta", f: extOf("remates_f"), c: extOf("remates_c"), falta: FALTA_EXTRA_FUTBOL },
  puntos:    { nombre: "puntos", f: rowF, c: rowC },
  puntos_1t: { nombre: "puntos de la primera mitad", f: h1F, c: h1C, falta: "No llegaron los puntos por cuarto de los partidos recientes (la fuente gratuita no los trae o vienen vacíos)." },
  carreras:  { nombre: "carreras", f: rowF, c: rowC }
};

const KIND_ES = {
  winner2: "ganador del partido", winner3: "resultado 1X2", winner_h1: "ganador de la primera mitad",
  total: "total (más / menos)", handicap: "hándicap", btts: "ambos equipos marcan",
  dc: "doble oportunidad", prop: "jugador (más / menos)"
};

/* ── Lista de mercados por deporte (los textos de «label» son los mismos de la pantalla) ── */

const MARKETS = {
  futbol: [
    {
      id: "1x2", label: "1X2 (Resultado)", kind: "winner3", cols: ["1", "X", "2"],
      odds: { src: "board", key: "h2h" }, aliases: ["resultado", "ganador del partido"],
      rules: "Resultado a los 90 minutos más el descuento (no cuenta la prórroga ni los penales): 1 = gana el local, X = empate, 2 = gana el visitante.",
      pick: "Victoria del local (1)", alt: "Doble oportunidad 1X"
    },
    {
      id: "goles", label: "Total de goles (Over/Under)", kind: "total", stat: "goles", cands: [1.5, 2.5, 3.5], defLine: 2.5, cols: OU,
      odds: { src: "board", key: "totals" }, aliases: ["total de goles"], aliasLine: { "over under 2 5": 2.5, "over under 3 5": 3.5 },
      rules: "Suma de los goles de los dos equipos en los 90 minutos más el descuento (no cuenta la prórroga ni los penales). La línea más usada es 2.5.",
      pick: "Más de 2.5 goles", alt: "Menos de 3.5 goles"
    },
    {
      id: "dc", label: "Doble oportunidad", kind: "dc", cols: ["1X", "12", "X2"],
      odds: { src: "event", key: "double_chance" }, aliases: [],
      rules: "Dos de los tres resultados a los 90 minutos más el descuento: 1X = gana o empata el local, 12 = gana cualquiera de los dos (no hay empate), X2 = gana o empata el visitante.",
      pick: "Doble oportunidad X2 (visitante o empate)", alt: "Menos de 3.5 goles"
    },
    {
      id: "btts", label: "BTTS (Ambos marcan)", kind: "btts", cols: ["SI", "NO"],
      odds: { src: "event", key: "btts" }, aliases: ["btts"],
      rules: "Sí = los dos equipos marcan al menos un gol en los 90 minutos más el descuento; No = al menos uno se queda en cero.",
      pick: "Ambos equipos marcan: Sí", alt: "Más de 2.5 goles"
    },
    {
      id: "corners", label: "Total de córners", kind: "total", stat: "corners", cands: [8.5, 9.5, 10.5], defLine: 9.5, cols: OU,
      odds: { src: "event", key: "alternate_totals_corners" }, aliases: [],
      rules: "Córners (tiros de esquina) de los dos equipos sumados en el tiempo reglamentario. La línea más usada va de 8.5 a 10.5.",
      pick: "Más de 9.5 córners", alt: "Menos de 10.5 córners"
    },
    {
      id: "handicap", label: "Hándicap", kind: "handicap", stat: "goles", cols: ["1", "2"],
      odds: { src: "board", key: "spreads" }, aliases: ["handicap asiatico", "handicap"],
      rules: "Se le suma o resta una ventaja de goles a un equipo y se compara con el resultado a los 90 minutos. La «línea» es la del local: -1.5 significa que el local da 1.5 goles y +1.5 que los recibe; el visitante tiene la línea contraria. En líneas de cuarto (0.25 o 0.75) la apuesta puede ganarse o perderse a medias.",
      pick: "Local -1.5 (hándicap)", alt: "Visitante +1.5 (hándicap)"
    },
    {
      id: "tarjetas", label: "Total de tarjetas", kind: "total", stat: "tarjetas", cands: [3.5, 4.5, 5.5], defLine: 4.5, cols: OU,
      odds: { src: "event", key: "alternate_totals_cards" }, aliases: [],
      rules: "Tarjetas de los dos equipos sumadas. Muchas casas cuentan amarilla = 1 y roja = 2, pero cada casa lo define: confírmalo en la tuya. La línea más usada va de 3.5 a 5.5.",
      pick: "Más de 4.5 tarjetas", alt: "Menos de 5.5 tarjetas"
    },
    {
      id: "goles1t", label: "Total de goles 1er tiempo", kind: "total", stat: "goles_1t", cands: [0.5, 1.5, 2.5], defLine: 1.5, cols: OU,
      odds: { src: "event", key: "totals_h1" }, aliases: [],
      rules: "Goles de los dos equipos en el primer tiempo (45 minutos más el descuento). Las líneas más usadas son 0.5 y 1.5.",
      pick: "Más de 0.5 goles en el primer tiempo", alt: "Menos de 1.5 goles en el primer tiempo"
    },
    {
      id: "fueras", label: "Total de fueras de juego", kind: "total", stat: "fueras", cands: [2.5, 3.5, 4.5], defLine: 3.5, cols: OU,
      odds: null, noOdds: "The Odds API no ofrece este mercado", aliases: [],
      rules: "Fueras de juego (offsides) de los dos equipos sumados. Lo cuenta la fuente oficial de datos de cada casa. La línea más usada va de 3.5 a 5.5.",
      pick: "Más de 3.5 fueras de juego", alt: "Menos de 4.5 fueras de juego"
    },
    {
      id: "remates", label: "Total de remates a puerta", kind: "total", stat: "remates", cands: [7.5, 8.5, 9.5], defLine: 8.5, cols: OU,
      odds: null, noOdds: "The Odds API solo trae los remates a puerta de cada jugador, no el total del partido", aliases: [],
      rules: "Remates a puerta (tiros al arco) de los dos equipos sumados. La línea más usada va de 7.5 a 10.5.",
      pick: "Más de 8.5 remates a puerta", alt: "Menos de 9.5 remates a puerta"
    }
  ],
  baloncesto: [
    {
      id: "ganador", label: "Ganador del partido", kind: "winner2", cols: ["1", "2"],
      odds: { src: "board", key: "h2h" }, aliases: [],
      rules: "Quién gana el partido; cuenta la prórroga si la hay (no hay empates).",
      pick: "Gana el local (1)", alt: "Más de 220.5 puntos totales"
    },
    {
      id: "handicap", label: "Hándicap (spread)", kind: "handicap", stat: "puntos", cols: ["1", "2"],
      odds: { src: "board", key: "spreads" }, aliases: ["handicap", "spread", "handicap spread"],
      rules: "Spread: al favorito se le restan puntos y al otro se le suman, y se compara con el resultado final, prórroga incluida. La «línea» es la del local: -5.5 significa que el local da 5.5 puntos (para ganar la apuesta tiene que ganar por 6 o más) y +5.5 que los recibe; el visitante tiene la línea contraria. En la NBA las líneas suelen ir de 1 a 15 puntos y la ventaja de local suele valer unos 2 a 3 puntos.",
      pick: "Local -5.5 (spread)", alt: "Visitante +5.5 (spread)"
    },
    {
      id: "puntos", label: "Total de puntos (Over/Under)", kind: "total", stat: "puntos", autoStep: 5, cols: OU,
      odds: { src: "board", key: "totals" }, aliases: ["total de puntos"],
      rules: "Puntos de los dos equipos sumados, prórroga incluida (la gran mayoría de las casas). En la NBA la línea suele estar entre 210 y 240.",
      pick: "Más de 224.5 puntos totales", alt: "Menos de 229.5 puntos totales"
    },
    {
      id: "ganador1h", label: "Ganador 1ra mitad", kind: "winner_h1", stat: "puntos_1t", cols: ["1", "2"],
      odds: { src: "event", key: "h2h_h1", props: true }, aliases: [],
      rules: "Quién va ganando al terminar el 2.º cuarto (los dos primeros cuartos; la prórroga no cuenta). Puede haber empate: según la casa se devuelve la apuesta o hay una tercera opción.",
      pick: "Gana el local en la primera mitad (1)", alt: "Más de 110.5 puntos en la primera mitad"
    },
    {
      id: "puntos1h", label: "Total de puntos 1ra mitad", kind: "total", stat: "puntos_1t", autoStep: 3, cols: OU,
      odds: { src: "event", key: "totals_h1", props: true }, aliases: [],
      rules: "Puntos de los dos equipos sumados en los dos primeros cuartos (la prórroga no cuenta).",
      pick: "Más de 112.5 puntos en la primera mitad", alt: "Menos de 115.5 puntos en la primera mitad"
    },
    {
      id: "p_puntos", label: "Jugador: Puntos", kind: "prop", stat: "puntos", pname: "puntos", cols: OU,
      odds: { src: "event", key: "player_points", props: true }, aliases: [],
      rules: "Puntos del jugador en el partido (prórroga incluida). Si el jugador no juega, la mayoría de las casas anulan la apuesta.",
      pick: "Jugador más de 24.5 puntos", alt: "Jugador menos de 27.5 puntos"
    },
    {
      id: "p_rebotes", label: "Jugador: Rebotes", kind: "prop", stat: "rebotes", pname: "rebotes", cols: OU,
      odds: { src: "event", key: "player_rebounds", props: true }, aliases: [],
      rules: "Rebotes (ofensivos + defensivos) del jugador en el partido (prórroga incluida). Si no juega, la mayoría de las casas anulan la apuesta.",
      pick: "Jugador más de 8.5 rebotes", alt: "Jugador menos de 10.5 rebotes"
    },
    {
      id: "p_bloqueos", label: "Jugador: Bloqueos", kind: "prop", stat: "bloqueos", pname: "bloqueos", cols: OU,
      odds: { src: "event", key: "player_blocks", props: true }, aliases: [],
      rules: "Bloqueos (tapones) del jugador en el partido (prórroga incluida). Si no juega, la mayoría de las casas anulan la apuesta.",
      pick: "Jugador más de 1.5 bloqueos", alt: "Jugador menos de 2.5 bloqueos"
    }
  ],
  beisbol: [
    {
      id: "ganador", label: "Ganador del partido", kind: "winner2", cols: ["1", "2"],
      odds: { src: "board", key: "h2h" }, aliases: [],
      rules: "Quién gana el partido; incluye las entradas extra (extra innings) si las hay. No hay empates.",
      pick: "Gana el local (1)", alt: "Más de 8.5 carreras totales"
    },
    {
      id: "carreras", label: "Total de carreras (Over/Under)", kind: "total", stat: "carreras", autoStep: 1, cols: OU,
      odds: { src: "board", key: "totals" }, aliases: ["total de carreras"],
      rules: "Carreras de los dos equipos sumadas; incluye las entradas extra (extra innings). La línea más usada va de 7.5 a 9.5.",
      pick: "Más de 8.5 carreras", alt: "Menos de 9.5 carreras"
    },
    {
      id: "handicap", label: "Handicap (run line)", kind: "handicap", stat: "carreras", cols: ["1", "2"],
      odds: { src: "board", key: "spreads" }, aliases: ["run line handicap"],
      rules: "Run line: lo normal es ±1.5 carreras (el favorito da 1.5); incluye las entradas extra. La «línea» es la del local: -1.5 significa que el local da 1.5 carreras; el visitante tiene la línea contraria.",
      pick: "Local -1.5 (run line)", alt: "Visitante +1.5 (run line)"
    },
    {
      id: "p_hits", label: "Jugador: Hits", kind: "prop", stat: "hits", pname: "hits", cols: OU,
      odds: { src: "event", key: "batter_hits", props: true }, aliases: [],
      rules: "Hits del bateador en el partido (extra innings incluidas). Si el bateador no juega, la mayoría de las casas anulan la apuesta. Línea habitual: 0.5 o 1.5.",
      pick: "Bateador más de 0.5 hits", alt: "Bateador más de 1.5 hits"
    },
    {
      id: "p_hr", label: "Jugador: Home runs", kind: "prop", stat: "home_runs", pname: "home runs", cols: OU,
      odds: { src: "event", key: "batter_home_runs", props: true }, aliases: [],
      rules: "Home runs (jonrones) del bateador en el partido (extra innings incluidas). Si no juega, la mayoría de las casas anulan la apuesta. Línea habitual: 0.5.",
      pick: "Bateador más de 0.5 home runs", alt: "Bateador menos de 0.5 home runs"
    },
    {
      id: "p_bases", label: "Jugador: Bases totales", kind: "prop", stat: "bases", pname: "bases totales", cols: OU,
      odds: { src: "event", key: "batter_total_bases", props: true }, aliases: [],
      rules: "Bases totales del bateador: sencillo = 1, doble = 2, triple = 3, jonrón = 4 (extra innings incluidas). Si no juega, la mayoría de las casas anulan la apuesta. Línea habitual: 1.5.",
      pick: "Bateador más de 1.5 bases totales", alt: "Bateador menos de 2.5 bases totales"
    },
    {
      id: "p_ponches", label: "Pitcher abridor: Ponches", kind: "prop", stat: "ponches", pname: "ponches del pitcher abridor", cols: OU, pitcher: true,
      odds: { src: "event", key: "pitcher_strikeouts", props: true }, aliases: [],
      rules: "Ponches (strikeouts) del pitcher abridor. Si el pitcher no abre el partido, la mayoría de las casas anulan la apuesta. Línea habitual: 4.5 a 8.5.",
      pick: "Pitcher más de 5.5 ponches", alt: "Pitcher menos de 6.5 ponches"
    }
  ],
  hockey: [
    {
      id: "ganador", label: "Ganador del partido (incl. prórroga y penales)", kind: "winner2", cols: ["1", "2"],
      odds: { src: "board", key: "h2h" }, aliases: ["ganador del partido"],
      rules: "Quién gana el partido incluyendo la prórroga y los penales (no hay empates).",
      pick: "Gana el local (1)", alt: "Más de 5.5 goles totales"
    },
    {
      id: "handicap", label: "Handicap (puck line)", kind: "handicap", stat: "goles", cols: ["1", "2"], defLine: -1.5,
      odds: { src: "board", key: "spreads" }, aliases: ["puck line handicap"],
      rules: "Puck line: lo normal es ±1.5 goles (el favorito da 1.5). Lo habitual es que cuente el resultado final incluida la prórroga, de modo que una victoria en penales es por 1 gol (confírmalo en tu casa). La «línea» es la del local: -1.5 significa que el local da 1.5 goles; el visitante tiene la línea contraria.",
      pick: "Local -1.5 (puck line)", alt: "Visitante +1.5 (puck line)"
    },
    {
      id: "goles", label: "Total de goles (Over/Under)", kind: "total", stat: "goles_hockey", autoStep: 1, defLine: 5.5, cols: OU,
      odds: { src: "board", key: "totals" }, aliases: ["total de goles"],
      rules: "Goles de los dos equipos sumados. Lo habitual es que cuente la prórroga pero no los penales (confírmalo en tu casa). La línea más usada es 5.5 o 6.5.",
      pick: "Más de 5.5 goles", alt: "Menos de 6.5 goles"
    },
    {
      id: "dc", label: "Doble oportunidad (60 min)", kind: "dc", ref3: true, stat: "goles", cols: ["1X", "12", "X2"],
      odds: { src: "event", key: "h2h_3_way", props: true }, aliases: ["1x2 tiempo reglamentario"],
      rules: "Sobre el resultado a los 60 minutos reglamentarios, sin prórroga ni penales (un partido que llega a prórroga cuenta como EMPATE): 1X = gana o empata el local, 12 = gana cualquiera en los 60 minutos, X2 = gana o empata el visitante. Las casas ofrecen el 1X2 a 60 minutos; la doble oportunidad se calcula sumando dos de sus tres resultados.",
      pick: "Doble oportunidad 1X (local o empate a 60 min)", alt: "Más de 5.5 goles"
    },
    {
      id: "p_remates", label: "Jugador: Remates a puerta", kind: "prop", stat: "remates_jugador", pname: "remates a puerta", cols: OU,
      odds: { src: "event", key: "player_shots_on_goal", props: true }, aliases: [],
      rules: "Remates a puerta (shots on goal) del jugador en el partido; si no juega, la mayoría de las casas anulan la apuesta. Línea habitual: 1.5 a 3.5.",
      pick: "Jugador más de 2.5 remates a puerta", alt: "Jugador menos de 3.5 remates a puerta"
    },
    {
      id: "p_goles", label: "Jugador: Goles", kind: "prop", stat: "goles_jugador", pname: "goles", cols: OU,
      odds: { src: "event", key: "player_goals", props: true }, aliases: [],
      rules: "Goles del jugador en el partido (la línea 0.5 equivale a «marca al menos un gol»); si no juega, la mayoría de las casas anulan la apuesta.",
      pick: "Jugador más de 0.5 goles", alt: "Jugador más de 2.5 remates a puerta"
    },
    {
      id: "p_puntos", label: "Jugador: Puntos", kind: "prop", stat: "puntos_jugador", pname: "puntos (goles + asistencias)", cols: OU,
      odds: { src: "event", key: "player_points", props: true }, aliases: [],
      rules: "Puntos del jugador = goles + asistencias; si no juega, la mayoría de las casas anulan la apuesta. Línea habitual: 0.5 o 1.5.",
      pick: "Jugador más de 0.5 puntos", alt: "Jugador más de 1.5 puntos"
    }
  ],
  americano: [
    {
      id: "ganador", label: "Ganador del partido", kind: "winner2", cols: ["1", "2"],
      odds: { src: "board", key: "h2h" }, aliases: [],
      rules: "Quién gana el partido; cuenta la prórroga si la hay. Si el partido terminara empatado (es rarísimo: pasa si siguen igualados al acabar la prórroga), la mayoría de las casas devuelven la apuesta.",
      pick: "Gana el local (1)", alt: "Más de 44.5 puntos totales"
    },
    {
      id: "handicap", label: "Hándicap (spread)", kind: "handicap", stat: "puntos", cols: ["1", "2"],
      odds: { src: "board", key: "spreads" }, aliases: ["handicap", "spread", "handicap spread"],
      rules: "Spread: al favorito se le restan puntos y al otro se le suman, prórroga incluida. La «línea» es la del local: -3.5 significa que el local da 3.5 puntos (para ganar la apuesta tiene que ganar por 4 o más) y +3.5 que los recibe; el visitante tiene la línea contraria. Los márgenes más importantes son 3 (gol de campo) y 7 (touchdown).",
      pick: "Local -3.5 (spread)", alt: "Visitante +3.5 (spread)"
    },
    {
      id: "puntos", label: "Total de puntos (Over/Under)", kind: "total", stat: "puntos", autoStep: 3, cols: OU,
      odds: { src: "board", key: "totals" }, aliases: ["total de puntos"],
      rules: "Puntos de los dos equipos sumados, prórroga incluida. En la NFL la línea suele estar entre 38 y 55.",
      pick: "Más de 44.5 puntos totales", alt: "Menos de 47.5 puntos totales"
    },
    {
      id: "puntos_local", label: "Total de puntos del local (Over/Under)", kind: "total", team: "home", stat: "puntos", autoStep: 3, cols: OU,
      odds: { src: "event", key: "team_totals", props: true }, aliases: [],
      rules: "Puntos que anota SOLO el equipo local, prórroga incluida (no se suman los del rival). En la NFL la línea de un equipo suele estar entre 16 y 32.",
      pick: "Local más de 23.5 puntos", alt: "Local menos de 26.5 puntos"
    },
    {
      id: "puntos_visit", label: "Total de puntos del visitante (Over/Under)", kind: "total", team: "away", stat: "puntos", autoStep: 3, cols: OU,
      odds: { src: "event", key: "team_totals", props: true }, aliases: [],
      rules: "Puntos que anota SOLO el equipo visitante, prórroga incluida (no se suman los del rival). En la NFL la línea de un equipo suele estar entre 16 y 32.",
      pick: "Visitante más de 20.5 puntos", alt: "Visitante menos de 23.5 puntos"
    }
  ]
};

// El mercado que eligió el usuario (el texto exacto de la pantalla o un nombre antiguo). Sin texto = el primero del deporte.
// null = nombre desconocido: el análisis sigue como antes, solo con ese texto.
function resolveMarket(cfg, raw) {
  const list = MARKETS[cfg.key] || [];
  const n = norm(raw);
  if (!n) return list[0] || null;
  for (const mk of list) {
    if (norm(mk.label) === n || (mk.aliases || []).some(a => norm(a) === n)) return mk;
    if (mk.aliasLine && mk.aliasLine[n] != null) return { ...mk, forcedLine: mk.aliasLine[n] };
  }
  return null;
}

// "2,5" → 2.5, "−1.5" → -1.5, "+1" → 1. Vacío = null; si no es un número válido = NaN.
function parseLine(raw) {
  const t = String(raw == null ? "" : raw).trim().replace(/[−–—]/g, "-").replace(",", ".").replace(/\s+/g, "");
  if (!t) return null;
  if (!/^[+-]?\d{1,3}(\.\d{1,2})?$/.test(t)) return NaN;
  return Number(t);
}

/* ── Estadísticas del mercado, calculadas SOLO con los últimos 5 partidos ───────────────────────────── */

// [{ f, c }] de los partidos que traen el dato (el orden es el de la lista: el más reciente primero).
function seriesOf(rows, def) {
  const out = [];
  for (const r of rows) {
    const f = def.f(r);
    const c = def.c(r);
    if (f !== null && c !== null) out.push({ f, c });
  }
  return out;
}
const avgOf = (items, k) => (items.length ? items.reduce((s, x) => s + x[k], 0) / items.length : null);
const outOf = (k, n) => k + " de " + n;

// Para totales: contra las líneas dadas, cuántos partidos superaron / igualaron la línea.
function overCounts(totals, lines) {
  const n = totals.length;
  const o = {};
  for (const L of lines) {
    const more = totals.filter(v => v > L).length;
    if (Number.isInteger(L)) {
      const eq = totals.filter(v => v === L).length;
      o[String(L)] = "más " + more + ", igual " + eq + ", menos " + (n - more - eq) + " (de " + n + ")";
    } else {
      o[String(L)] = "más " + outOf(more, n);
    }
  }
  return o;
}

function lineSet(mk, line, proj) {
  let set = [];
  if (Array.isArray(mk.cands)) set = mk.cands.slice();
  else if (mk.autoStep && proj != null) {
    const c = halfLine(proj);
    set = [c - mk.autoStep, c, c + mk.autoStep];
  }
  if (line != null) set.push(line);
  return [...new Set(set)].filter(L => L > 0).sort((a, b) => a - b);
}

function statTotal(mk, rows1, rows2, line) {
  const def = STAT_DEFS[mk.stat];
  if (!def) return { datos: "sin_datos", nota: FALTA_JUGADOR, est: null };
  const s1 = seriesOf(rows1, def);
  const s2 = seriesOf(rows2, def);
  if (Math.min(s1.length, s2.length) < MIN_ROWS) return { datos: "sin_datos", nota: def.falta || "No hay datos de este mercado.", est: null };
  const proj = (avgOf(s1, "f") + avgOf(s2, "c") + avgOf(s2, "f") + avgOf(s1, "c")) / 2;
  const lines = lineSet(mk, line, proj);
  const blk = items => {
    const t = items.map(x => x.f + x.c);
    return {
      partidos_con_dato: items.length,
      total_por_partido_mas_reciente_primero: t,
      promedio_total: round1(t.reduce((a, b) => a + b, 0) / t.length),
      promedio_a_favor: round1(avgOf(items, "f")),
      promedio_en_contra: round1(avgOf(items, "c")),
      partidos_con_mas_de: overCounts(t, lines)
    };
  };
  const full = Math.min(s1.length, s2.length) >= Math.min(rows1.length, rows2.length);
  return {
    datos: full ? "completos" : "parciales",
    nota: full ? null : "Algunos de los últimos partidos no traen este dato (" + def.nombre + "): la muestra es más pequeña.",
    proj: round1(proj),
    est: {
      estadistica: def.nombre + " totales del partido",
      proyeccion_total_simple: round1(proj),
      como_se_calcula_la_proyeccion: "promedio de (lo que anota cada equipo + lo que recibe el rival)",
      lineas_analizadas: lines,
      local: blk(s1),
      visitante: blk(s2)
    }
  };
}

// Total de UN equipo (el local o el visitante): lo que ese equipo anota en sus últimos partidos y lo que recibe su rival.
// names = [nombre del local, nombre del visitante].
function statTeamTotal(mk, rows1, rows2, line, names) {
  const def = STAT_DEFS[mk.stat];
  const home = mk.team !== "away";
  const own = seriesOf(home ? rows1 : rows2, def);
  const opp = seriesOf(home ? rows2 : rows1, def);
  if (Math.min(own.length, opp.length) < MIN_ROWS) return { datos: "sin_datos", nota: def.falta || "No hay datos de este mercado.", est: null };
  const [homeName, awayName] = names && names.length === 2 ? names : ["el local", "el visitante"];
  const name = home ? homeName : awayName;
  const rival = home ? awayName : homeName;
  const proj = (avgOf(own, "f") + avgOf(opp, "c")) / 2;
  const lines = lineSet(mk, line, proj);
  const scored = own.map(x => x.f);
  const allowed = opp.map(x => x.c);
  const full = Math.min(own.length, opp.length) >= Math.min(rows1.length, rows2.length);
  return {
    datos: full ? "completos" : "parciales",
    nota: full ? null : "Algunos de los últimos partidos no traen este dato (" + def.nombre + "): la muestra es más pequeña.",
    proj: round1(proj),
    est: {
      estadistica: def.nombre + " que anota SOLO " + name + " (" + (home ? "local" : "visitante") + "), sin contar los del rival",
      proyeccion_simple: round1(proj),
      como_se_calcula_la_proyeccion: "promedio de (lo que anota " + name + " + lo que recibe " + rival + ")",
      lineas_analizadas: lines,
      anotados_por_el_equipo: {
        equipo: name,
        partidos_con_dato: scored.length,
        por_partido_mas_reciente_primero: scored,
        promedio: round1(scored.reduce((a, b) => a + b, 0) / scored.length),
        partidos_con_mas_de: overCounts(scored, lines)
      },
      recibidos_por_el_rival: {
        equipo: rival,
        partidos_con_dato: allowed.length,
        por_partido_mas_reciente_primero: allowed,
        promedio: round1(allowed.reduce((a, b) => a + b, 0) / allowed.length),
        partidos_con_mas_de: overCounts(allowed, lines)
      }
    }
  };
}

function statHandicap(mk, rows1, rows2, line) {
  const def = STAT_DEFS[mk.stat];
  const s1 = seriesOf(rows1, def);
  const s2 = seriesOf(rows2, def);
  if (Math.min(s1.length, s2.length) < MIN_ROWS) return { datos: "sin_datos", nota: "No hay marcadores suficientes para medir el hándicap.", est: null };
  const m1 = s1.map(x => x.f - x.c);
  const m2 = s2.map(x => x.f - x.c);
  const proj = (avgOf(s1, "f") - avgOf(s1, "c") - (avgOf(s2, "f") - avgOf(s2, "c"))) / 2;
  const cover = (margins, h) => {
    const win = margins.filter(m => m + h > 0).length;
    const push = margins.filter(m => m + h === 0).length;
    return outOf(win, margins.length) + (push ? " (+" + push + " con devolución)" : "");
  };
  const blk = (margins, h) => {
    const o = {
      diferencias_de_marcador_mas_reciente_primero: margins,
      diferencia_media: round1(margins.reduce((a, b) => a + b, 0) / margins.length)
    };
    if (h !== null) o["cubriria_su_handicap_(" + signed(h) + ")"] = cover(margins, h);
    return o;
  };
  const full = Math.min(s1.length, s2.length) >= Math.min(rows1.length, rows2.length);
  return {
    datos: full ? "completos" : "parciales",
    nota: null,
    proj: round1(proj),
    est: {
      lectura: "diferencia = anotado menos recibido en cada partido reciente de ese equipo (positivo = ganó por esa diferencia)",
      diferencia_esperada_local_menos_visitante_sin_ventaja_de_local: round1(proj),
      linea_del_local: line !== null ? line : null,
      linea_del_visitante: line !== null ? -line : null,
      local: blk(m1, line !== null ? line : null),
      visitante: blk(m2, line !== null ? -line : null)
    }
  };
}

// Cuántos ganó / empató / perdió en esa lista de partidos (r.res = W / D / L).
function wdl(rows, key, withDraws = true) {
  const k = key || "res";
  const o = { ganados: rows.filter(r => r[k] === "W").length };
  if (withDraws) o.empatados = rows.filter(r => r[k] === "D").length;
  o.perdidos = rows.filter(r => r[k] === "L").length;
  return o;
}

function statWinner(mk, rows1, rows2) {
  const home = rows1.filter(r => r.loc === "L");
  const away = rows2.filter(r => r.loc === "V");
  const diff = rows => (rows.length ? round1(rows.reduce((s, r) => s + (r.gf - r.gc), 0) / rows.length) : null);
  const blk = (rows, cond) => ({
    en_su_condicion: { condicion: cond, partidos: rows.length, ...wdl(rows, "res", mk.kind === "winner3") },
    diferencia_media_en_su_condicion: diff(rows)
  });
  const a = rows1.reduce((s, r) => s + (r.gf - r.gc), 0) / rows1.length;
  const b = rows2.reduce((s, r) => s + (r.gf - r.gc), 0) / rows2.length;
  return {
    datos: "completos",
    nota: null,
    est: {
      local: blk(home, "local"),
      visitante: blk(away, "visitante"),
      diferencia_esperada_local_menos_visitante_sin_ventaja_de_local: round1((a - b) / 2)
    }
  };
}

function statWinnerH1(mk, rows1, rows2) {
  const def = STAT_DEFS[mk.stat];
  const s1 = seriesOf(rows1, def);
  const s2 = seriesOf(rows2, def);
  if (Math.min(s1.length, s2.length) < MIN_ROWS) return { datos: "sin_datos", nota: def.falta, est: null };
  const blk = items => {
    const m = items.map(x => x.f - x.c);
    return {
      partidos_con_dato: items.length,
      ventaja_al_descanso_mas_reciente_primero: m,
      ganaba_al_descanso: outOf(m.filter(v => v > 0).length, m.length),
      empataba_al_descanso: outOf(m.filter(v => v === 0).length, m.length),
      perdia_al_descanso: outOf(m.filter(v => v < 0).length, m.length),
      ventaja_media_al_descanso: round1(m.reduce((a, b) => a + b, 0) / m.length)
    };
  };
  const proj = (avgOf(s1, "f") - avgOf(s1, "c") - (avgOf(s2, "f") - avgOf(s2, "c"))) / 2;
  const full = Math.min(s1.length, s2.length) >= Math.min(rows1.length, rows2.length);
  return {
    datos: full ? "completos" : "parciales",
    nota: full ? null : "Algunos de los últimos partidos no traen el marcador de la primera mitad: la muestra es más pequeña.",
    est: {
      local: blk(s1),
      visitante: blk(s2),
      diferencia_esperada_en_la_primera_mitad_local_menos_visitante: round1(proj)
    }
  };
}

function statBtts(mk, rows1, rows2) {
  const blk = rows => ({
    partidos: rows.length,
    ambos_marcaron: outOf(rows.filter(r => r.gf > 0 && r.gc > 0).length, rows.length),
    el_equipo_no_marco: outOf(rows.filter(r => r.gf === 0).length, rows.length),
    dejo_la_porteria_a_cero: outOf(rows.filter(r => r.gc === 0).length, rows.length)
  });
  const yes = [...rows1, ...rows2].filter(r => r.gf > 0 && r.gc > 0).length;
  return {
    datos: "completos",
    nota: null,
    est: {
      local: blk(rows1),
      visitante: blk(rows2),
      partidos_con_ambos_marcando_entre_los_dos_equipos: outOf(yes, rows1.length + rows2.length)
    }
  };
}

// Doble oportunidad. En hockey se usa el resultado a 60 minutos (reg3) si viene; si no, el resultado final.
function statDc(mk, rows1, rows2) {
  const use60 = !!mk.ref3;
  const n60 = rows => rows.filter(r => r.reg3).length;
  const have60 = use60 && Math.min(n60(rows1), n60(rows2)) >= MIN_ROWS;
  const key = have60 ? "reg3" : "res";
  const pick = rows => (have60 ? rows.filter(r => r.reg3) : rows);
  const blk = (rows, cond, condRows) => {
    const r = pick(rows);
    const t = wdl(r, key);
    return {
      partidos: r.length,
      ...t,
      no_pierde: outOf(t.ganados + t.empatados, r.length),
      no_gana: outOf(t.empatados + t.perdidos, r.length),
      empata: outOf(t.empatados, r.length),
      en_su_condicion: { condicion: cond, partidos: pick(condRows).length, ...wdl(pick(condRows), key) }
    };
  };
  let nota = null;
  let datos = "completos";
  if (use60 && !have60) {
    datos = "parciales";
    nota = "No se pudo separar el resultado a los 60 minutos: aquí las victorias en prórroga o penales cuentan como victoria. Una doble oportunidad a 60 minutos tiene más empates de los que se ven.";
  } else if (use60 && Math.min(n60(rows1), n60(rows2)) < Math.min(rows1.length, rows2.length)) {
    datos = "parciales";
    nota = "Algunos partidos no traen el resultado a 60 minutos.";
  }
  return {
    datos,
    nota,
    est: {
      resultado_usado: have60 ? "a los 60 minutos reglamentarios" : use60 ? "final del partido (incluye prórroga y penales)" : "a los 90 minutos",
      lectura: "1X = el local no pierde; X2 = el visitante no pierde; 12 = el partido no termina empatado",
      local: blk(rows1, "local", rows1.filter(r => r.loc === "L")),
      visitante: blk(rows2, "visitante", rows2.filter(r => r.loc === "V"))
    }
  };
}

// Mercados de jugador: sin estadísticas por jugador en las fuentes gratuitas (a menos que venga data.jugador).
function statProp(mk, line, jugador) {
  const vals = jugador && Array.isArray(jugador.valores) ? jugador.valores.map(num).filter(v => v !== null) : [];
  if (vals.length < MIN_ROWS) return { datos: "sin_datos", nota: FALTA_JUGADOR, est: null };
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  const lines = lineSet({ autoStep: Math.max(1, Math.round(mean * 0.2)) }, line, mean);
  return {
    datos: vals.length >= 5 ? "completos" : "parciales",
    nota: vals.length >= 5 ? null : "Solo hay " + vals.length + " partidos del jugador.",
    est: {
      estadistica: mk.pname + " del jugador por partido (más reciente primero)",
      valores: vals,
      promedio: round1(mean),
      partidos_con_mas_de: overCounts(vals, lines)
    }
  };
}

const LINE_ORIGIN = {
  usuario: "la escribió el usuario",
  cuotas: "es la línea principal de las casas de apuestas",
  referencia: "es solo una línea típica de referencia (NO viene de una casa de apuestas)"
};

// Todo lo que la IA necesita saber del mercado elegido. Nunca lanza error.
function marketStats(mk, ctx) {
  const { rows1, rows2, line, lineSrc, player, jugadorResuelto, jugadorData, names } = ctx;
  let r;
  try {
    if (mk.kind === "total" && mk.team) r = statTeamTotal(mk, rows1, rows2, line, names);
    else if (mk.kind === "total") r = statTotal(mk, rows1, rows2, line);
    else if (mk.kind === "handicap") r = statHandicap(mk, rows1, rows2, line);
    else if (mk.kind === "winner2" || mk.kind === "winner3") r = statWinner(mk, rows1, rows2);
    else if (mk.kind === "winner_h1") r = statWinnerH1(mk, rows1, rows2);
    else if (mk.kind === "btts") r = statBtts(mk, rows1, rows2);
    else if (mk.kind === "dc") r = statDc(mk, rows1, rows2);
    else if (mk.kind === "prop") r = statProp(mk, line, jugadorData);
    else r = { datos: "sin_datos", nota: "Mercado sin estadísticas.", est: null };
  } catch (e) {
    r = { datos: "sin_datos", nota: "No se pudieron calcular las estadísticas de este mercado.", est: null };
  }
  const hasLine = mk.kind === "total" || mk.kind === "handicap" || mk.kind === "prop";
  const shownLine = hasLine ? (line !== null && line !== undefined ? line : null) : null;
  const payload = { nombre: mk.label, tipo: mk.team ? "total de puntos de UN equipo (más / menos)" : KIND_ES[mk.kind], reglas: mk.rules };
  if (mk.kind === "prop") payload.jugador = jugadorResuelto || player || null;
  if (hasLine) {
    payload.linea = shownLine;
    payload.origen_de_la_linea = shownLine !== null ? LINE_ORIGIN[lineSrc] || null : null;
    if (shownLine === null) payload.sin_linea = "No hay línea: ni la escribió el usuario ni la publican las casas. No inventes una línea de casa; si propones una, di que es tuya.";
  }
  payload.datos = r.datos;
  if (r.nota) payload.aviso_de_datos = r.nota;
  payload.estadisticas = r.est;
  const alertas = [];
  if (r.datos === "sin_datos") alertas.push("Mercado «" + mk.label + "» sin estadísticas gratuitas: " + (r.nota || "no hay datos suficientes") + " La confianza queda limitada a " + NO_DATA_MAX_CONF + "%.");
  else if (r.datos === "parciales" && r.nota) alertas.push(r.nota);
  return { datos: r.datos, payload, alertas };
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
    const row = {
      rival: other.name,
      score: f.goals.home + "-" + f.goals.away + (f.fixture.status.short === "PEN" ? " (pen)" : ""),
      loc: home ? "L" : "V",
      res,
      fecha: (f.fixture.date || "").slice(0, 10),
      competicion: (f.league && f.league.name) || "",
      gf, gc
    };
    // Goles al descanso (mercado de goles del primer tiempo), si la API los trae.
    const ht = f.score && f.score.halftime;
    if (ht && Number.isFinite(ht.home) && Number.isFinite(ht.away)) row.h1 = { f: home ? ht.home : ht.away, c: home ? ht.away : ht.home };
    return row;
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
   Se usa cuando existe la variable FOOTBALL_DATA_TOKEN (y para las ligas de football-data.co.uk sin plan gratis,
   que no la piden); sin ella, las ligas del plan gratis de football-data.org siguen con API-Football.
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

/* Ligas de football-data.co.uk sin plan gratis en football-data.org (ver "LIGAS DE FOOTBALL-DATA.CO.UK SIN PLAN GRATIS").
   código · nombre en el menú y en los avisos · país · alias (lo que llega del formulario) · origen · archivo · liga dentro del archivo.
   origen "europa" = CSV con córners, tarjetas y remates, y calendario en fixtures.csv; "paises" = solo resultados.
   Ojo: el código EC es la Eurocopa en football-data.org; la National League de football-data.co.uk usa NLG. */
const EMU_LIGAS = [
  ["E2",  "League One",            "Inglaterra",     ["league one", "english league one"],             "europa", "E2"],
  ["E3",  "League Two",            "Inglaterra",     ["league two", "english league two"],             "europa", "E3"],
  ["NLG", "National League",       "Inglaterra",     ["national league", "english national league"],  "europa", "EC"],
  ["SC0", "Scottish Premiership",  "Escocia",        ["scottish premiership"],                        "europa", "SC0"],
  ["SC1", "Scottish Championship", "Escocia",        ["scottish championship"],                       "europa", "SC1"],
  ["SC2", "Scottish League One",   "Escocia",        ["scottish league one"],                         "europa", "SC2"],
  ["SC3", "Scottish League Two",   "Escocia",        ["scottish league two"],                         "europa", "SC3"],
  ["D2",  "2. Bundesliga",         "Alemania",       ["2 bundesliga", "zweite bundesliga"],           "europa", "D2"],
  ["I2",  "Serie B",               "Italia",         ["serie b", "italian serie b"],                  "europa", "I2"],
  ["SP2", "Segunda División",      "España",         ["segunda division", "segunda espanola"],        "europa", "SP2"],
  ["F2",  "Ligue 2",               "Francia",        ["ligue 2", "ligue2"],                           "europa", "F2"],
  ["B1",  "Jupiler Pro League",    "Bélgica",        ["jupiler pro league", "pro league belga"],      "europa", "B1"],
  ["T1",  "Süper Lig",             "Turquía",        ["super lig", "turkish super lig"],              "europa", "T1"],
  ["G1",  "Super League 1",        "Grecia",         ["super league 1", "greek super league"],        "europa", "G1"],
  ["ARG", "Liga Profesional",      "Argentina",      ["liga profesional", "liga argentina"],          "paises", "ARG", "Liga Profesional"],
  ["AUT", "Bundesliga Austria",    "Austria",        ["bundesliga austria", "austrian bundesliga"],   "paises", "AUT", "Bundesliga"],
  ["CHN", "Chinese Super League",  "China",          ["chinese super league", "super liga china"],    "paises", "CHN", "Super League"],
  ["IRL", "Premier Division",      "Irlanda",        ["premier division", "league of ireland"],       "paises", "IRL", "Premier Division"],
  ["JPN", "J1 League",             "Japón",          ["j1 league", "j league", "liga japonesa"],      "paises", "JPN", "J1 League"],
  ["MEX", "Liga MX",               "México",         ["liga mx", "liga mexicana"],                    "paises", "MEX", "Liga MX"],
  ["NOR", "Eliteserien",           "Noruega",        ["eliteserien", "liga noruega"],                 "paises", "NOR", "Eliteserien"],
  ["SWE", "Allsvenskan",           "Suecia",         ["allsvenskan", "liga sueca"],                   "paises", "SWE", "Allsvenskan"],
  ["USA", "MLS",                   "Estados Unidos", ["mls", "major league soccer"],                  "paises", "USA", "MLS"]
];
const EMU_COMPETITIONS = EMU_LIGAS.map(([code, nombre, pais, alias, origen, archivo, liga]) => ({
  code, nombre, pais, alias: alias.map(norm), origen, archivo, liga: liga || null, odds: null, emu: true
}));
const TODAS_COMPETICIONES = [...FD_COMPETITIONS, ...EMU_COMPETITIONS];
const compPorCodigo = code => TODAS_COMPETICIONES.find(c => c.code === code) || null;
const COBERTURA = TODAS_COMPETICIONES.map(c => c.nombre).join(", ");

// La liga que escribió el usuario → competición (gana el nombre más largo: "serie a brasil" > "serie a").
function competitionFromText(text) {
  const t = " " + norm(text) + " ";
  let best = null;
  for (const c of TODAS_COMPETICIONES)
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

const fdCompetitionTeams = code => {
  // Ligas de football-data.co.uk sin plan gratis: los equipos salen de su CSV (ver más abajo).
  if (emuLiga(code)) return emuEquipos(code, Date.now());
  return memo("fd:comp-teams:" + code, 12 * 3600e3, async () =>
    fdTeamList((await fdApi("/competitions/" + code + "/teams")).teams));
};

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
    const fuente = comp && comp.emu ? "football-data.co.uk" : "football-data.org";
    // Con la liga escrita se muestran sus equipos: así se ve exactamente cómo escribir el nombre.
    const tail = leaguePool && leaguePool.length
      ? " Equipos de " + comp.nombre + " (escribe el nombre como aparece aquí): " + leaguePool.map(t => t.name).join(", ") + "."
      : " Solo cubre: " + COBERTURA + ". Revisa el nombre o escribe también la liga.";
    return new AppError("No encontré " + missing.join(" ni ") + " en los datos gratuitos de " + fuente + "." + tail, 404);
  };
  if (!r1 || !r2) {
    // Las ligas de football-data.co.uk no tienen búsqueda general: si el equipo no está en su liga, no existe ahí.
    if (comp && comp.emu) throw notFound();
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
  esEmuId(teamId)
    ? emuPartidosTemporada(teamId, Number(season), Date.now()) // equipos de football-data.co.uk: del CSV
    : memo("fd:matches:" + teamId + ":" + season, 10 * 60e3, async () => {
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
  const row = {
    rival: other.name || other.shortName || "?",
    score: gh + "-" + ga + (sc.duration === "PENALTY_SHOOTOUT" ? " (pen)" : ""),
    loc: home ? "L" : "V",
    res,
    fecha: String(m.utcDate).slice(0, 10),
    competicion: (m.competition && m.competition.name) || "",
    gf, gc
  };
  // Goles al descanso (para el mercado de goles del primer tiempo), si la API los trae.
  const ht = sc.halfTime;
  if (ht && Number.isFinite(ht.home) && Number.isFinite(ht.away)) row.h1 = { f: home ? ht.home : ht.away, c: home ? ht.away : ht.home };
  return row;
}

// Resumen de la forma reciente. extOfMatch (opcional) añade córners, tarjetas y remates de cada partido.
const summarizeFd = (rows, teamId, extOfMatch) => aggregate(rows.map(m => {
  const row = fdRow(m, teamId);
  const ext = extOfMatch ? extOfMatch(m, teamId) : null;
  if (ext) row.ext = ext;
  return row;
}));

/* ══ CSV DE FOOTBALL-DATA.CO.UK: córners, tarjetas y remates ═══════════════════════════════
   football-data.org no trae córners, tarjetas ni remates. Los CSV públicos de football-data.co.uk sí traen,
   por partido: córners (HC/AC), tarjetas (HY/AY y HR/AR), remates a puerta (HST/AST) y el marcador final.
   Se usan para las ligas de CSV_LIGAS: Premier League (E0), La Liga (SP1), Bundesliga (D1), Serie A (I1), Ligue 1 (F1),
   Eredivisie (N1), Primeira Liga (P1) y Championship (E1).
   Cada partido reciente de football-data.org se cruza con el CSV de SU liga por fecha (hora del Reino Unido),
   equipos y marcador final. Si algo no coincide, ese partido queda sin estos datos.
   Las ligas que NO están en el plan gratis de football-data.org van aparte (LIGAS DE FOOTBALL-DATA.CO.UK SIN PLAN GRATIS).
   Los fueras de juego no están en el CSV.                                                                    */

const CSV_URL = "https://www.football-data.co.uk/mmz4281"; // + /TEMPORADA/ARCHIVO.csv (2627 = 2026-27)
const CSV_CACHE_MS = 6 * 3600e3;

// Nombre → clave comparable: sin tildes ni puntuación, en minúsculas, sin "FC" ni "AFC".
const claveEquipo = s => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/&/g, " and ").replace(/['’.]/g, "").replace(/\b(fc|afc)\b/g, " ").replace(/\s+/g, " ").trim();

// Por liga (código de football-data.org). archivo: el CSV de football-data.co.uk. nombre: cómo se menciona en los avisos.
// equipos: [nombre en el CSV, código de tres letras de football-data.org ("" si no se conoce), otros nombres con los que aparece].
// Los nombres de Eredivisie, Primeira Liga y Championship salen de los CSV (2025-26 y 2026-27) y de la lista de equipos de la app;
// los nombres de football-data.org no se han comprobado todavía (falta el token).
const CSV_LIGAS = {
  PL: { archivo: "E0", nombre: "la Premier", equipos: [
    ["Arsenal", "ARS", []],
    ["Aston Villa", "AVL", []],
    ["Bournemouth", "BOU", []],
    ["Brentford", "BRE", []],
    ["Brighton", "BHA", ["brighton and hove albion", "brighton hove albion"]],
    ["Burnley", "BUR", []],
    ["Chelsea", "CHE", []],
    ["Coventry", "COV", ["coventry city"]],
    ["Crystal Palace", "CRY", []],
    ["Everton", "EVE", []],
    ["Fulham", "FUL", []],
    ["Hull", "HUL", ["hull city"]],
    ["Ipswich", "IPS", ["ipswich town"]],
    ["Leeds", "LEE", ["leeds united"]],
    ["Leicester", "LEI", ["leicester city"]],
    ["Liverpool", "LIV", []],
    ["Man City", "MCI", ["manchester city"]],
    ["Man United", "MUN", ["manchester united"]],
    ["Newcastle", "NEW", ["newcastle united"]],
    ["Nott'm Forest", "NFO", ["nottingham forest"]],
    ["Southampton", "SOU", []],
    ["Sunderland", "SUN", []],
    ["Tottenham", "TOT", ["tottenham hotspur", "spurs"]],
    ["West Ham", "WHU", ["west ham united"]],
    ["Wolves", "WOL", ["wolverhampton wanderers", "wolverhampton"]]
  ] },
  DED: { archivo: "N1", nombre: "la Eredivisie", equipos: [
    ["Ajax", "", []],
    ["AZ Alkmaar", "", []],
    ["Cambuur", "", ["sc cambuur"]],
    ["Den Haag", "", ["ado den haag"]],
    ["Excelsior", "", ["sbv excelsior"]],
    ["Feyenoord", "", ["feyenoord rotterdam"]],
    ["For Sittard", "", ["fortuna sittard"]],
    ["Go Ahead Eagles", "", []],
    ["Groningen", "", []],
    ["Heerenveen", "", ["sc heerenveen"]],
    ["Heracles", "", ["heracles almelo"]],
    ["NAC Breda", "", []],
    ["Nijmegen", "", ["nec", "nec nijmegen"]],
    ["PSV Eindhoven", "", ["psv"]],
    ["Sparta Rotterdam", "", []],
    ["Telstar", "", []],
    ["Twente", "", ["twente 65"]],
    ["Utrecht", "", []],
    ["Volendam", "", []],
    ["Willem II", "", ["willem ii tilburg"]],
    ["Zwolle", "", ["pec zwolle"]]
  ] },
  PPL: { archivo: "P1", nombre: "la Primeira Liga", equipos: [
    ["AVS", "", ["avs futebol sad"]],
    ["Academico Viseu", "", ["academico de viseu"]],
    ["Alverca", "", []],
    ["Arouca", "", []],
    ["Benfica", "", ["sl benfica"]],
    ["Casa Pia", "", ["casa pia ac"]],
    ["Estoril", "", ["estoril praia"]],
    ["Estrela", "", ["estrela amadora", "estrela da amadora"]],
    ["Famalicao", "", []],
    ["Gil Vicente", "", []],
    ["Guimaraes", "", ["vitoria sc", "vitoria guimaraes"]],
    ["Maritimo", "", ["cs maritimo"]],
    ["Moreirense", "", []],
    ["Nacional", "", ["cd nacional"]],
    ["Porto", "", []],
    ["Rio Ave", "", []],
    ["Santa Clara", "", ["cd santa clara"]],
    ["Sp Braga", "", ["braga", "sc braga"]],
    ["Sp Lisbon", "", ["sporting cp", "sporting clube de portugal"]],
    ["Tondela", "", ["cd tondela"]]
  ] },
  ELC: { archivo: "E1", nombre: "el Championship", equipos: [
    ["Birmingham", "", ["birmingham city"]],
    ["Blackburn", "", ["blackburn rovers"]],
    ["Bolton", "", ["bolton wanderers"]],
    ["Bristol City", "", []],
    ["Burnley", "", []],
    ["Cardiff", "", ["cardiff city"]],
    ["Charlton", "", ["charlton athletic"]],
    ["Coventry", "", ["coventry city"]],
    ["Derby", "", ["derby county"]],
    ["Hull", "", ["hull city"]],
    ["Ipswich", "", ["ipswich town"]],
    ["Leicester", "", ["leicester city"]],
    ["Lincoln", "", ["lincoln city"]],
    ["Middlesbrough", "", []],
    ["Millwall", "", []],
    ["Norwich", "", ["norwich city"]],
    ["Oxford", "", ["oxford united"]],
    ["Portsmouth", "", []],
    ["Preston", "", ["preston north end"]],
    ["QPR", "", ["queens park rangers"]],
    ["Sheffield United", "", []],
    ["Sheffield Weds", "", ["sheffield wednesday"]],
    ["Southampton", "", []],
    ["Stoke", "", ["stoke city"]],
    ["Swansea", "", ["swansea city"]],
    ["Watford", "", []],
    ["West Brom", "", ["west bromwich albion"]],
    ["West Ham", "", ["west ham united"]],
    ["Wolves", "", ["wolverhampton wanderers"]],
    ["Wrexham", "", []]
  ] },
  // Las cuatro siguientes: los nombres son los de cada CSV (2026-27). Los de football-data.org no se han comprobado
  // (falta el token): los que no aparecen aquí cruzan por contención de palabras (nombreCsvDifuso).
  PD: { archivo: "SP1", nombre: "la Liga", equipos: [
    ["Alaves", "", ["deportivo alaves", "alaves"]],
    ["Ath Bilbao", "", ["athletic club", "athletic bilbao", "athletic"]],
    ["Ath Madrid", "", ["club atletico de madrid", "atletico madrid", "atletico de madrid"]],
    ["Barcelona", "", ["fc barcelona"]],
    ["Betis", "", ["real betis", "real betis balompie"]],
    ["Celta", "", ["rc celta de vigo", "celta de vigo"]],
    ["Elche", "", ["elche cf"]],
    ["Espanol", "", ["rcd espanyol", "rcd espanyol de barcelona", "espanyol"]],
    ["Getafe", "", ["getafe cf"]],
    ["La Coruna", "", ["rc deportivo la coruna", "deportivo la coruna"]],
    ["Levante", "", ["levante ud"]],
    ["Malaga", "", ["malaga cf"]],
    ["Osasuna", "", ["ca osasuna"]],
    ["Real Madrid", "", ["real madrid cf"]],
    ["Santander", "", ["racing santander", "racing club de santander", "real racing club de santander", "rc santander"]],
    ["Sevilla", "", ["sevilla fc"]],
    ["Sociedad", "", ["real sociedad", "real sociedad de futbol"]],
    ["Valencia", "", ["valencia cf"]],
    ["Vallecano", "", ["rayo vallecano", "rayo vallecano de madrid"]],
    ["Villarreal", "", ["villarreal cf"]]
  ] },
  BL1: { archivo: "D1", nombre: "la Bundesliga", equipos: [
    ["Augsburg", "", ["fc augsburg"]],
    ["Bayern Munich", "", ["fc bayern munchen", "bayern munchen", "bayern de munich"]],
    ["Dortmund", "", ["borussia dortmund"]],
    ["Ein Frankfurt", "", ["eintracht frankfurt", "frankfurt"]],
    ["Elversberg", "", ["sv 07 elversberg", "sv elversberg"]],
    ["FC Koln", "", ["1. fc koln", "koln", "cologne"]],
    ["Freiburg", "", ["sc freiburg"]],
    ["Hamburg", "", ["hamburger sv", "hamburger"]],
    ["Hoffenheim", "", ["tsg 1899 hoffenheim", "tsg hoffenheim"]],
    ["Leverkusen", "", ["bayer 04 leverkusen", "bayer leverkusen"]],
    ["M'gladbach", "", ["borussia monchengladbach", "monchengladbach", "gladbach"]],
    ["Mainz", "", ["1. fsv mainz 05", "fsv mainz 05", "mainz 05"]],
    ["Paderborn", "", ["sc paderborn 07"]],
    ["RB Leipzig", "", ["rb leipzig"]],
    ["Schalke 04", "", ["fc schalke 04", "schalke"]],
    ["Stuttgart", "", ["vfb stuttgart"]],
    ["Union Berlin", "", ["1. fc union berlin", "fc union berlin"]],
    ["Werder Bremen", "", ["sv werder bremen"]]
  ] },
  SA: { archivo: "I1", nombre: "la Serie A", equipos: [
    ["Atalanta", "", ["atalanta bc"]],
    ["Bologna", "", ["bologna fc 1909", "bologna fc"]],
    ["Cagliari", "", ["cagliari calcio"]],
    ["Como", "", ["como 1907"]],
    ["Fiorentina", "", ["acf fiorentina"]],
    ["Frosinone", "", ["frosinone calcio"]],
    ["Genoa", "", ["genoa cfc"]],
    ["Inter", "", ["fc internazionale milano", "internazionale milano", "internazionale", "inter milan"]],
    ["Juventus", "", ["juventus fc"]],
    ["Lazio", "", ["ss lazio"]],
    ["Lecce", "", ["us lecce"]],
    ["Milan", "", ["ac milan"]],
    ["Monza", "", ["ac monza"]],
    ["Napoli", "", ["ssc napoli"]],
    ["Parma", "", ["parma calcio 1913", "parma calcio"]],
    ["Roma", "", ["as roma"]],
    ["Sassuolo", "", ["us sassuolo calcio", "us sassuolo"]],
    ["Torino", "", ["torino fc"]],
    ["Udinese", "", ["udinese calcio"]],
    ["Venezia", "", ["venezia fc"]]
  ] },
  FL1: { archivo: "F1", nombre: "la Ligue 1", equipos: [
    ["Angers", "", ["angers sco"]],
    ["Auxerre", "", ["aj auxerre"]],
    ["Brest", "", ["stade brestois 29", "stade brestois"]],
    ["Le Havre", "", ["le havre ac"]],
    ["Le Mans", "", ["le mans fc"]],
    ["Lens", "", ["rc lens"]],
    ["Lille", "", ["losc lille"]],
    ["Lorient", "", ["fc lorient"]],
    ["Lyon", "", ["olympique lyonnais", "olympique lyon", "ol lyon"]],
    ["Marseille", "", ["olympique de marseille", "olympique marseille"]],
    ["Monaco", "", ["as monaco fc", "as monaco"]],
    ["Nice", "", ["ogc nice"]],
    ["Paris FC", "", ["paris fc"]],
    ["Paris SG", "", ["paris saint-germain", "paris saint germain", "paris sg", "psg"]],
    ["Rennes", "", ["stade rennais fc 1901", "stade rennais", "rennes", "rennais"]],
    ["Strasbourg", "", ["rc strasbourg alsace", "rc strasbourg"]],
    ["Toulouse", "", ["toulouse fc"]],
    ["Troyes", "", ["es troyes ac", "troyes ac"]]
  ] }
};

// Índices por liga: por código de tres letras y por nombre (clave de claveEquipo).
for (const liga of Object.values(CSV_LIGAS)) {
  liga.nombresCsv = liga.equipos.map(e => e[0]);
  liga.porTla = new Map();
  liga.porNombre = new Map();
  for (const [csv, tla, otros] of liga.equipos) {
    if (tla) liga.porTla.set(tla, csv);
    for (const n of [csv, ...otros]) liga.porNombre.set(claveEquipo(n), csv);
  }
}
const ligaCsv = codigo => (Object.prototype.hasOwnProperty.call(CSV_LIGAS, codigo) ? CSV_LIGAS[codigo] : null);

// Nombre del equipo en el CSV de su liga: por código o, si falta, por nombre. null si no está en esa liga.
function nombreCsv(codigo, equipo) {
  const liga = ligaCsv(codigo);
  if (!liga || !equipo) return null;
  if (equipo.tla && liga.porTla.has(equipo.tla)) return liga.porTla.get(equipo.tla);
  for (const n of [equipo.name, equipo.shortName]) {
    const k = claveEquipo(n);
    if (k && liga.porNombre.has(k)) return liga.porNombre.get(k);
  }
  return nombreCsvDifuso(liga, equipo);
}

// Sin nombre exacto: el equipo cruza si UN solo nombre del CSV tiene todas sus palabras ("Real Betis Balompié" → "Betis").
// Si dos nombres del CSV cumplen, no cruza (no se adivina). El cruce de partidos exige además la fecha y el marcador.
function nombreCsvDifuso(liga, equipo) {
  const hallados = new Set();
  for (const n of [equipo.name, equipo.shortName]) {
    if (!n) continue;
    for (const csv of liga.nombresCsv) if (nameSim(csv, n) >= 80) hallados.add(csv);
  }
  return hallados.size === 1 ? [...hallados][0] : null;
}

// Temporadas que se leen: la actual y la anterior (un equipo puede tener sus últimos 5 partidos en la anterior).
function temporadasCsv(nowMs) {
  const d = new Date(nowMs);
  const inicio = d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; // la temporada empieza en agosto
  const yy = y => String(y % 100).padStart(2, "0");
  return [yy(inicio) + yy(inicio + 1), yy(inicio - 1) + yy(inicio)];
}

// Fecha (aaaa-mm-dd) de un partido en hora del Reino Unido, que es como la escribe football-data.co.uk.
const fechaUk = utcDate =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit" })
    .format(new Date(utcDate));
const clavePartido = (fecha, local, visitante) => fecha + "|" + local + "|" + visitante;

// Separa una línea de CSV respetando las comillas.
function splitCsvLinea(linea) {
  const out = [];
  let cur = "";
  let entre = false;
  for (let i = 0; i < linea.length; i++) {
    const ch = linea[i];
    if (entre) {
      if (ch === '"' && linea[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') entre = false;
      else cur += ch;
    } else if (ch === '"') entre = true;
    else if (ch === ",") { out.push(cur); cur = ""; }
    else cur += ch;
  }
  out.push(cur);
  return out;
}

const CSV_COLUMNAS = ["Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG", "HC", "AC", "HY", "AY", "HR", "AR", "HST", "AST"];
const csvNumero = v => {
  const s = v === undefined ? "" : String(v).trim();
  return s !== "" && Number.isFinite(Number(s)) ? Number(s) : null;
};
// "dd/mm/aaaa" (o "dd/mm/aa") → "aaaa-mm-dd"
const csvFecha = v => {
  const m = String(v || "").trim().match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const año = m[3].length === 2 ? "20" + m[3] : m[3];
  return año + "-" + m[2].padStart(2, "0") + "-" + m[1].padStart(2, "0");
};

// Lee el CSV de una liga y devuelve un partido por línea. Si faltan columnas, lanza error (no adivina posiciones).
function leerPartidosCsv(texto) {
  const lineas = String(texto || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim() !== "");
  if (lineas.length < 2) throw new Error("el archivo viene vacío");
  const cab = splitCsvLinea(lineas[0]).map(c => c.trim());
  const faltan = CSV_COLUMNAS.filter(c => !cab.includes(c));
  if (faltan.length) throw new Error("al archivo le faltan las columnas " + faltan.join(", "));
  const ix = Object.fromEntries(CSV_COLUMNAS.map(c => [c, cab.indexOf(c)]));
  const partidos = [];
  for (const linea of lineas.slice(1)) {
    const v = splitCsvLinea(linea);
    const fecha = csvFecha(v[ix.Date]);
    if (!fecha) continue;
    partidos.push({
      fecha,
      local: (v[ix.HomeTeam] || "").trim(),
      visitante: (v[ix.AwayTeam] || "").trim(),
      fthg: csvNumero(v[ix.FTHG]), ftag: csvNumero(v[ix.FTAG]),
      hc: csvNumero(v[ix.HC]), ac: csvNumero(v[ix.AC]),
      hy: csvNumero(v[ix.HY]), ay: csvNumero(v[ix.AY]),
      hr: csvNumero(v[ix.HR]), ar: csvNumero(v[ix.AR]),
      hst: csvNumero(v[ix.HST]), ast: csvNumero(v[ix.AST])
    });
  }
  return partidos;
}

// Descarga las dos temporadas de la liga (si una falla, se usa la otra) y devuelve un índice por fecha y equipos.
async function cargarPartidosCsv(codigo, nowMs) {
  const archivo = ligaCsv(codigo).archivo;
  const res = await Promise.allSettled(temporadasCsv(nowMs).map(async temp => {
    const r = await fetchWithTimeout(CSV_URL + "/" + temp + "/" + archivo + ".csv", {}, 8000, "football-data.co.uk");
    if (!r.ok) throw new Error("respondió con el error " + r.status);
    return leerPartidosCsv(await r.text());
  }));
  const partidos = res.filter(r => r.status === "fulfilled").flatMap(r => r.value);
  if (!partidos.length) throw new Error(res.map(r => (r.reason && r.reason.message) || "sin datos").join("; "));
  const indice = new Map();
  for (const p of partidos) indice.set(clavePartido(p.fecha, p.local, p.visitante), p);
  return indice;
}

// Córners, tarjetas y remates de un partido, vistos desde uno de sus equipos (tarjeta amarilla = 1, roja = 2).
// null si el CSV no tiene el partido o si el marcador no coincide con el de football-data.org.
const tarjetasCsv = (amarillas, rojas) => (amarillas === null || rojas === null ? null : amarillas + 2 * rojas);
function extCsvDePartido(codigo, indice, m, teamId) {
  if (!indice || !isFdFinished(m)) return null;
  const local = nombreCsv(codigo, m.homeTeam);
  const visitante = nombreCsv(codigo, m.awayTeam);
  if (!local || !visitante) return null;
  const p = indice.get(clavePartido(fechaUk(m.utcDate), local, visitante));
  if (!p || p.fthg !== m.score.fullTime.home || p.ftag !== m.score.fullTime.away) return null;
  const esLocal = m.homeTeam.id === teamId;
  const casa = { corners: p.hc, tarjetas: tarjetasCsv(p.hy, p.hr), remates: p.hst };
  const fuera = { corners: p.ac, tarjetas: tarjetasCsv(p.ay, p.ar), remates: p.ast };
  const [propio, rival] = esLocal ? [casa, fuera] : [fuera, casa];
  return {
    corners_f: propio.corners, corners_c: rival.corners,
    tarjetas_f: propio.tarjetas, tarjetas_c: rival.tarjetas,
    remates_f: propio.remates, remates_c: rival.remates
  };
}

/* ══ LIGAS DE FOOTBALL-DATA.CO.UK SIN PLAN GRATIS ═══════════════════════════════════════════
   Estas ligas no están en el plan gratis de football-data.org. Su calendario y sus resultados salen de los
   CSV de football-data.co.uk y se arman con la misma forma que los de football-data.org: no necesitan
   FOOTBALL_DATA_TOKEN ni gastan consultas.
   · Europeas (League One, Escocia, 2. Bundesliga, Segunda, Ligue 2, Bélgica, Turquía, Grecia…): resultados,
     córners, tarjetas y remates, y el calendario de fixtures.csv (solo para unas semanas).
   · Otros países (MLS, Liga MX, J1…): solo resultados y sin calendario.
   Sin cuotas: no hay clave de The Odds API verificada para estas ligas.
   Los equipos llevan el nombre del CSV: lo que elige el formulario coincide exacto.                         */

const EMU_FIXTURES_URL = "https://www.football-data.co.uk/fixtures.csv";
const EMU_NEW_URL = "https://www.football-data.co.uk/new"; // + /CODIGO.csv (otros países)
const esEmuId = id => typeof id === "string" && id.indexOf("emu|") === 0;
const emuLiga = code => { const c = compPorCodigo(code); return c && c.emu ? c : null; };
// La liga de football-data.co.uk que escribió el usuario (null si es de football-data.org o no existe).
const emuDeTexto = text => { const c = competitionFromText(text); return c && c.emu ? c : null; };

// Hora de Londres (la que escribe football-data.co.uk) → instante UTC, con el horario de verano británico.
function ukUtcMs(fecha, hora) {
  const [y, mo, d] = String(fecha).split("-").map(Number);
  const hm = /^(\d{1,2}):(\d{2})$/.exec(String(hora || "").trim());
  const local = Date.UTC(y, mo - 1, d, hm ? Number(hm[1]) : 12, hm ? Number(hm[2]) : 0);
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric",
    hour: "numeric", minute: "numeric", second: "numeric"
  });
  // Diferencia entre la hora de Londres y UTC en ese instante.
  const desfase = ms => {
    const p = Object.fromEntries(fmt.formatToParts(new Date(ms)).map(x => [x.type, Number(x.value)]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
  };
  return local - desfase(local - desfase(local));
}

// Lee un CSV de football-data.co.uk (europeo o de otros países) y devuelve filas con la misma forma.
// temporada = año en que empieza la temporada (las europeas la dan por el archivo; las de otros países, por la columna Season).
function leerCsvEmu(texto, { origen, temporada, liga }) {
  const lineas = String(texto || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim() !== "");
  if (lineas.length < 2) throw new Error("el archivo viene vacío");
  const cab = splitCsvLinea(lineas[0]).map(c => c.trim());
  const exige = origen === "europa"
    ? ["Date", "HomeTeam", "AwayTeam", "FTHG", "FTAG"]
    : ["Date", "League", "Season", "Home", "Away", "HG", "AG"];
  const faltan = exige.filter(c => !cab.includes(c));
  if (faltan.length) throw new Error("al archivo le faltan las columnas " + faltan.join(", "));
  const ix = n => cab.indexOf(n);
  const txt = (v, n) => (ix(n) >= 0 ? String(v[ix(n)] || "").replace(/\s+/g, " ").trim() : "");
  const num = (v, n) => (ix(n) >= 0 ? csvNumero(v[ix(n)]) : null);
  const filas = [];
  for (const linea of lineas.slice(1)) {
    const v = splitCsvLinea(linea);
    const fecha = csvFecha(txt(v, "Date"));
    if (!fecha) continue;
    if (origen === "europa") {
      filas.push({
        temporada, fecha, hora: txt(v, "Time"), local: txt(v, "HomeTeam"), visitante: txt(v, "AwayTeam"),
        fthg: num(v, "FTHG"), ftag: num(v, "FTAG"), hthg: num(v, "HTHG"), htag: num(v, "HTAG"),
        hc: num(v, "HC"), ac: num(v, "AC"), hy: num(v, "HY"), ay: num(v, "AY"), hr: num(v, "HR"), ar: num(v, "AR"),
        hst: num(v, "HST"), ast: num(v, "AST")
      });
    } else if (txt(v, "League") === liga) {
      // Un archivo de otro país trae varias competiciones (p. ej. la Copa de la Liga): solo se toma la pedida.
      filas.push({
        temporada: parseInt(txt(v, "Season").slice(0, 4), 10), fecha, hora: txt(v, "Time"),
        local: txt(v, "Home"), visitante: txt(v, "Away"), fthg: num(v, "HG"), ftag: num(v, "AG"),
        hthg: null, htag: null, hc: null, ac: null, hy: null, ay: null, hr: null, ar: null, hst: null, ast: null
      });
    }
  }
  return filas;
}

// Próximos partidos de las europeas (fixtures.csv): división, fecha y hora de Londres de cada uno.
function leerCalendarioEmu(texto) {
  const lineas = String(texto || "").replace(/^\uFEFF/, "").split(/\r?\n/).filter(l => l.trim() !== "");
  if (lineas.length < 2) throw new Error("el calendario viene vacío");
  const cab = splitCsvLinea(lineas[0]).map(c => c.trim());
  const faltan = ["Div", "Date", "Time", "HomeTeam", "AwayTeam"].filter(c => !cab.includes(c));
  if (faltan.length) throw new Error("al calendario le faltan las columnas " + faltan.join(", "));
  const ix = n => cab.indexOf(n);
  return lineas.slice(1).map(linea => {
    const v = splitCsvLinea(linea);
    const t = n => String(v[ix(n)] || "").replace(/\s+/g, " ").trim();
    return { div: t("Div"), fecha: csvFecha(t("Date")), hora: t("Time"), local: t("HomeTeam"), visitante: t("AwayTeam") };
  }).filter(f => f.fecha && f.local && f.visitante);
}

const cargarCalendarioEmu = () => memo("emu:calendario", 3600e3, async () => {
  const r = await fetchWithTimeout(EMU_FIXTURES_URL, {}, 8000, "football-data.co.uk");
  if (!r.ok) throw new Error("respondió con el error " + r.status);
  return leerCalendarioEmu(await r.text());
});

// Equipos (los de la temporada actual) y partidos de una liga, en la forma de football-data.org. Memoizado 6 h.
const cargarLigaEmu = (liga, nowMs) =>
  memo("emu:" + liga.code + ":" + (liga.origen === "europa" ? temporadasCsv(nowMs).join("-") : "todo"), CSV_CACHE_MS, async () => {
    let filas;
    let calendario = [];
    try {
      if (liga.origen === "europa") {
        const res = await Promise.allSettled(temporadasCsv(nowMs).map(async temp => {
          const r = await fetchWithTimeout(CSV_URL + "/" + temp + "/" + liga.archivo + ".csv", {}, 8000, "football-data.co.uk");
          if (!r.ok) throw new Error("respondió con el error " + r.status);
          return leerCsvEmu(await r.text(), { origen: "europa", temporada: 2000 + Number(temp.slice(0, 2)) });
        }));
        filas = res.filter(r => r.status === "fulfilled").flatMap(r => r.value);
        if (!filas.length) throw new Error(res.map(r => (r.reason && r.reason.message) || "sin datos").join("; "));
        calendario = await cargarCalendarioEmu().catch(() => []);
      } else {
        const r = await fetchWithTimeout(EMU_NEW_URL + "/" + liga.archivo + ".csv", {}, 15000, "football-data.co.uk");
        if (!r.ok) throw new Error("respondió con el error " + r.status);
        filas = leerCsvEmu(await r.text(), { origen: "paises", liga: liga.liga });
        if (!filas.length) throw new Error("el archivo no trae partidos de " + liga.liga);
      }
    } catch (e) {
      throw new AppError("No pude leer football-data.co.uk (" + ((e && e.message) || "error desconocido") + ") para " + liga.nombre + ".", 502);
    }

    const temporadaActual = Math.max(...filas.map(f => f.temporada));
    const equipos = new Map();
    const equipo = nombre => {
      if (!equipos.has(nombre))
        equipos.set(nombre, { id: "emu|" + liga.code + "|" + nombre, name: nombre, shortName: nombre, tla: "", logo: null, country: liga.pais });
      return equipos.get(nombre);
    };
    const partidoDe = (id, f, terminado) => ({
      id, season: f.temporada,
      utcDate: new Date(ukUtcMs(f.fecha, f.hora)).toISOString(),
      status: terminado ? "FINISHED" : "SCHEDULED",
      homeTeam: equipo(f.local), awayTeam: equipo(f.visitante),
      competition: { code: liga.code, name: liga.nombre },
      score: terminado
        ? {
            winner: f.fthg > f.ftag ? "HOME_TEAM" : f.fthg < f.ftag ? "AWAY_TEAM" : "DRAW",
            duration: "REGULAR",
            fullTime: { home: f.fthg, away: f.ftag },
            halfTime: Number.isFinite(f.hthg) && Number.isFinite(f.htag) ? { home: f.hthg, away: f.htag } : null
          }
        : { winner: null, duration: null, fullTime: { home: null, away: null }, halfTime: null },
      csvStats: terminado && liga.origen === "europa"
        ? {
            home: { corners: f.hc, tarjetas: tarjetasCsv(f.hy, f.hr), remates: f.hst },
            away: { corners: f.ac, tarjetas: tarjetasCsv(f.ay, f.ar), remates: f.ast }
          }
        : null,
      venue: null
    });
    const partidos = [];
    const vistos = new Set();
    const vigentes = new Set(); // equipos de la temporada actual y de los próximos partidos: son los que ofrece el formulario
    const alta = (f, terminado) => {
      const id = "emu|" + liga.code + "|" + f.fecha + "|" + f.local + "|" + f.visitante;
      if (vistos.has(id)) return;
      vistos.add(id);
      partidos.push(partidoDe(id, f, terminado));
    };
    for (const f of filas) {
      const terminado = Number.isFinite(f.fthg) && Number.isFinite(f.ftag);
      if (f.temporada === temporadaActual) { vigentes.add(f.local); vigentes.add(f.visitante); }
      alta(f, terminado);
    }
    for (const c of calendario.filter(c => c.div === liga.archivo)) {
      const [y, mes] = c.fecha.split("-").map(Number);
      vigentes.add(c.local);
      vigentes.add(c.visitante);
      alta({ ...c, temporada: mes >= 7 ? y : y - 1, fthg: null, ftag: null }, false);
    }
    return {
      liga,
      equipos: [...vigentes].map(equipo).sort((a, b) => a.name.localeCompare(b.name, "es")),
      partidos
    };
  });

const emuEquipos = async (codigo, nowMs) => (await cargarLigaEmu(emuLiga(codigo), nowMs)).equipos.map(t => ({ ...t }));

// Partidos de un equipo en una temporada (año en que empieza), como los daría football-data.org.
const emuPartidosTemporada = async (teamId, season, nowMs) => {
  const { partidos } = await cargarLigaEmu(emuLiga(teamId.split("|")[1]), nowMs);
  return partidos.filter(m => m.season === season && (m.homeTeam.id === teamId || m.awayTeam.id === teamId));
};

// Córners, tarjetas y remates de un partido de football-data.co.uk, vistos desde uno de sus equipos.
function extEmu(m, teamId) {
  const s = m.csvStats;
  if (!s) return null;
  const [propio, rival] = m.homeTeam.id === teamId ? [s.home, s.away] : [s.away, s.home];
  return {
    corners_f: propio.corners, corners_c: rival.corners,
    tarjetas_f: propio.tarjetas, tarjetas_c: rival.tarjetas,
    remates_f: propio.remates, remates_c: rival.remates
  };
}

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
  else if (status === 422 || code === "INVALID_MARKET")
    hint = "The Odds API no ofrece este mercado para este deporte o competición.";
  return new AppError("The Odds API " + status + (msg ? ": " + msg : "") + (hint ? " → " + hint : ""), 502);
}

// Regiones de casas de apuestas de The Odds API. Cada región pedida cuesta un crédito por mercado.
const regionsFrom = (value, fallback) => String(value || fallback).replace(/[^a-z0-9,]/gi, "") || fallback;

// Una consulta a The Odds API. Devuelve { body, remaining } (remaining = créditos que quedan este mes).
async function oddsFetch(path, params, ms) {
  const url = new URL(ODDS_BASE + path);
  url.searchParams.set("apiKey", process.env.ODDS_API_KEY);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, String(v));
  const res = await fetchWithTimeout(url.toString(), {}, ms, "The Odds API");
  const header = n => (res.headers && typeof res.headers.get === "function" ? res.headers.get(n) : null);
  const body = await res.json().catch(() => null);
  if (!res.ok) throw oddsError(res.status, body);
  const remaining = parseInt(header("x-requests-remaining"), 10);
  return { body, remaining: Number.isFinite(remaining) ? remaining : null };
}

// Todos los partidos próximos de una liga con las cuotas de UN mercado destacado (h2h = ganador / 1X2,
// totals = más/menos, spreads = hándicap). Cuesta 1 crédito por región. Se guarda 5 minutos.
function oddsBoard(sportKey, marketKey = "h2h") {
  const regions = regionsFrom(process.env.ODDS_REGIONS, "eu");
  return memo("odds:" + sportKey + ":" + marketKey + ":" + regions, 5 * 60e3, async () => {
    const { body, remaining } = await oddsFetch(
      "/sports/" + sportKey + "/odds",
      { regions, markets: marketKey, oddsFormat: "decimal", dateFormat: "iso" },
      12000
    );
    if (!Array.isArray(body)) throw new AppError("The Odds API devolvió una respuesta ilegible.", 502);
    return { events: body, remaining };
  });
}

// Lista de partidos próximos SIN cuotas. Esta consulta no gasta créditos. Se guarda 5 minutos.
const oddsEvents = sportKey =>
  memo("oddsev:" + sportKey, 5 * 60e3, async () => {
    const { body } = await oddsFetch("/sports/" + sportKey + "/events", { dateFormat: "iso" }, 9000);
    if (!Array.isArray(body)) throw new AppError("The Odds API devolvió una respuesta ilegible.", 502);
    return body;
  });

// Cuotas de UN mercado de UN partido (los mercados adicionales y los de jugador solo se piden así).
// Cuesta 1 crédito por región si el mercado trae datos; si no hay cuotas, no gasta nada. Se guarda 3 minutos.
const oddsEventMarket = (sportKey, eventId, marketKey, regions) =>
  memo("oddsmk:" + sportKey + ":" + eventId + ":" + marketKey + ":" + regions, 3 * 60e3, async () => {
    const { body, remaining } = await oddsFetch(
      "/sports/" + sportKey + "/events/" + encodeURIComponent(eventId) + "/odds",
      { regions, markets: marketKey, oddsFormat: "decimal", dateFormat: "iso" },
      10000
    );
    if (!body || typeof body !== "object" || Array.isArray(body))
      throw new AppError("The Odds API devolvió una respuesta ilegible.", 502);
    return { event: body, remaining };
  });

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

/* ── Cuotas de cualquier mercado ──────────────────────────────────────────
   «side» dice cuál nombre de The Odds API es el local y cuál el visitante:
   { s1: nombre → parecido con el local, s2: nombre → parecido con el visitante, min: parecido mínimo }.
   Cada función de extracción devuelve las cuotas por casa y cuida que el partido y la línea sean los pedidos. */

const priceOf = oc => {
  const p = Number(oc && oc.price);
  return Number.isFinite(p) && p > 1 ? p : null;
};
const pointOf = oc => {
  const v = oc && oc.point;
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};
const bookOf = bm => bm.title || bm.key;
const marketOf = (bm, key) => (bm.markets || []).find(x => x && x.key === key) || null;
const overUnder = name => {
  const n = norm(name);
  return n === "over" || n === "mas" ? "MAS" : n === "under" || n === "menos" ? "MENOS" : null;
};

// De dos nombres de equipo, cuál es el local y cuál el visitante (null si no se puede saber). Se asignan en
// conjunto (la combinación que más se parece), porque en un derbi el nombre de uno puede contener al del otro.
function assignPair(a, b, side) {
  const straight = side.s1(a) + side.s2(b);
  const swapped = side.s1(b) + side.s2(a);
  if (straight === swapped) return null;
  const [n1, n2] = straight > swapped ? [a, b] : [b, a];
  if (side.s1(n1) < side.min || side.s2(n2) < side.min) return null;
  return [n1, n2];
}

// La línea principal: la que ofrecen más casas con las dos opciones; si empatan, la más pareja (precios más cercanos).
function mainPoint(byBook, a, b) {
  const stat = new Map();
  for (const pts of Object.values(byBook))
    for (const [p, o] of Object.entries(pts)) {
      if (!o[a] || (b && !o[b])) continue;
      const s = stat.get(p) || { n: 0, gap: 0 };
      s.n++;
      s.gap += b ? Math.abs(o[a] - o[b]) : 0;
      stat.set(p, s);
    }
  let best = null;
  for (const [p, s] of stat) {
    const c = { p: Number(p), n: s.n, gap: s.gap / s.n };
    const better = !best || c.n > best.n ||
      (c.n === best.n && (c.gap < best.gap - 1e-9 || (Math.abs(c.gap - best.gap) <= 1e-9 && c.p < best.p)));
    if (better) best = c;
  }
  return best ? best.p : null;
}

// byBook = { casa: { línea: { opciónA: cuota, opciónB: cuota } } } → cuotas de la línea pedida (si existe) o de la principal.
function pickLine(byBook, cols, wantLine, needBoth) {
  const [a, b] = cols;
  const has = o => !!o[a] && (!needBoth || !!o[b]);
  const lines = new Set();
  for (const pts of Object.values(byBook))
    for (const [p, o] of Object.entries(pts)) if (has(o)) lines.add(Number(p));
  if (!lines.size) return { cuotas: {}, linea: null, exact: true };
  const principal = mainPoint(byBook, a, needBoth ? b : null);
  const asked = wantLine !== null && wantLine !== undefined;
  const exact = !asked || lines.has(wantLine);
  const linea = asked && exact ? wantLine : principal;
  const found = {};
  for (const [book, pts] of Object.entries(byBook)) {
    const o = pts[linea];
    if (!o || !has(o)) continue;
    found[book] = o[b] ? { [a]: o[a], [b]: o[b] } : { [a]: o[a] };
  }
  return { cuotas: topBooks(found), linea, exact, principal };
}

// Más / menos (totales de goles, córners, tarjetas, puntos, carreras…).
function totalsFromEvent(ev, key, wantLine) {
  const byBook = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const pts = {};
    for (const oc of mk.outcomes || []) {
      const price = priceOf(oc);
      const point = pointOf(oc);
      const col = overUnder(oc && oc.name);
      if (price === null || point === null || !col) continue;
      (pts[point] = pts[point] || {})[col] = price;
    }
    if (Object.keys(pts).length) byBook[bookOf(bm)] = pts;
  }
  return pickLine(byBook, ["MAS", "MENOS"], wantLine, true);
}

// Total de puntos de UN equipo (team_totals). Cada resultado trae el equipo, Over/Under y la línea (point). La API pone el equipo
// en «description» y Over/Under en «name»; por si viniera al revés, se aceptan las dos formas.
// which = "home" | "away"; side = quién es el local y quién el visitante (como en el hándicap).
function teamTotalsFromEvent(ev, key, which, side, wantLine) {
  const mine = which === "away" ? side.s2 : side.s1;
  const other = which === "away" ? side.s1 : side.s2;
  const byBook = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const pts = {};
    for (const oc of mk.outcomes || []) {
      const price = priceOf(oc);
      const point = pointOf(oc);
      if (!oc || price === null || point === null) continue;
      let col = overUnder(oc.name);
      let who = oc.description;
      if (!col) {
        col = overUnder(oc.description);
        who = oc.name;
      }
      if (!col || !who) continue;
      if (mine(who) < side.min || mine(who) <= other(who)) continue; // tiene que ser ESTE equipo, no su rival
      (pts[point] = pts[point] || {})[col] = price;
    }
    if (Object.keys(pts).length) byBook[bookOf(bm)] = pts;
  }
  return pickLine(byBook, ["MAS", "MENOS"], wantLine, true);
}

// Hándicap: la línea es la del LOCAL (-1.5 = el local da 1.5); el visitante tiene la contraria.
function spreadsFromEvent(ev, key, side, wantLine) {
  const byBook = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const outs = (mk.outcomes || []).filter(oc => oc && oc.name && priceOf(oc) !== null && pointOf(oc) !== null);
    const names = [...new Set(outs.map(oc => oc.name))];
    if (names.length !== 2) continue;
    const pair = assignPair(names[0], names[1], side);
    if (!pair) continue;
    const pts = {};
    for (const oc of outs) {
      if (oc.name !== pair[0]) continue;
      const p = pointOf(oc);
      const other = outs.find(x => x.name === pair[1] && Math.abs(pointOf(x) + p) < 1e-9);
      if (other) pts[p] = { "1": priceOf(oc), "2": priceOf(other) };
    }
    if (Object.keys(pts).length) byBook[bookOf(bm)] = pts;
  }
  return pickLine(byBook, ["1", "2"], wantLine, true);
}

// Ganador (2 opciones) o 1X2 (3 opciones): "1" es el local y "2" el visitante.
function h2hFromEvent(ev, key, side) {
  const found = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    let draw = null;
    const sides = [];
    for (const oc of mk.outcomes || []) {
      const price = priceOf(oc);
      if (price === null) continue;
      const nm = norm(oc.name);
      if (nm === "draw" || nm === "empate" || nm === "tie") draw = price;
      else sides.push({ name: oc.name, price });
    }
    if (sides.length !== 2) continue;
    const pair = assignPair(sides[0].name, sides[1].name, side);
    if (!pair) continue;
    const price = n => sides.find(x => x.name === n).price;
    const o = { "1": price(pair[0]), "2": price(pair[1]) };
    if (draw !== null) o.X = draw;
    found[bookOf(bm)] = o;
  }
  const books = Object.values(found);
  const three = books.length > 0 && books.every(o => o.X);
  if (!three) for (const o of books) delete o.X;
  return { cuotas: topBooks(found), cols: three ? ["1", "X", "2"] : ["1", "2"] };
}

// Ambos equipos marcan: "Yes" / "No".
function bttsFromEvent(ev, key) {
  const found = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const o = {};
    for (const oc of mk.outcomes || []) {
      const price = priceOf(oc);
      const nm = norm(oc && oc.name);
      if (price === null) continue;
      if (nm === "yes" || nm === "si") o.SI = price;
      else if (nm === "no") o.NO = price;
    }
    if (o.SI && o.NO) found[bookOf(bm)] = o;
  }
  return { cuotas: topBooks(found) };
}

// "Arsenal or Draw" → "1X", "Draw or Chelsea" → "X2", "Arsenal or Chelsea" → "12" (también "1X", "X2", "12" tal cual).
function dcKey(name, side) {
  const raw = String(name || "");
  const direct = norm(raw).toUpperCase().replace(/ /g, "");
  if (direct === "1X" || direct === "X2" || direct === "12") return direct;
  const parts = raw.split(/\s+or\s+|\s+o\s+|\s*\/\s*/i).map(s => s.trim()).filter(Boolean);
  if (parts.length !== 2) return null;
  let draw = false;
  const teams = [];
  for (const p of parts) {
    const np = norm(p);
    if (np === "draw" || np === "tie" || np === "empate" || np === "x") draw = true;
    else teams.push(p);
  }
  const sideOf = p => {
    const w = norm(p);
    if (w === "home" || w === "local") return 1;
    if (w === "away" || w === "visitante") return 2;
    const a = side.s1(p);
    const b = side.s2(p);
    if (a >= side.min && a > b) return 1;
    if (b >= side.min && b > a) return 2;
    return 0;
  };
  if (draw && teams.length === 1) {
    const s = sideOf(teams[0]);
    return s === 1 ? "1X" : s === 2 ? "X2" : null;
  }
  if (!draw && teams.length === 2) {
    const s = teams.map(sideOf).sort();
    return s[0] === 1 && s[1] === 2 ? "12" : null;
  }
  return null;
}

function dcFromEvent(ev, key, side) {
  const found = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const o = {};
    for (const oc of mk.outcomes || []) {
      const price = priceOf(oc);
      const k = price === null ? null : dcKey(oc && oc.name, side);
      if (k) o[k] = price;
    }
    if (o["1X"] && o["12"] && o["X2"]) found[bookOf(bm)] = o;
  }
  return { cuotas: topBooks(found) };
}

// Jugador: lo que escribió el usuario contra los nombres de The Odds API (sin tildes, sin Jr./III, con iniciales).
const NAME_SUFFIX = new Set(["jr", "sr", "ii", "iii", "iv"]);
const playerTokens = s => norm(s).split(" ").filter(w => w && !NAME_SUFFIX.has(w));

function matchPlayer(query, names) {
  const q = playerTokens(query);
  if (!q.length) return { none: true };
  const list = names.map(n => ({ n, t: playerTokens(n) }));
  const exact = list.filter(x => x.t.join(" ") === q.join(" "));
  if (exact.length === 1) return { name: exact[0].n };
  const hits = list.filter(x =>
    q.every(w => x.t.some(tok => tok === w || (w.length === 1 && tok.startsWith(w)) || (w.length >= 4 && tok.startsWith(w))))
  );
  if (hits.length === 1) return { name: hits[0].n };
  if (hits.length > 1) return { ambiguous: hits.map(h => h.n).slice(0, 4) };
  return { none: true };
}

// Props de jugador: cada resultado trae el nombre del jugador en "description", "Over"/"Under" en "name" y la línea en "point".
function propFromEvent(ev, key, query, wantLine) {
  const players = new Set();
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    for (const oc of mk.outcomes || []) if (oc && oc.description) players.add(String(oc.description));
  }
  if (!players.size) return { cuotas: {}, sinMercado: true };
  const m = matchPlayer(query, [...players]);
  if (!m.name) return { cuotas: {}, jugadores: [...players].slice(0, 6), ambiguos: m.ambiguous || null };
  const byBook = {};
  for (const bm of ev.bookmakers || []) {
    const mk = marketOf(bm, key);
    if (!mk) continue;
    const pts = {};
    for (const oc of mk.outcomes || []) {
      if (!oc || String(oc.description) !== m.name) continue;
      const price = priceOf(oc);
      const point = pointOf(oc);
      const col = overUnder(oc.name);
      if (price === null || point === null || !col) continue;
      (pts[point] = pts[point] || {})[col] = price;
    }
    if (Object.keys(pts).length) byBook[bookOf(bm)] = pts;
  }
  const r = pickLine(byBook, ["MAS", "MENOS"], wantLine, false);
  const two = Object.values(r.cuotas).some(o => o.MENOS);
  return { ...r, jugador: m.name, cols: two ? ["MAS", "MENOS"] : ["MAS"] };
}

// Si las cuotas se demoran, el análisis sigue sin ellas (así no se agota el tiempo de la función).
function withDeadline(promise, ms, fallback) {
  let timer;
  const late = new Promise(resolve => { timer = setTimeout(() => resolve(fallback), ms); });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

// Probabilidad implícita media de cada opción SIN el margen de la casa (1/cuota ajustada para que sume 100), en %.
// total = lo que suman las opciones: 1 cuando solo una puede cumplirse (ganador, 1X2, más / menos, hándicap, ambos marcan);
// 2 en la doble oportunidad, donde cada resultado está en dos de las tres opciones (1X + 12 + X2 = 200 %).
function impliedProbs(cuotas, cols, total = 1) {
  if (!cols || cols.length < 2) return null;
  const acc = {};
  let n = 0;
  for (const o of Object.values(cuotas || {})) {
    if (!cols.every(c => o[c] > 1)) continue;
    const inv = cols.map(c => 1 / o[c]);
    const tot = inv.reduce((a, b) => a + b, 0);
    cols.forEach((c, i) => { acc[c] = (acc[c] || 0) + (inv[i] / tot) * total; });
    n++;
  }
  if (!n) return null;
  return Object.fromEntries(cols.map(c => [c, Math.round((acc[c] / n) * 1000) / 10]));
}

// Lo que suman las probabilidades de las opciones de un mercado (para impliedProbs).
const impliedTotal = mk => (mk && mk.kind === "dc" && !mk.ref3 ? 2 : 1);

// De un 1X2 (en %) a las tres dobles oportunidades, con su cuota justa. Es una REFERENCIA, no una cuota de una casa.
function dcFrom3way(p) {
  if (!p || !(p["1"] >= 0) || !(p.X >= 0) || !(p["2"] >= 0)) return null;
  const prob = { "1X": p["1"] + p.X, "12": p["1"] + p["2"], "X2": p.X + p["2"] };
  const out = {};
  for (const [k, v] of Object.entries(prob)) {
    const pct = Math.round(v * 10) / 10;
    out[k] = { probabilidad_pct: pct, cuota_justa: pct > 0 ? Math.round((100 / pct) * 100) / 100 : null };
  }
  return out;
}

// Cuotas del mercado elegido para un partido. Nunca lanza error: si no hay cuotas, el análisis sigue sin ellas y se dice por qué.
//   ctx = { sportKey, matchEvent(eventos) → evento, side, line, player }
// Gasto de créditos: un mercado destacado = 1 crédito por región (y se comparte con todos los partidos de esa liga durante
// 5 minutos); un mercado adicional o de jugador = 1 crédito por región SOLO si The Odds API trae datos (la lista de
// partidos no gasta nada).
async function marketOdds(mk, ctx) {
  const out = { cuotas: {}, cols: null, labels: null, linea: null, jugador: null, mercado: null, avisos: [], notas: [] };
  const o = mk.odds;
  if (!o) {
    out.avisos.push("Sin cuotas: " + (mk.noOdds || "The Odds API no ofrece este mercado") + ". El análisis sigue sin cuotas.");
    return out;
  }
  if (!process.env.ODDS_API_KEY) {
    out.avisos.push("Sin cuotas: falta la variable ODDS_API_KEY en Vercel (se saca gratis en the-odds-api.com).");
    return out;
  }
  if (!ctx.sportKey) {
    out.avisos.push("Sin cuotas: The Odds API no cubre la competición de este partido.");
    return out;
  }
  const regions = o.src === "event"
    ? (o.props ? regionsFrom(process.env.ODDS_PROPS_REGIONS, "us") : regionsFrom(process.env.ODDS_REGIONS, "eu"))
    : null;

  const fetchEvent = async () => {
    if (o.src === "board") {
      const board = await oddsBoard(ctx.sportKey, o.key);
      return { ev: ctx.matchEvent(board.events), remaining: board.remaining };
    }
    const hit = ctx.matchEvent(await oddsEvents(ctx.sportKey));
    if (!hit || hit.id === null || hit.id === undefined) return { ev: null, remaining: null };
    const full = await oddsEventMarket(ctx.sportKey, hit.id, o.key, regions);
    return { ev: full.event, remaining: full.remaining };
  };

  let got;
  try {
    got = await withDeadline(fetchEvent(), 16000, "timeout");
  } catch (e) {
    out.avisos.push("Sin cuotas de este mercado. " + redactSecrets(e && e.message));
    return out;
  }
  if (got === "timeout") {
    out.avisos.push("The Odds API tardó demasiado en responder: el análisis sigue sin cuotas. Intenta de nuevo en un momento.");
    return out;
  }
  if (!got.ev) {
    out.avisos.push("The Odds API aún no publica cuotas para este partido (suelen aparecer pocos días antes).");
    return out;
  }

  let r;
  if (mk.kind === "total" && mk.team) r = teamTotalsFromEvent(got.ev, o.key, mk.team, ctx.side, ctx.line);
  else if (mk.kind === "total") r = totalsFromEvent(got.ev, o.key, ctx.line);
  else if (mk.kind === "handicap") r = spreadsFromEvent(got.ev, o.key, ctx.side, ctx.line);
  else if (mk.kind === "btts") r = bttsFromEvent(got.ev, o.key);
  else if (mk.kind === "dc") r = mk.ref3 ? h2hFromEvent(got.ev, o.key, ctx.side) : dcFromEvent(got.ev, o.key, ctx.side);
  else if (mk.kind === "prop") r = propFromEvent(got.ev, o.key, ctx.player, ctx.line);
  else r = h2hFromEvent(got.ev, o.key, ctx.side);

  const where = regions ? " (se buscó en las casas de la región «" + regions + "»; se cambia con " + (o.props ? "ODDS_PROPS_REGIONS" : "ODDS_REGIONS") + ")" : "";
  if (got.remaining !== null && got.remaining <= 50)
    out.notas.push("Te quedan " + got.remaining + " créditos de The Odds API este mes (500 gratis; se renuevan el día 1).");

  if (r.sinMercado) {
    out.avisos.push("The Odds API no tiene cuotas de «" + mk.label + "» para este partido" + where + ".");
    return out;
  }
  if (mk.kind === "prop" && !r.jugador) {
    out.avisos.push(
      r.ambiguos
        ? "«" + ctx.player + "» puede ser " + r.ambiguos.join(" o ") + ". Escribe el nombre completo del jugador para ver sus cuotas."
        : "No hay cuotas de «" + ctx.player + "» en este partido. Jugadores con cuotas: " + (r.jugadores || []).join(", ") + ". Revisa cómo escribiste el nombre."
    );
    return out;
  }
  if (!Object.keys(r.cuotas).length) {
    out.avisos.push("The Odds API aún no tiene cuotas de «" + mk.label + "» para este partido" + where + ".");
    return out;
  }
  if (r.exact === false) {
    out.avisos.push(
      "Las casas de The Odds API no ofrecen la línea " + signed(ctx.line) + " (la principal es " + signed(r.principal) + "): no muestro cuotas " +
      "para no mezclar líneas. Deja la línea vacía para analizar con la principal."
    );
    return out;
  }

  out.cuotas = r.cuotas;
  out.linea = r.linea !== undefined ? r.linea : null;
  out.jugador = r.jugador || null;
  if (mk.kind === "total" || mk.kind === "prop") {
    out.cols = r.cols || OU;
    out.labels = { MAS: "Más " + out.linea, MENOS: "Menos " + out.linea };
    out.mercado = mk.label + (out.jugador ? " · " + out.jugador : "") + " · línea " + out.linea;
  } else if (mk.kind === "handicap") {
    out.cols = ["1", "2"];
    out.labels = { "1": "Local " + signed(out.linea), "2": "Visitante " + signed(-out.linea) };
    out.mercado = mk.label + " · local " + signed(out.linea) + " / visitante " + signed(-out.linea);
  } else if (mk.kind === "btts") {
    out.cols = ["SI", "NO"];
    out.labels = { SI: "Sí", NO: "No" };
    out.mercado = mk.label;
  } else if (mk.kind === "dc") {
    out.cols = mk.ref3 ? r.cols || ["1", "X", "2"] : ["1X", "12", "X2"];
    out.mercado = mk.ref3 ? "Resultado 1X2 a 60 minutos (base para calcular la doble oportunidad; no es una cuota de doble oportunidad)" : mk.label;
  } else {
    out.cols = r.cols || mk.cols;
    out.mercado = mk.label;
  }
  return out;
}

// El mercado de siempre (ganador / 1X2): lo resuelve el código propio de cada deporte. Los demás van por marketOdds.
const isBaseMarket = mk => !mk || (!!mk.odds && mk.odds.src === "board" && mk.odds.key === "h2h");

// Cuotas de OTRO mercado del MISMO partido (para el pick alternativo). Cada loader le pasa su propia función de cuotas
// (fetchOdds), que ya sabe encontrar el partido en The Odds API. Devuelve la misma forma que marketOdds; el ganador / 1X2
// (que no pasa por marketOdds) se completa con sus columnas. Pide la línea principal de las casas (line = null).
async function altMarketOdds(fetchOdds, m, line, base) {
  const od = await fetchOdds({ mk: m, line: line === undefined ? null : line, player: "" });
  if (isBaseMarket(m) && od && od.cuotas && Object.keys(od.cuotas).length)
    return { ...od, cols: base.cols, mercado: base.mercado, labels: null, linea: null };
  return od;
}

// Nunca lanza error: si no hay cuotas, el análisis sigue sin ellas y se explica por qué.
async function fdOdds(fixture, t1, t2, mkc) {
  if (mkc && !isBaseMarket(mkc.mk)) {
    const comp = compPorCodigo(fixture.competition && fixture.competition.code);
    return marketOdds(mkc.mk, {
      sportKey: comp ? comp.odds : null,
      matchEvent: evs => findOddsEvent(evs, fixture, t1, t2),
      side: { s1: n => teamSim(t1, n), s2: n => teamSim(t2, n), min: 50 },
      line: mkc.line,
      player: mkc.player
    });
  }
  const out = { cuotas: {}, avisos: [], notas: [] };
  const code = fixture.competition && fixture.competition.code;
  const comp = compPorCodigo(code);
  // Primero la liga: las de football-data.co.uk sin plan gratis no tienen clave de The Odds API verificada, así que
  // su aviso es "sin cuotas" aunque la variable exista (no "falta la variable").
  if (!comp || !comp.odds) {
    out.avisos.push("Sin cuotas: The Odds API no cubre la competición de este partido.");
    return out;
  }
  if (!process.env.ODDS_API_KEY) {
    out.avisos.push("Sin cuotas: falta la variable ODDS_API_KEY en Vercel (se saca gratis en the-odds-api.com).");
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

async function loadFootballFD(cfg, { team1, team2, league, mkc }) {
  const now = new Date();
  const nowMs = now.getTime();

  /* 1. Equipos */
  const found = await fdResolveTeams(team1, team2, league);
  let t1 = found.t1;
  let t2 = found.t2;
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);
  const avisos = [...found.notes];
  // Ligas de football-data.co.uk sin plan gratis: sus partidos y cruces vienen de ese sitio, no de football-data.org.
  const ligaTexto = competitionFromText(league);
  const esEmu = !!(ligaTexto && ligaTexto.emu);
  const fuente = esEmu ? "football-data.co.uk" : "football-data.org";

  /* 2. Partidos de cada equipo → últimos 5 terminados (dato imprescindible: si falla, se corta) */
  const [h1, h2] = await Promise.all([fdTeamMatches(t1.id, now), fdTeamMatches(t2.id, now)]);
  const rows1 = fdLastFive(h1.matches);
  const rows2 = fdLastFive(h2.matches);
  // Si la consulta falló (tiempo agotado o límite de consultas), no es que el equipo "no tenga partidos".
  const noRows = (t, h) => h.incomplete
    ? new AppError(
        fuente + " no pudo traer los partidos de " + t.name +
        " ahora mismo (se pasó del tiempo o llegó al límite de consultas). Espera un minuto y vuelve a intentar.",
        504
      )
    : new AppError(fuente + " no tiene partidos recientes de " + t.name + ".", 422);
  if (!rows1.length) throw noRows(t1, h1);
  if (!rows2.length) throw noRows(t2, h2);
  /* 2b. Córners, tarjetas y remates del CSV de football-data.co.uk, liga por liga (si falla, el análisis sigue sin ellos) */
  const codigosCsv = [...new Set([...rows1, ...rows2].map(m => m.competition && m.competition.code).filter(c => ligaCsv(c)))];
  const indicesCsv = {};
  await Promise.all(codigosCsv.map(async codigo => {
    try {
      indicesCsv[codigo] = await memo("csv:" + codigo + ":" + temporadasCsv(nowMs).join("-"), CSV_CACHE_MS, () => cargarPartidosCsv(codigo, nowMs));
    } catch (e) {
      avisos.push(
        "No pude leer football-data.co.uk (" + ((e && e.message) || "error desconocido") + "): " +
        "córners, tarjetas y remates de " + ligaCsv(codigo).nombre + " no tienen datos en este análisis."
      );
    }
  }));
  const extFn = (m, id) => {
    if (m.csvStats) return extEmu(m, id); // liga sin plan gratis: sus estadísticas vienen en el propio partido
    const c = m.competition && m.competition.code;
    return indicesCsv[c] ? extCsvDePartido(c, indicesCsv[c], m, id) : null;
  };
  let s1 = summarizeFd(rows1, t1.id, extFn);
  let s2 = summarizeFd(rows2, t2.id, extFn);
  for (const codigo of Object.keys(indicesCsv)) {
    const terminados = [...new Map([...rows1, ...rows2]
      .filter(m => m.competition && m.competition.code === codigo && isFdFinished(m))
      .map(m => [m.id, m])).values()];
    const sin = terminados.filter(m => !extCsvDePartido(codigo, indicesCsv[codigo], m, m.homeTeam.id));
    const nombre = ligaCsv(codigo).nombre;
    if (sin.length)
      avisos.push(
        "No pude cruzar con football-data.co.uk estos partidos de " + nombre + " (no están o el marcador no coincide): " +
        sin.slice(0, 4).map(m => m.homeTeam.name + " " + m.score.fullTime.home + "-" + m.score.fullTime.away + " " + m.awayTeam.name).join("; ") +
        (sin.length > 4 ? " y " + (sin.length - 4) + " más" : "") + ". Sus córners, tarjetas y remates no se cuentan."
      );
    if (terminados.length > sin.length)
      avisos.push(
        "Córners, tarjetas y remates de " + nombre + " vienen de football-data.co.uk (tarjeta amarilla = 1, roja = 2). " +
        "Los fueras de juego no están en esa fuente."
      );
  }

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
  let odds = null; // lo que devolvió fdOdds (columnas, línea, jugador…)
  const notas = [];
  if (!fixture) {
    avisos.push(
      esEmu
        ? "football-data.co.uk no trae un partido próximo entre ambos: las ligas de otros países no tienen calendario " +
          "y las europeas lo traen solo unas semanas. El análisis usa solo la forma reciente y no incluye cuotas."
        : "No hay un partido próximo programado entre ambos en football-data.org (solo cubre " + FD_COVERAGE +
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
    const od = await fdOdds(fixture, t1, t2, mkc);
    cuotas = od.cuotas;
    odds = od;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }

  // Sin próximo partido, la competición se toma de la liga escrita (así no se pierde el nombre en la respuesta).
  const comp = fixture ? fixture.competition : (ligaTexto ? { name: ligaTexto.nombre } : null);
  const other = !!mkc && !isBaseMarket(mkc.mk); // un mercado distinto al 1X2
  return {
    t1, t2, s1, s2, avisos, notas, prediccion: null, cuotas, planLimited: false,
    marketAware: true,
    // Cuotas de los OTROS mercados de este mismo partido (pick alternativo); sin partido próximo no hay.
    altOdds: fixture
      ? (m, line) => altMarketOdds(mk2 => fdOdds(fixture, t1, t2, mk2), m, line, { cols: ["1", "X", "2"], mercado: "Resultado 1X2" })
      : null,
    cols: other ? (odds && odds.cols) || mkc.mk.cols : ["1", "X", "2"],
    mercadoCuotas: other ? (odds && odds.mercado) || null : "Resultado 1X2",
    labels: (odds && odds.labels) || null,
    linea: odds && odds.linea !== undefined ? odds.linea : null,
    jugador: (odds && odds.jugador) || null,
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
  // Baloncesto: puntos de la primera mitad (cuartos 1 y 2).
  let h1 = null;
  const qa = r.scores && r.scores.home;
  const qb = r.scores && r.scores.away;
  if (qa && qb && typeof qa === "object" && typeof qb === "object") {
    const v = [num(qa.quarter_1), num(qa.quarter_2), num(qb.quarter_1), num(qb.quarter_2)];
    if (v.every(x => x !== null) && v[0] + v[1] > 0 && v[2] + v[3] > 0) h1 = { home: v[0] + v[1], away: v[2] + v[3] };
  }
  // Hockey: marcador a los 60 minutos (suma de los tres períodos, sin prórroga ni penales).
  let reg = null;
  if (r.periods && typeof r.periods === "object") {
    let hh = 0;
    let aa = 0;
    let ok = true;
    for (const k of ["first", "second", "third"]) {
      const m = typeof r.periods[k] === "string" && r.periods[k].match(/^\s*(\d+)\s*-\s*(\d+)\s*$/);
      if (!m) { ok = false; break; }
      hh += parseInt(m[1], 10);
      aa += parseInt(m[2], 10);
    }
    if (ok) reg = [hh, aa];
  }
  return {
    id: r.id,
    ts: Number.isFinite(ts) ? ts : null,
    finished: done && sh !== null && sa !== null,
    upcoming: short === "NS",
    ot: short === "AOT" || /after (over)?time/i.test(long),
    so: short === "AP" || /after penalt/i.test(long),
    regEnd: short === "FT", // terminó en tiempo reglamentario
    h1, reg,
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
    const row = {
      rival: other.name,
      score: g.sh + "-" + g.sa + (g.so ? " (SO)" : g.ot ? " (OT)" : ""),
      loc: home ? "L" : "V",
      res,
      fecha: g.ts ? new Date(g.ts).toISOString().slice(0, 10) : "",
      competicion: g.liga,
      gf, gc
    };
    if (g.h1 && cfg.key === "baloncesto") row.h1 = { f: home ? g.h1.home : g.h1.away, c: home ? g.h1.away : g.h1.home };
    if (cfg.key === "hockey") {
      // Resultado a los 60 minutos (para la doble oportunidad): un partido que llega a prórroga o penales cuenta como empate.
      let r3 = null;
      if (g.reg) r3 = g.reg[0] === g.reg[1] ? "D" : (home ? g.reg[0] > g.reg[1] : g.reg[1] > g.reg[0]) ? "W" : "L";
      else if (g.ot || g.so) r3 = "D";
      else if (g.regEnd) r3 = res;
      if (r3) row.reg3 = r3;
    }
    return row;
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
const NFL_BASE = "https://api.balldontlie.io/nfl/v1"; // la NFL usa la misma clave, en otra dirección
const NBA_ODDS_KEY = "basketball_nba";
const ET_TZ = "America/New_York"; // BALLDONTLIE fecha los partidos en hora del Este de EE. UU.
const NBA_DAYS_BACK = 40;
const NBA_DAYS_AHEAD = 14;
// La línea de mercado es la referencia de la NBA: la confianza de una selección no pasa de su probabilidad sin margen
// (la de las casas) más TOLERANCIA puntos, y el sistema la recorta. Sin línea no hay referencia: la confianza se limita
// a SIN_LINEA_MAX (lo mismo que sin datos). El modelo de los últimos 40 días es contexto, no la referencia.
const NBA_LINEA = { TOLERANCIA: 5, SIN_LINEA_MAX: NO_DATA_MAX_CONF };

// conf: la confianza de la IA; implied: probabilidad sin margen de cada selección (en %), o null sin cuotas; col: la selección elegida.
// Devuelve la confianza ajustada y, si la bajó, el aviso para el usuario. Si la IA no reconoce la selección, se usa la mejor (como en hockey).
function lineaNba(conf, implied, col) {
  const probs = implied ? Object.values(implied).filter(v => Number.isFinite(v)) : [];
  if (!probs.length) {
    if (conf <= NBA_LINEA.SIN_LINEA_MAX) return { conf, alerta: null };
    return {
      conf: NBA_LINEA.SIN_LINEA_MAX,
      alerta: "Sin línea de mercado para este partido: no hay referencia para la confianza, que queda en " + NBA_LINEA.SIN_LINEA_MAX + " % como máximo."
    };
  }
  const p = Number.isFinite(implied[col]) ? implied[col] : Math.max(...probs);
  const tope = Math.min(100, Math.round(p) + NBA_LINEA.TOLERANCIA);
  if (conf <= tope) return { conf, alerta: null };
  return {
    conf: tope,
    alerta: "Confianza ajustada a la línea de mercado: de " + conf + " % a " + tope + " % (las casas dan " + Math.round(p) + " % sin margen a esa selección)."
  };
}

// ¿La liga escrita es la NBA? Sin liga se asume que sí.
function wantsNba(leagueText) {
  const t = norm(leagueText);
  if (!t) return true;
  if (/\b(g league|summer league)\b/.test(t)) return false;
  return /\bnba\b|national basketball/.test(t);
}

/* ── Cliente BALLDONTLIE ────────────────────────────────────────────── */

function bdlError(status, body, base) {
  const raw = body && (body.error || body.message);
  const detail = typeof raw === "string" ? raw.slice(0, 160) : "";
  let hint = "";
  if ((status === 401 || status === 403) && base === NFL_BASE)
    hint = "BALLDONTLIE no dejó consultar la NFL con la BALLDONTLIE_API_KEY de Vercel: revisa que esté copiada completa (sin espacios ni comillas) " +
      "y que tu cuenta de app.balldontlie.io tenga activa la NFL (el plan gratis incluye equipos y partidos).";
  else if (status === 401 || status === 403)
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
// base = la API de cada deporte (la NBA es la de siempre; la NFL tiene la suya: NFL_BASE).
async function bdlApi(path, params = {}, base = BDL_BASE) {
  const key = process.env.BALLDONTLIE_API_KEY;
  if (!key) throw new AppError("Falta la variable BALLDONTLIE_API_KEY en Vercel (gratis en app.balldontlie.io).", 500);
  const url = new URL(base + path);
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
  if (!res.ok) throw bdlError(res.status, body, base);
  if (!body || typeof body !== "object") throw new AppError("BALLDONTLIE devolvió una respuesta ilegible.", 502);
  return body;
}

// Sigue la paginación (meta.next_cursor) hasta maxPages páginas; cada página gasta una de las 5 consultas por minuto.
async function bdlList(path, params, maxPages, base = BDL_BASE) {
  const rows = [];
  let cursor = null;
  for (let page = 0; page < maxPages; page++) {
    const body = await bdlApi(path, cursor === null ? params : { ...params, cursor }, base);
    if (Array.isArray(body.data)) rows.push(...body.data);
    const next = body.meta && body.meta.next_cursor;
    if (next === undefined || next === null || next === "") return { rows, truncated: false };
    cursor = next;
  }
  return { rows, truncated: true };
}

// BALLDONTLIE puede traer el MISMO nombre en dos filas con id distinto (la franquicia actual y una fila antigua o duplicada)
// o una fila repetida por la paginación. Sin esto el bot decía «"Denver Nuggets" puede ser Denver Nuggets o Denver Nuggets».
// Se juntan en UN solo equipo: se queda la fila más completa (con conferencia y división) y, si empatan, la de id más bajo
// (las franquicias actuales van primero), y en `ids` se guardan los ids de todas las filas para pedir los partidos de cada
// una y no perder ninguno (ver mergeGameIds).
function mergeSameNameTeams(list) {
  const groups = new Map();
  for (const t of list) {
    const k = norm(t.name);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(t);
  }
  const rank = t => (t.conference ? 2 : 0) + (t.division ? 1 : 0);
  const num = v => (Number.isFinite(Number(v)) ? Number(v) : Infinity);
  return [...groups.values()].map(g => {
    const best = g.slice().sort((a, b) => rank(b) - rank(a) || num(a.id) - num(b.id))[0];
    return { ...best, ids: [...new Set([best.id, ...g.map(x => x.id)])] };
  });
}

// Todos los ids con los que la API conoce a un equipo (casi siempre uno solo).
const teamIds = t => (t.ids && t.ids.length ? t.ids : [t.id]);

// Los partidos de la versión repetida de un equipo se cuentan como del equipo que se eligió (mismo id).
function mergeGameIds(games, ...teams) {
  const map = new Map();
  for (const t of teams) for (const i of teamIds(t)) if (i !== t.id) map.set(i, t.id);
  if (!map.size) return games;
  const fix = x => (map.has(x.id) ? { ...x, id: map.get(x.id) } : x);
  return games.map(g => (map.has(g.home.id) || map.has(g.away.id) ? { ...g, home: fix(g.home), away: fix(g.away) } : g));
}

const bdlTeams = () =>
  memo("bdl:teams", 12 * 3600e3, async () => {
    const { rows } = await bdlList("/teams", {}, 2);
    const list = mergeSameNameTeams(
      rows
        .filter(t => t && t.id != null && (t.full_name || t.name))
        .map(t => ({
          id: t.id,
          name: t.full_name || [t.city, t.name].filter(Boolean).join(" "),
          shortName: t.name || "",
          tla: t.abbreviation || "",
          city: t.city || "",
          conference: t.conference || "",
          division: t.division || "",
          logo: null,
          country: null
        }))
    );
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
function pickNbaTeam(teams, input, alias = NBA_ALIAS, esCities = NBA_ES) {
  let q = " " + norm(input) + " ";
  for (const [from, to] of esCities) q = q.split(" " + from + " ").join(" " + to + " ");
  q = norm(q);
  if (!q) return null;
  q = alias[q] || (q === "la" ? "los angeles" : q);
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
  // Empatados con el MISMO nombre no es una duda: es el mismo equipo repetido en la lista (ver mergeSameNameTeams).
  const tied = [...new Map(scored.filter(x => x.s === top.s).map(x => [norm(x.t.name), x])).values()];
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
  // Puntos de la primera mitad (cuartos 1 y 2), si la API los trae y tienen sentido (no vacíos ni mayores que el marcador final).
  const q = k => (r[k] === null || r[k] === undefined || r[k] === "" ? null : Number.isFinite(Number(r[k])) ? Number(r[k]) : null);
  const [hq1, hq2, vq1, vq2] = [q("home_q1"), q("home_q2"), q("visitor_q1"), q("visitor_q2")];
  let h1 = null;
  if ([hq1, hq2, vq1, vq2].every(v => v !== null) && hq1 + hq2 > 0 && vq1 + vq2 > 0 && hq1 + hq2 <= hs && vq1 + vq2 <= vs)
    h1 = { home: hq1 + hq2, away: vq1 + vq2 };
  return {
    id: r.id, date, ts, exact, finished, upcoming,
    ot: Number(r.period) > 4,
    postseason: !!r.postseason,
    cup: !!r.ist_stage,
    home: { id: r.home_team.id, name: r.home_team.full_name || r.home_team.name || "?" },
    away: { id: r.visitor_team.id, name: r.visitor_team.full_name || r.visitor_team.name || "?" },
    hs, vs, h1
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
const nbaFinished = (games, id) =>
  games
    .filter(g => g.finished && ofTeam(g, id))
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id));
const nbaLastFive = (games, id) => nbaFinished(games, id).slice(0, 5);

function nbaRow(g, teamId) {
  const home = g.home.id === teamId;
  const gf = home ? g.hs : g.vs;
  const gc = home ? g.vs : g.hs;
  const row = {
    rival: (home ? g.away : g.home).name,
    score: g.hs + "-" + g.vs + (g.ot ? " (OT)" : ""),
    loc: home ? "L" : "V",
    res: gf > gc ? "W" : gf < gc ? "L" : "D",
    fecha: g.date,
    competicion: g.postseason ? "NBA (playoffs)" : g.cup ? "NBA Cup" : "NBA",
    gf, gc
  };
  if (g.h1) row.h1 = { f: home ? g.h1.home : g.h1.away, c: home ? g.h1.away : g.h1.home }; // primera mitad
  return row;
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
// (también sirve para la NHL, la MLB y la NFL: solo cambia la clave del deporte de The Odds API y, en la NFL, los días de margen)
async function nbaOdds(next, t1, t2, nowMs, mkc, sportKey = NBA_ODDS_KEY, maxDays = 7) {
  const out = { cuotas: {}, avisos: [], notas: [] };
  if (!process.env.ODDS_API_KEY) {
    out.avisos.push("Sin cuotas: falta la variable ODDS_API_KEY en Vercel (se saca gratis en the-odds-api.com).");
    return out;
  }
  const dias = (next.ts - nowMs) / 86400000;
  if (dias > maxDays) {
    out.avisos.push("El partido es dentro de " + Math.ceil(dias) + " días: las casas publican las cuotas solo unos días antes.");
    return out;
  }
  if (mkc && !isBaseMarket(mkc.mk))
    return marketOdds(mkc.mk, {
      sportKey,
      matchEvent: evs => findNbaOddsEvent(evs, next, t1, t2),
      side: { s1: n => (nickHit(t1, n) ? 100 : 0), s2: n => (nickHit(t2, n) ? 100 : 0), min: 50 },
      line: mkc.line,
      player: mkc.player
    });
  let board;
  try {
    board = await oddsBoard(sportKey);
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
  "En la NBA la referencia principal es la línea de mercado: 'probabilidades_implicitas_sin_margen_pct' trae la probabilidad de cada " +
  "selección sin el margen de las casas, y tu confianza parte de esa probabilidad. Los promedios de los últimos " + NBA_DAYS_BACK + " días, " +
  "la forma y el descanso son contexto: solo te alejan de la línea si lo explicas en 'razon' con un dato concreto. Tu confianza no puede " +
  "pasar de esa probabilidad + " + NBA_LINEA.TOLERANCIA + " puntos: el sistema la recorta. Si no hay cuotas, dilo en 'alertas': sin línea la confianza es baja. " +
  "En la NBA el descanso y las bajas pesan mucho: si 'descanso_y_calendario' indica que un equipo juega la segunda noche " +
  "seguida o viene de muchos partidos en pocos días, tenlo en cuenta. Los datos gratuitos NO traen lesiones, alineaciones " +
  "ni estadísticas por jugador: avísalo en 'alertas', usa solo lo que el usuario escriba en 'contexto_del_usuario' y baja la confianza.";

// Lo que la IA debe saber de la muestra de la NBA: las probabilidades usan todos los partidos de la ventana, no solo 5.
const NBA_MUESTRA =
  "La base son los partidos terminados de los últimos " + NBA_DAYS_BACK + " días de cada equipo: aun así es una muestra limitada; ";

/* ── Todo junto (misma forma de respuesta que loadFootballFD) ────────── */

async function loadNbaFree(cfg, { team1, team2, mkc }) {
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
  const all = mergeGameIds(
    await bdlWindowGames([...new Set([...teamIds(t1), ...teamIds(t2)])], addDays(today, -NBA_DAYS_BACK), addDays(today, NBA_DAYS_AHEAD)),
    t1, t2
  );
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
  let odds = null; // lo que devolvió nbaOdds (columnas, línea, jugador…)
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
    const od = await nbaOdds(next, t1, t2, nowMs, mkc);
    cuotas = od.cuotas;
    odds = od;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }

  avisos.push(
    "Sin lesiones ni alineaciones: los datos gratuitos no las incluyen y en la NBA una baja importante cambia el partido. " +
    "Si sabes de alguna, escríbela en «Contexto adicional» y vuelve a analizar."
  );

  /* 4. Base de los mercados y del modelo: TODOS los terminados de la ventana (ya descargados, sin consultas extra).
        La tabla y la forma de pantalla siguen siendo los últimos 5. */
  const rows1 = nbaFinished(all, t1.id).map(g => nbaRow(g, t1.id));
  const rows2 = nbaFinished(all, t2.id).map(g => nbaRow(g, t2.id));
  const resumenBase = (t, rows) => {
    const a = aggregate(rows);
    return { equipo: t.name, partidos: a.partidos, ganados: a.ganados, perdidos: a.perdidos, promedio_a_favor: a.prom_a, promedio_en_contra: a.prom_c };
  };
  const baseLocal = resumenBase(t1, rows1);
  const baseVisitante = resumenBase(t2, rows2);
  avisos.push(
    "Base de la NBA: " + rows1.length + " partidos terminados de " + t1.name + " y " + rows2.length + " de " + t2.name +
    " en los últimos " + NBA_DAYS_BACK + " días. La tabla y la forma de pantalla siguen siendo los últimos 5."
  );

  const ref = next ? next.date : today;
  const comp = next && next.postseason ? "NBA (playoffs)" : next && next.cup ? "NBA Cup" : "NBA";
  const other = !!mkc && !isBaseMarket(mkc.mk); // un mercado distinto al ganador del partido
  return {
    t1, t2, s1, s2, rows1, rows2, avisos, notas, prediccion: null, cuotas, planLimited: false,
    marketAware: true,
    // Cuotas de los OTROS mercados de este mismo partido (pick alternativo); sin partido próximo no hay.
    altOdds: next
      ? (m, line) => altMarketOdds(mk2 => nbaOdds(next, t1, t2, nowMs, mk2), m, line, { cols: ["1", "2"], mercado: "Ganador del partido (local / visitante)" })
      : null,
    cols: other ? (odds && odds.cols) || mkc.mk.cols : ["1", "2"],
    mercadoCuotas: other ? (odds && odds.mercado) || null : "Ganador del partido (local / visitante)",
    labels: (odds && odds.labels) || null,
    linea: odds && odds.linea !== undefined ? odds.linea : null,
    jugador: (odds && odds.jugador) || null,
    when: !next ? { fecha: null, hora: null } : next.exact ? localDateTime(new Date(next.ts).toISOString()) : { fecha: next.date, hora: null },
    estadio: null,
    competicion: comp,
    liga: { nombre: comp, logo: null },
    payloadExtra: {
      base_de_partidos: {
        nota: "Contexto, no la referencia: la referencia es la línea de mercado (probabilidades_implicitas_sin_margen_pct). " +
          "Si hay un mercado elegido (mercado_analizado), sus estadísticas usan TODOS los partidos terminados de los últimos " +
          NBA_DAYS_BACK + " días de cada equipo. La tabla y la forma de 'local' y 'visitante' muestran solo los últimos 5.",
        local: baseLocal,
        visitante: baseVisitante
      },
      descanso_y_calendario: {
        fecha_de_referencia: ref,
        nota: "Días contados con la fecha del Este de EE. UU. (ET), la que usa la NBA.",
        local: nbaRest(all, g1[0], t1.id, ref, !!next),
        visitante: nbaRest(all, g2[0], t2.id, ref, !!next)
      }
    }
  };
}

/* ══ HOCKEY (NHL) Y BÉISBOL (MLB) GRATIS ═══════════════════════════════════════
   Las dos ligas publican calendarios y marcadores en APIs abiertas que NO piden clave:
     • NHL → api-web.nhle.com (calendario completo de cada equipo en la temporada)
     • MLB → statsapi.mlb.com (calendario por fechas, con los lanzadores abridores probables)
   Los 32 equipos de la NHL y los 30 de la MLB están escritos aquí para no gastar otra consulta en buscarlos.
   Las cuotas salen de The Odds API, igual que en la NBA. Son APIs sin documentación oficial (y de uso personal, no
   comercial): si cambiaran su formato o bloquearan al servidor, el bot lo dice con un mensaje claro y, si hay una
   clave de API-Sports, prueba ahí.                                                                                  */

const NHL_BASE = "https://api-web.nhle.com/v1";
const MLB_BASE = "https://statsapi.mlb.com/api/v1";
const NHL_ODDS_KEY = "icehockey_nhl";
const MLB_ODDS_KEY = "baseball_mlb";
const MLB_DAYS_BACK = 40;
const MLB_DAYS_AHEAD = 14;
const STALE_DAYS = 21; // si el último partido terminado es más viejo que esto, la «forma reciente» ya no lo es (receso o fuera de temporada)

// [código, ciudad, apodo]
const NHL_TEAMS = [
  ["ANA", "Anaheim", "Ducks"], ["BOS", "Boston", "Bruins"], ["BUF", "Buffalo", "Sabres"], ["CGY", "Calgary", "Flames"],
  ["CAR", "Carolina", "Hurricanes"], ["CHI", "Chicago", "Blackhawks"], ["COL", "Colorado", "Avalanche"],
  ["CBJ", "Columbus", "Blue Jackets"], ["DAL", "Dallas", "Stars"], ["DET", "Detroit", "Red Wings"],
  ["EDM", "Edmonton", "Oilers"], ["FLA", "Florida", "Panthers"], ["LAK", "Los Angeles", "Kings"],
  ["MIN", "Minnesota", "Wild"], ["MTL", "Montréal", "Canadiens"], ["NSH", "Nashville", "Predators"],
  ["NJD", "New Jersey", "Devils"], ["NYI", "New York", "Islanders"], ["NYR", "New York", "Rangers"],
  ["OTT", "Ottawa", "Senators"], ["PHI", "Philadelphia", "Flyers"], ["PIT", "Pittsburgh", "Penguins"],
  ["SEA", "Seattle", "Kraken"], ["SJS", "San Jose", "Sharks"], ["STL", "St. Louis", "Blues"],
  ["TBL", "Tampa Bay", "Lightning"], ["TOR", "Toronto", "Maple Leafs"], ["UTA", "Utah", "Mammoth"],
  ["VAN", "Vancouver", "Canucks"], ["VGK", "Vegas", "Golden Knights"], ["WSH", "Washington", "Capitals"],
  ["WPG", "Winnipeg", "Jets"]
].map(([tla, city, nick]) => ({
  id: tla, tla, city, shortName: nick, name: city + " " + nick,
  logo: "https://assets.nhle.com/logos/nhl/svg/" + tla + "_light.svg", country: null
}));

// [id de la MLB, siglas, ciudad, apodo]
const MLB_TEAMS = [
  [108, "LAA", "Los Angeles", "Angels"], [109, "AZ", "Arizona", "Diamondbacks"], [110, "BAL", "Baltimore", "Orioles"],
  [111, "BOS", "Boston", "Red Sox"], [112, "CHC", "Chicago", "Cubs"], [113, "CIN", "Cincinnati", "Reds"],
  [114, "CLE", "Cleveland", "Guardians"], [115, "COL", "Colorado", "Rockies"], [116, "DET", "Detroit", "Tigers"],
  [117, "HOU", "Houston", "Astros"], [118, "KC", "Kansas City", "Royals"], [119, "LAD", "Los Angeles", "Dodgers"],
  [120, "WSH", "Washington", "Nationals"], [121, "NYM", "New York", "Mets"], [133, "ATH", "", "Athletics"],
  [134, "PIT", "Pittsburgh", "Pirates"], [135, "SD", "San Diego", "Padres"], [136, "SEA", "Seattle", "Mariners"],
  [137, "SF", "San Francisco", "Giants"], [138, "STL", "St. Louis", "Cardinals"], [139, "TB", "Tampa Bay", "Rays"],
  [140, "TEX", "Texas", "Rangers"], [141, "TOR", "Toronto", "Blue Jays"], [142, "MIN", "Minnesota", "Twins"],
  [143, "PHI", "Philadelphia", "Phillies"], [144, "ATL", "Atlanta", "Braves"], [145, "CWS", "Chicago", "White Sox"],
  [146, "MIA", "Miami", "Marlins"], [147, "NYY", "New York", "Yankees"], [158, "MIL", "Milwaukee", "Brewers"]
].map(([id, tla, city, nick]) => ({
  id, tla, city, shortName: nick, name: city ? city + " " + nick : nick,
  logo: "https://www.mlbstatic.com/team-logos/" + id + ".svg", country: null
}));

// Cómo se suele escribir → apodo oficial (todo en minúsculas y sin tildes). Solo vale si es lo ÚNICO que se escribió.
const NHL_ALIAS = {
  leafs: "maple leafs", habs: "canadiens", caps: "capitals", capitales: "capitals", pens: "penguins", pinguinos: "penguins",
  bolts: "lightning", relampagos: "lightning", tampa: "lightning", tb: "lightning", isles: "islanders", nucks: "canucks",
  preds: "predators", avs: "avalanche", jackets: "blue jackets", wings: "red wings", knights: "golden knights",
  canes: "hurricanes", sens: "senators", hawks: "blackhawks", nj: "devils", sj: "sharks",
  "utah hockey club": "mammoth", "utah hc": "mammoth", "las vegas": "golden knights", "vegas": "golden knights"
};
const MLB_ALIAS = {
  yanks: "yankees", yanquis: "yankees", "medias rojas": "red sox", redsox: "red sox", "medias blancas": "white sox",
  whitesox: "white sox", cachorros: "cubs", cubbies: "cubs", azulejos: "blue jays", jays: "blue jays", bluejays: "blue jays",
  marineros: "mariners", piratas: "pirates", bucs: "pirates", rojos: "reds", tigres: "tigers", cerveceros: "brewers",
  gigantes: "giants", cardenales: "cardinals", cards: "cardinals", bravos: "braves", filis: "phillies", phils: "phillies",
  nacionales: "nationals", nats: "nationals", rayos: "rays", tampa: "rays", reales: "royals", kansas: "royals",
  mellizos: "twins", guardianes: "guardians", angelinos: "angels", halos: "angels", stros: "astros",
  dbacks: "diamondbacks", "d backs": "diamondbacks", snakes: "diamondbacks", ari: "diamondbacks",
  as: "athletics", "a s": "athletics", atleticos: "athletics", oakland: "athletics", sacramento: "athletics",
  "west sacramento": "athletics", "o s": "orioles", birds: "orioles", rocosas: "rockies", marlines: "marlins", serpientes: "diamondbacks"
};
// Ciudades que en español o con siglas se escriben distinto.
const LEAGUE_ES = [
  ["nueva york", "new york"], ["ny", "new york"], ["nyc", "new york"], ["san luis", "st louis"], ["saint louis", "st louis"]
];

/* ── Clientes (las dos APIs son públicas: sin clave) ─────────────────── */

function leagueApiError(label, status) {
  let hint = "";
  if (status === 403) hint = "no dejó pasar la consulta desde el servidor";
  else if (status === 404) hint = "no tiene ese dato";
  else if (status === 429) hint = "recibió demasiadas consultas: espera un minuto y reintenta";
  else if (status >= 500) hint = "está con fallas: reintenta en unos minutos";
  const err = new AppError(label + " respondió con el error " + status + (hint ? " (" + hint + ")" : "") + ".", 502);
  err.apiStatus = status;
  return err;
}

async function leagueApi(label, url) {
  const get = ms => fetchWithTimeout(url, { headers: { Accept: "application/json" } }, ms, label);
  let res;
  try {
    res = await get(9000);
  } catch (e) {
    // Una sola repetición si la consulta se quedó colgada.
    if (!(e && e.timedOut)) throw e;
    res = await get(7000);
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw leagueApiError(label, res.status);
  if (!body || typeof body !== "object") throw new AppError(label + " devolvió una respuesta ilegible.", 502);
  return body;
}

const nhlApi = path => leagueApi("NHL (api-web.nhle.com)", NHL_BASE + path);
function mlbApi(path, params) {
  const url = new URL(MLB_BASE + path);
  for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, String(v));
  return leagueApi("MLB (statsapi.mlb.com)", url.toString());
}

// Textos que la NHL manda como { default: "Toronto" } (a veces con otros idiomas) o como texto simple.
const apiText = v => (typeof v === "string" ? v : v && typeof v === "object" ? String(v.default || v.en || "") : "");

function wantsNhl(leagueText) {
  const t = norm(leagueText);
  return !t || /\bnhl\b|national hockey/.test(t);
}
function wantsMlb(leagueText) {
  const t = norm(leagueText);
  if (!t) return true;
  if (/\b(milb|minor|triple a|aaa|double a)\b/.test(t)) return false;
  return /\bmlb\b|major league baseball|grandes ligas/.test(t);
}

/* ── NHL: partidos ─────────────────────────────────────────────────────── */

const NHL_BY_TLA = new Map(NHL_TEAMS.map(t => [t.tla, t]));

function nhlSide(t) {
  const tla = String((t && t.abbrev) || "").toUpperCase();
  if (!tla) return null;
  const known = NHL_BY_TLA.get(tla);
  const name = known
    ? known.name
    : [apiText(t.placeName) || apiText(t.city), apiText(t.commonName) || apiText(t.name)].filter(Boolean).join(" ") || tla;
  return { id: tla, name };
}

// gameState: FUT / PRE = por jugar; LIVE / CRIT = en juego; OFF / FINAL = terminado. gameType: 1 pretemporada, 2 temporada, 3 playoffs.
function nhlGame(r) {
  if (!r || r.id == null || !r.homeTeam || !r.awayTeam) return null;
  const home = nhlSide(r.homeTeam);
  const away = nhlSide(r.awayTeam);
  if (!home || !away) return null;
  const state = String(r.gameState || "").toUpperCase();
  const sched = String(r.gameScheduleState || "OK").toUpperCase(); // OK, PPD (pospuesto), CNCL…
  const hs = num(r.homeTeam.score);
  const vs = num(r.awayTeam.score);
  const finished = (state === "OFF" || state === "FINAL") && hs !== null && vs !== null && hs !== vs;
  const upcoming = (state === "FUT" || state === "PRE") && sched === "OK";
  const startMs = Date.parse(r.startTimeUTC);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.gameDate || "")) ? r.gameDate : Number.isFinite(startMs) ? etDate(startMs) : null;
  if (!date) return null;
  const exact = Number.isFinite(startMs);
  const last = String(
    (r.gameOutcome && r.gameOutcome.lastPeriodType) || (r.periodDescriptor && r.periodDescriptor.periodType) || ""
  ).toUpperCase(); // REG = tiempo reglamentario, OT = prórroga, SO = penales
  return {
    id: Number(r.id), date, ts: exact ? startMs : Date.parse(date + "T23:59:00Z"), exact, finished, upcoming,
    type: Number(r.gameType) || 0,
    last: last === "REG" || last === "OT" || last === "SO" ? last : "",
    ot: last === "OT", so: last === "SO",
    venue: apiText(r.venue) || null,
    home, away, hs, vs
  };
}

// Todo el calendario del equipo (terminados y por jugar), en una sola consulta que se guarda 5 minutos.
const nhlSeasonGames = tla =>
  memo("nhl:season:" + tla, 5 * 60e3, async () => {
    const body = await nhlApi("/club-schedule-season/" + encodeURIComponent(tla) + "/now");
    if (!Array.isArray(body.games)) throw new AppError("NHL (api-web.nhle.com) devolvió el calendario de " + tla + " en un formato que no reconozco.", 502);
    return body.games.map(nhlGame).filter(Boolean);
  });

/* ── NHL: bajas oficiales del partido (jugadores que no van a jugar) ──────
   La NHL publica en cada partido la lista de bajas de cada equipo («scratches»). Solo se llena cuando la NHL la publica:
   antes viene vacía, y eso NO quiere decir que no haya bajas. La NHL no dice el motivo de cada baja. */

const NHL_BAJAS_MS = 5000; // si la NHL tarda más, el análisis sigue sin las bajas (no se alarga)

// Nunca lanza error: si la consulta falla, devuelve estado «no_disponible» y el análisis sigue sin esa lista.
async function nhlBajasOficiales(next) {
  const nombre = p => [apiText(p && p.firstName), apiText(p && p.lastName)].filter(Boolean).join(" ").trim();
  const url = NHL_BASE + "/gamecenter/" + encodeURIComponent(String(next.id)) + "/right-rail";
  try {
    const res = await fetchWithTimeout(url, { headers: { Accept: "application/json" } }, NHL_BAJAS_MS, "NHL (api-web.nhle.com)");
    const body = await res.json().catch(() => null);
    if (!res.ok) return { estado: "no_disponible", motivo: "la NHL respondió con el error " + res.status };
    const info = body && body.gameInfo;
    if (!info || !info.homeTeam || !info.awayTeam || !Array.isArray(info.homeTeam.scratches) || !Array.isArray(info.awayTeam.scratches))
      return { estado: "no_disponible", motivo: "la NHL devolvió un formato que no reconozco" };
    const local = info.homeTeam.scratches.map(nombre).filter(Boolean);
    const visitante = info.awayTeam.scratches.map(nombre).filter(Boolean);
    return { estado: local.length || visitante.length ? "publicadas" : "sin_bajas_publicadas", local, visitante };
  } catch (e) {
    const motivo = e && e.timedOut ? "la NHL tardó más de " + Math.round(NHL_BAJAS_MS / 1000) + " s" : "no se pudo conectar con la NHL";
    return { estado: "no_disponible", motivo };
  }
}

// Lo que recibe la IA («bajas_oficiales») y lo que ve el usuario en las alertas. t1 es el local y t2 el visitante.
function nhlBajasPayload(b, t1, t2, avisos) {
  const fuente = "NHL (api-web.nhle.com), lista de bajas del partido";
  const nota =
    "Son jugadores que la NHL marcó como no disponibles para este partido (lesionados, suspendidos o sin uso). " +
    "La NHL no dice el motivo: no lo inventes. Trátalos como dato confirmado y menciónalos en 'alertas'. " +
    "Si las listas vienen vacías, la NHL aún no las publica o no hay bajas: no digas que no hay bajas.";
  if (b.estado === "no_disponible") {
    avisos.push("No pude consultar las bajas oficiales de la NHL: " + b.motivo + ". El análisis sigue sin ese dato.");
    return { estado: b.estado, fuente, nota, local: { equipo: t1.name, bajas: null }, visitante: { equipo: t2.name, bajas: null } };
  }
  if (b.estado === "sin_bajas_publicadas") {
    avisos.push("La NHL todavía no publica bajas para este partido. Una lista vacía no quiere decir que no haya bajas: vuelve a analizar más tarde.");
  } else {
    const partes = [];
    if (b.local.length) partes.push(t1.name + ": " + b.local.join(", "));
    if (b.visitante.length) partes.push(t2.name + ": " + b.visitante.join(", "));
    avisos.push("Bajas oficiales de la NHL para este partido. " + partes.join(". ") + ". La NHL no dice el motivo de cada baja.");
  }
  return { estado: b.estado, fuente, nota, local: { equipo: t1.name, bajas: b.local }, visitante: { equipo: t2.name, bajas: b.visitante } };
}

function nhlRow(g, teamId) {
  const home = g.home.id === teamId;
  const gf = home ? g.hs : g.vs;
  const gc = home ? g.vs : g.hs;
  const res = gf > gc ? "W" : "L";
  const row = {
    rival: (home ? g.away : g.home).name,
    score: g.hs + "-" + g.vs + (g.so ? " (SO)" : g.ot ? " (OT)" : ""),
    loc: home ? "L" : "V",
    res,
    fecha: g.date,
    competicion: g.type === 3 ? "NHL (playoffs)" : "NHL",
    gf, gc,
    // Goles del tiempo reglamentario: el marcador oficial suma el gol de la prórroga o de los penales al ganador,
    // y el perdedor lo recibe como goles en contra. Esta es la base del modelo de hockey (ver HOCKEY).
    regF: gf - (res === "W" && (g.ot || g.so) ? 1 : 0),
    regC: gc - (res === "L" && (g.ot || g.so) ? 1 : 0)
  };
  if (g.last) row.reg3 = g.ot || g.so ? "D" : res; // a los 60 minutos: prórroga o penales = empate
  if (g.so) row.pen = res; // ganó (W) o perdió (L) en los penales: el marcador oficial suma ese gol al ganador
  return row;
}

/* ── HOCKEY: base estadística y modelo de probabilidades ───────────────────
   Con 5 partidos el resultado de un equipo dice muy poco, y en el hockey un partido tiene muchísima varianza.
   Por eso el ganador, el hándicap (puck line), el total y la doble oportunidad a 60 minutos se analizan así:
     1. Base: hasta HOCKEY.VENTANA partidos por equipo, con más peso a los recientes (la mitad de peso cada
        HOCKEY.VIDA_MEDIA partidos). La forma de 5 partidos sigue en pantalla, pero ya no decide.
     2. Los goles se ajustan hacia el promedio de la liga (HOCKEY.PRIOR_K partidos «virtuales»): con poca muestra,
        un equipo se parece a la liga.
     3. Con los goles esperados (Poisson) sale la probabilidad de cada selección. Los empates a 60 minutos y la
        prórroga o los penales se calibran con HOCKEY.EMPATE_60 y HOCKEY.GOL_PRORROGA.
     4. Los totales se encogen hacia lo que daría el promedio de la liga (HOCKEY.TOTAL_BETA): en la validación el
        modelo no supera a la tasa histórica en totales.
     5. La confianza de un pick no puede pasar de la probabilidad del modelo + HOCKEY.TOLERANCIA (ver el handler).
   Los valores están calibrados con temporadas 2022-23 a 2025-26 y validados caminando hacia adelante (ver README). */
const HOCKEY = {
  VENTANA: 30,        // partidos terminados por equipo que usa la base
  VIDA_MEDIA: 40,     // partidos hasta que el peso de un resultado baja a la mitad (con 30 partidos pesan casi igual)
  PRIOR_K: 20,        // partidos «virtuales» con el promedio de la liga (más alto = más se parece a la liga)
  GOLES_LIGA: 3.0,    // goles por equipo y partido en tiempo reglamentario (medido: 3.00 en 2022-23 a 2025-26)
  VENTAJA_LOCAL: 0.3, // ventaja del local en goles esperados (+0.15 para el local, −0.15 para el visitante)
  EMPATE_60: 0.22,    // proporción de partidos empatados a 60 minutos (van a prórroga o penales; medido: 22 %)
  GOL_PRORROGA: 0.15, // proporción de partidos que se deciden con gol en prórroga (ese gol suma al total)
  TOTAL_BETA: 0.6,    // peso del modelo en los totales (1 = sin encoger hacia la liga); elegido en la validación
  TOLERANCIA: 5,      // puntos que la confianza puede pasar de la probabilidad del modelo
  STAKE_MIN: 60       // desde este % (modelo y confianza) el stake pasa de 1 a 2 unidades
};
const HOCKEY_MAX_GOALS = 15; // por encima de esto la probabilidad de un equipo es despreciable

// Textos para la IA y para las alertas. Solo se usan cuando hay modelo, es decir, con los datos de la NHL.
const HOCKEY_MUESTRA =
  "La base son hasta " + HOCKEY.VENTANA + " partidos por equipo, con más peso a los recientes: aun así es una muestra limitada; ";
const HOCKEY_MODELO_NOTE =
  "Hay un bloque 'modelo_del_partido' y, en el mercado, 'probabilidad_modelo_pct': son las probabilidades (en %) de cada selección según un modelo " +
  "de goles con los partidos recientes de cada equipo, ajustado hacia el promedio de la liga (la ventaja de local, si la hay, está en 'ajustes'). Úsalas como ancla: tu confianza " +
  "para la selección que eliges no puede pasar de su probabilidad + " + HOCKEY.TOLERANCIA + " (el sistema la recorta si lo haces). " +
  "Si el modelo da casi 50 % a las dos opciones, la confianza honesta es baja. " +
  "El stake (unidades) lo fija el sistema con una regla fija: no lo menciones en la razón.";
const HOCKEY_AVISO =
  "Base de hockey: hasta " + HOCKEY.VENTANA + " partidos por equipo, con más peso a los recientes y ajustados hacia el promedio de la liga. " +
  "La confianza no pasa de la probabilidad del modelo + " + HOCKEY.TOLERANCIA + " puntos.";

// Poisson: probabilidades de k = 0..n goles, con lambda = goles esperados.
function poissonPmf(lambda, n) {
  const p = [Math.exp(-lambda)];
  for (let k = 1; k <= n; k++) p.push((p[k - 1] * lambda) / k);
  return p;
}

// Goles por partido de un equipo (el más reciente primero), con peso decreciente y ajustados hacia el promedio de la liga.
function hockeyRates(rows) {
  let peso = 0;
  let gf = 0;
  let gc = 0;
  rows.forEach((r, i) => {
    const w = Math.pow(0.5, i / HOCKEY.VIDA_MEDIA);
    peso += w;
    gf += w * r.regF;
    gc += w * r.regC;
  });
  const k = HOCKEY.PRIOR_K;
  const mu = HOCKEY.GOLES_LIGA;
  return {
    peso,
    anota: (gf + k * mu) / (peso + k),
    recibe: (gc + k * mu) / (peso + k),
    anota_con_peso: peso ? gf / peso : null,
    recibe_con_peso: peso ? gc / peso : null
  };
}

// Probabilidad de más de (MAS) o menos de (MENOS) una línea de goles totales, con un total esperado lamTotal:
// Poisson de los goles a 60 minutos más el gol de prórroga, si lo hubo (con probabilidad GOL_PRORROGA).
function probTotal(lamTotal, col, linea) {
  const q = HOCKEY.GOL_PRORROGA;
  const pt = poissonPmf(lamTotal, 40);
  const tp = k => (1 - q) * (pt[k] || 0) + (k >= 1 ? q * (pt[k - 1] || 0) : 0);
  let s = 0;
  for (let k = 0; k <= 40; k++) if (col === "MAS" ? k > linea : k < linea) s += tp(k);
  return s;
}

// Modelo para un partido: rows1 = partidos del local y rows2 = del visitante (filas de nhlRow).
// neutral = true cuando no hay partido programado: no se sabe quién es local, así que no se aplica la ventaja.
// modelo.todas(mk, linea) da { selección: % } para un mercado de hockey (o null si no lo cubre); modelo.prob(...) da 0 a 1.
function hockeyModel(rows1, rows2, neutral = false) {
  if (!rows1.length || !rows2.length) return null;
  const mu = HOCKEY.GOLES_LIGA;
  const E = HOCKEY.EMPATE_60;
  const q = HOCKEY.GOL_PRORROGA;
  const ventaja = neutral ? 0 : HOCKEY.VENTAJA_LOCAL;
  const a = hockeyRates(rows1);
  const b = hockeyRates(rows2);
  // Goles esperados a 60 minutos: ataque de cada equipo contra la defensa del rival, más la ventaja de local.
  const lh = (a.anota * b.recibe) / mu + ventaja / 2;
  const la = (b.anota * a.recibe) / mu - ventaja / 2;
  const ph = poissonPmf(lh, HOCKEY_MAX_GOALS);
  const pa = poissonPmf(la, HOCKEY_MAX_GOALS);

  // Diferencia de goles a 60 minutos (local menos visitante). El empate se fija en E y el resto conserva su forma.
  // Se normaliza: el corte en HOCKEY_MAX_GOALS deja fuera una fracción minúscula de la masa.
  const raw = new Map();
  for (let i = 0; i < ph.length; i++)
    for (let j = 0; j < pa.length; j++) raw.set(i - j, (raw.get(i - j) || 0) + ph[i] * pa[j]);
  let masa = 0;
  for (const p of raw.values()) masa += p;
  for (const [d, p] of raw) raw.set(d, p / masa);
  const p0 = raw.get(0) || 0;
  const reg = new Map();
  for (const [d, p] of raw) if (d !== 0) reg.set(d, (p * (1 - E)) / (1 - p0));
  reg.set(0, E);
  // Resultado final: el empate se decide en prórroga o penales (50 % para cada equipo) y la diferencia queda en ±1.
  const fin = new Map(reg);
  fin.set(0, 0);
  fin.set(1, (reg.get(1) || 0) + E / 2);
  fin.set(-1, (reg.get(-1) || 0) + E / 2);
  const sumIf = (map, cond) => {
    let s = 0;
    for (const [d, p] of map) if (cond(d)) s += p;
    return s;
  };
  const homeWin = sumIf(fin, d => d > 0);
  // Hándicap: el local con la línea L cubre si su diferencia final + L es mayor que 0; el visitante (línea −L), si es menor.
  const cover = L => ({ home: sumIf(fin, d => d + L > 0), away: sumIf(fin, d => d + L < 0) });

  // Probabilidad (de 0 a 1) de una selección de un mercado de hockey; null si el modelo no la cubre.
  const prob = (mk, col, linea) => {
    const hasLine = Number.isFinite(linea);
    if (mk.kind === "winner2") return col === "1" ? homeWin : col === "2" ? 1 - homeWin : null;
    if (mk.kind === "handicap" && hasLine) {
      const c = cover(linea);
      return col === "1" ? c.home : col === "2" ? c.away : null;
    }
    if (mk.kind === "total" && hasLine) {
      if (col !== "MAS" && col !== "MENOS") return null;
      // Se encoge hacia lo que daría el promedio de la liga: en la validación el modelo no supera a esa tasa en totales.
      const base = probTotal(2 * mu, col, linea);
      return base + HOCKEY.TOTAL_BETA * (probTotal(lh + la, col, linea) - base);
    }
    if (mk.kind === "dc" && mk.ref3) {
      if (col === "1X") return sumIf(reg, d => d >= 0);
      if (col === "X2") return sumIf(reg, d => d <= 0);
      if (col === "12") return 1 - E;
    }
    return null;
  };
  // Las probabilidades de todas las selecciones del mercado, en %.
  const todas = (mk, linea) => {
    if (!mk || !Array.isArray(mk.cols)) return null;
    const out = {};
    for (const c of mk.cols) {
      const p = prob(mk, c, linea);
      if (p === null) return null;
      out[c] = Math.round(p * 1000) / 10;
    }
    return out;
  };

  const r2 = x => (x === null ? null : Math.round(x * 100) / 100);
  return {
    prob,
    todas,
    resumen: {
      base: "hasta " + HOCKEY.VENTANA + " partidos por equipo, con más peso a los recientes (la mitad de peso cada " + HOCKEY.VIDA_MEDIA + " partidos)",
      partidos_usados: { local: rows1.length, visitante: rows2.length },
      goles_por_partido_con_peso_reciente: {
        local: { anota: r2(a.anota_con_peso), recibe: r2(a.recibe_con_peso) },
        visitante: { anota: r2(b.anota_con_peso), recibe: r2(b.recibe_con_peso) }
      },
      goles_por_partido_ajustados_a_la_liga: {
        local: { anota: r2(a.anota), recibe: r2(a.recibe) },
        visitante: { anota: r2(b.anota), recibe: r2(b.recibe) }
      },
      goles_esperados: { local_a_60_min: r2(lh), visitante_a_60_min: r2(la), total_con_prorroga: r2(lh + la + q) },
      probabilidad_ganador_pct: todas({ kind: "winner2", cols: ["1", "2"] }, null),
      ajustes: {
        promedio_de_la_liga_por_equipo: mu,
        ventaja_de_local_en_goles: ventaja,
        empates_a_60_min_pct: Math.round(E * 100),
        goles_en_prorroga_pct: Math.round(q * 100)
      }
    }
  };
}

// Tope de confianza que pone el modelo a la selección elegida (si no se reconoce, a la mejor): su probabilidad + TOLERANCIA.
function topeDelModelo(probs, col) {
  if (!probs) return null;
  const p = probs[col] !== undefined ? probs[col] : Math.max(...Object.values(probs));
  return { tope: Math.round(p) + HOCKEY.TOLERANCIA, prob: p };
}

// Stake de hockey: regla fija del servidor, no la decide la IA. 1 unidad; 2 solo si el modelo da STAKE_MIN % o más
// a la selección Y la confianza final también llega a STAKE_MIN %. probPick es la probabilidad del modelo ya ajustada
// (la misma que usa el tope). Sin probabilidad para la selección, no hay stake.
function stakeHockey(probPick, conf) {
  if (probPick === null || probPick === undefined || !Number.isFinite(probPick))
    return "Sin stake: el modelo no tiene probabilidad para esta selección";
  const p = Math.round(probPick);
  const unidades = p >= HOCKEY.STAKE_MIN && conf >= HOCKEY.STAKE_MIN ? "2 unidades" : "1 unidad";
  return unidades + " · modelo " + p + " %, confianza " + conf + " %";
}

/* ── MLB: partidos ─────────────────────────────────────────────────────── */

const MLB_BY_ID = new Map(MLB_TEAMS.map(t => [t.id, t]));
const MLB_POST = new Set(["F", "D", "L", "W", "P", "C"]); // comodines, series divisional y de campeonato, Serie Mundial

function mlbSide(t) {
  const id = t && t.team ? Number(t.team.id) : NaN;
  if (!Number.isFinite(id)) return null;
  const known = MLB_BY_ID.get(id);
  return { id, name: known ? known.name : String((t.team && t.team.name) || "?") };
}

// status.abstractGameState: Preview (por jugar) · Live (en juego) · Final. gameType: R temporada, S pretemporada, F/D/L/W playoffs.
function mlbGame(r) {
  if (!r || r.gamePk == null || !r.teams) return null;
  const home = mlbSide(r.teams.home);
  const away = mlbSide(r.teams.away);
  if (!home || !away) return null;
  const st = r.status || {};
  const abs = String(st.abstractGameState || "");
  const off = /postponed|cancel|forfeit|suspended/i.test(String(st.detailedState || ""));
  const hs = num(r.teams.home.score);
  const vs = num(r.teams.away.score);
  const finished = abs === "Final" && !off && hs !== null && vs !== null && hs !== vs;
  const upcoming = abs === "Preview" && !off;
  const startMs = Date.parse(r.gameDate);
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(r.officialDate || "")) ? r.officialDate : Number.isFinite(startMs) ? etDate(startMs) : null;
  if (!date) return null;
  const exact = Number.isFinite(startMs) && !st.startTimeTBD;
  const innings = r.linescore && Array.isArray(r.linescore.innings) ? r.linescore.innings.length : null;
  const pitcher = t => (t && t.probablePitcher && t.probablePitcher.fullName ? String(t.probablePitcher.fullName) : null);
  return {
    id: Number(r.gamePk), date, ts: Number.isFinite(startMs) ? startMs : Date.parse(date + "T23:59:00Z"), exact, finished, upcoming,
    type: String(r.gameType || ""),
    innings, extra: innings !== null && innings > (num(r.scheduledInnings) || 9),
    venue: r.venue && r.venue.name ? String(r.venue.name) : null,
    pitchers: { home: pitcher(r.teams.home), away: pitcher(r.teams.away) },
    home, away, hs, vs
  };
}

const mlbComp = t => (t === "W" ? "MLB (Serie Mundial)" : MLB_POST.has(t) ? "MLB (playoffs)" : t === "S" || t === "E" ? "MLB (pretemporada)" : "MLB");

function mlbRow(g, teamId) {
  const home = g.home.id === teamId;
  const gf = home ? g.hs : g.vs;
  const gc = home ? g.vs : g.hs;
  return {
    rival: (home ? g.away : g.home).name,
    score: g.hs + "-" + g.vs + (g.extra ? " (" + g.innings + " entradas)" : ""),
    loc: home ? "L" : "V",
    res: gf > gc ? "W" : "L",
    fecha: g.date,
    competicion: mlbComp(g.type),
    gf, gc
  };
}

// Calendario del equipo entre dos fechas, con los lanzadores probables y las entradas (se guarda 5 minutos).
const mlbTeamGames = (teamId, start, end) =>
  memo("mlb:games:" + teamId + ":" + start + ":" + end, 5 * 60e3, async () => {
    const body = await mlbApi("/schedule", {
      sportId: 1, teamId, startDate: start, endDate: end, hydrate: "probablePitcher,linescore"
    });
    // Sin partidos en esas fechas (receso) la lista puede venir vacía o sin el campo.
    const dates = Array.isArray(body.dates) ? body.dates : typeof body.totalGames === "number" || typeof body.totalItems === "number" ? [] : null;
    if (!dates) throw new AppError("MLB (statsapi.mlb.com) devolvió el calendario en un formato que no reconozco.", 502);
    const out = [];
    for (const d of dates) for (const r of Array.isArray(d && d.games) ? d.games : []) {
      const g = mlbGame(r);
      if (g) out.push(g);
    }
    return out;
  });

/* ── Lo que cambia entre las dos ligas ─────────────────────────────────── */

const NHL_NOTE =
  "Con los datos gratuitos de la NHL NO hay parte de lesiones, alineaciones, portero titular ni estadísticas por jugador, y el portero pesa mucho: " +
  "avísalo en 'alertas', usa solo lo que el usuario escriba en 'contexto_del_usuario' y baja la confianza. " +
  "Las bajas del partido vienen en 'bajas_oficiales' cuando la NHL las publica: si traen jugadores, menciónalos en 'alertas'. " +
  "Si 'descanso_y_calendario' indica que un equipo juega la segunda noche seguida o viene de muchos partidos en pocos días, tenlo en cuenta.";

const MLB_NOTE =
  "En béisbol no hay empates y el lanzador abridor es el factor más importante. Aquí viene como 'lanzadores_probables' (según la MLB, " +
  "pueden cambiar hasta el primer lanzamiento); si alguno es null, todavía no se anunció: dilo en 'alertas'. Los datos gratuitos NO traen " +
  "estadísticas de los lanzadores, lesiones ni alineaciones: no inventes su rendimiento, usa solo lo que el usuario escriba en " +
  "'contexto_del_usuario' y baja la confianza. Cinco partidos dicen poco de la calidad real de un equipo.";

const NHL_SPEC = {
  tag: "NHL", sport: "hockey", teams: NHL_TEAMS, alias: NHL_ALIAS, oddsKey: NHL_ODDS_KEY,
  baseN: HOCKEY.VENTANA, modelo: true, // base de los mercados y modelo de probabilidades (ver HOCKEY)
  ventana: "en el calendario actual",
  baseOdds: "Ganador del partido (incl. prórroga y penales)",
  aviso:
    "Sin parte de lesiones, alineaciones ni portero titular: los datos gratuitos no los incluyen y en el hockey el portero cambia el partido. " +
    "Las bajas del partido sí vienen de la NHL cuando las publica. Si sabes de alguno más, escríbelo en «Contexto adicional» y vuelve a analizar.",
  counts: g => g.type === 2 || g.type === 3,
  row: nhlRow,
  bajas: nhlBajasOficiales, // lista de bajas del próximo partido (ver arriba)
  async games(t1, t2) {
    const [a, b] = await Promise.all([nhlSeasonGames(t1.id), nhlSeasonGames(t2.id)]);
    const byId = new Map();
    for (const g of [...a, ...b]) if (!byId.has(g.id)) byId.set(g.id, g);
    return [...byId.values()];
  },
  sinPartidos: t =>
    "La NHL no tiene partidos terminados de " + t.name + " en el calendario actual (¿fuera de temporada, o la temporada aún no empieza?).",
  comp: g => (g && g.type === 3 ? "NHL (playoffs)" : g && g.type === 1 ? "NHL (pretemporada)" : "NHL"),
  extra: async ({ all, g1, g2, t1, t2, next, ref, avisos, bajasP }) => {
    const bajas = bajasP ? await bajasP : null; // se pidieron junto con las cuotas
    return {
      descanso_y_calendario: {
        fecha_de_referencia: ref,
        nota: "Días contados con la fecha del calendario de la NHL (hora del Este de EE. UU.). 'segundo_partido_en_dos_noches' = back-to-back.",
        local: nbaRest(all, g1[0], t1.id, ref, !!next),
        visitante: nbaRest(all, g2[0], t2.id, ref, !!next)
      },
      ...(bajas ? { bajas_oficiales: nhlBajasPayload(bajas, t1, t2, avisos) } : {})
    };
  }
};

const MLB_SPEC = {
  tag: "MLB", sport: "béisbol", teams: MLB_TEAMS, alias: MLB_ALIAS, oddsKey: MLB_ODDS_KEY,
  ventana: "en los últimos " + MLB_DAYS_BACK + " días",
  baseOdds: "Ganador del partido (incluye entradas extra)",
  aviso:
    "Sin lesiones, alineaciones ni estadísticas de los lanzadores: los datos gratuitos no las incluyen. " +
    "Si sabes algo, escríbelo en «Contexto adicional» y vuelve a analizar.",
  counts: g => g.type === "R" || MLB_POST.has(g.type),
  row: mlbRow,
  async games(t1, t2, nowMs) {
    const today = etDate(nowMs);
    const start = addDays(today, -MLB_DAYS_BACK);
    const end = addDays(today, MLB_DAYS_AHEAD);
    const [a, b] = await Promise.all([mlbTeamGames(t1.id, start, end), mlbTeamGames(t2.id, start, end)]);
    const byId = new Map();
    for (const g of [...a, ...b]) if (!byId.has(g.id)) byId.set(g.id, g);
    return [...byId.values()];
  },
  sinPartidos: t =>
    "La MLB no tiene partidos terminados de " + t.name + " en los últimos " + MLB_DAYS_BACK +
    " días (¿fuera de temporada? La MLB juega de finales de marzo a octubre).",
  comp: g => mlbComp(g ? g.type : ""),
  // Los abridores probables que publica la MLB (si ya los anunció) y un aviso si el pitcher que escribió el usuario no está entre ellos.
  extra: ({ t1, t2, next, avisos, notas, mkc }) => {
    if (!next) return null;
    const p = next.pitchers || {};
    if (!p.home && !p.away) {
      avisos.push(
        "La MLB todavía no anunció los lanzadores abridores de este partido, y en béisbol es el dato que más pesa: " +
        "vuelve a analizar cuando los publiquen (suele ser uno o dos días antes)."
      );
    } else {
      notas.push(
        "Abridores probables según la MLB: " + t1.name + " → " + (p.home || "sin anunciar") + " · " + t2.name + " → " + (p.away || "sin anunciar") + " (pueden cambiar)."
      );
      if (mkc && mkc.mk.pitcher && mkc.player) {
        const m = matchPlayer(mkc.player, [p.home, p.away].filter(Boolean));
        if (m.none)
          avisos.push("«" + mkc.player + "» no figura entre los abridores probables (" + [p.home, p.away].filter(Boolean).join(" y ") + "): revisa el nombre o si cambió el abridor.");
      }
    }
    return { lanzadores_probables: { local: p.home || null, visitante: p.away || null } };
  }
};

/* ── Todo junto (misma forma de respuesta que loadNbaFree) ───────────── */

async function loadLeagueFree(spec, cfg, { team1, team2, mkc }) {
  const nowMs = Date.now();

  /* 1. Equipos */
  const r1 = pickNbaTeam(spec.teams, team1, spec.alias, LEAGUE_ES);
  const r2 = pickNbaTeam(spec.teams, team2, spec.alias, LEAGUE_ES);
  if (!r1 || !r2) {
    const missing = [!r1 && team1, !r2 && team2].filter(Boolean).map(n => '"' + n + '"');
    const err = new AppError(
      "No encontré " + missing.join(" ni ") + " entre los equipos de la " + spec.tag + " (la versión gratis de " + spec.sport + " solo cubre la " + spec.tag + "). " +
      "Escribe el nombre como aparece aquí: " + spec.teams.map(t => t.name).join(", ") + ".",
      404
    );
    err.notFree = true; // con una clave de API-Sports, el handler prueba ahí
    throw err;
  }
  let t1 = r1.team;
  let t2 = r2.team;
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);
  const avisos = [r1.note, r2.note].filter(Boolean);

  /* 2. Partidos de los dos equipos: de ahí salen los últimos 5 terminados y el próximo partido */
  const all = await spec.games(t1, t2, nowMs);
  const lastFive = id =>
    all
      .filter(g => g.finished && spec.counts(g) && ofTeam(g, id))
      .sort((a, b) => b.ts - a.ts || b.id - a.id)
      .slice(0, 5);
  let g1 = lastFive(t1.id);
  let g2 = lastFive(t2.id);
  if (!g1.length) throw new AppError(spec.sinPartidos(t1), 422);
  if (!g2.length) throw new AppError(spec.sinPartidos(t2), 422);
  let s1 = aggregate(g1.map(g => spec.row(g, t1.id)));
  let s2 = aggregate(g2.map(g => spec.row(g, t2.id)));

  const few = [[t1, g1], [t2, g2]].filter(([, g]) => g.length < 5).map(([t, g]) => t.name + " (" + g.length + ")");
  if (few.length)
    avisos.push("Hay menos de 5 partidos terminados de " + few.join(" y ") + " " + spec.ventana + ": la muestra es muy pequeña.");

  /* 3. Próximo partido y cuotas (opcionales: si faltan, se avisa) */
  const today = etDate(nowMs);
  const next = nbaUpcoming(all, t1.id, t2.id, nowMs);
  // Las bajas oficiales (solo NHL) se piden a la vez que las cuotas: no alargan el análisis.
  const bajasP = next && spec.bajas ? spec.bajas(next) : null;
  let cuotas = {};
  let odds = null;
  const notas = [];
  if (!next) {
    avisos.push("No hay un partido próximo programado entre ambos en el calendario de la " + spec.tag + ": el análisis usa solo la forma reciente y no incluye cuotas.");
  } else {
    // Las cuotas 1 / 2 pertenecen al local y visitante OFICIALES del partido.
    if (next.home.id === t2.id) {
      [t1, t2] = [t2, t1];
      [s1, s2] = [s2, s1];
      [g1, g2] = [g2, g1];
      avisos.push(
        "La " + spec.tag + " lista a " + t1.name + " como local y a " + t2.name +
        " como visitante en este partido; se ordenaron así para que las cuotas 1 / 2 coincidan."
      );
    }
    const od = await nbaOdds(next, t1, t2, nowMs, mkc, spec.oddsKey);
    cuotas = od.cuotas;
    odds = od;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }
  const ref = next ? next.date : today;
  // Si el último partido terminado es muy viejo (receso o fuera de temporada), la forma reciente no sirve: se avisa y la confianza baja.
  const stale = [[t1, g1], [t2, g2]]
    .map(([t, g]) => ({ t, days: daysBetween(g[0].date, ref) }))
    .filter(x => x.days > STALE_DAYS);
  if (stale.length)
    avisos.push(
      "Los últimos partidos terminados de " + stale.map(x => x.t.name + " (hace " + x.days + " días)").join(" y ") +
      " son muy viejos: la liga puede estar en receso o fuera de temporada y esa forma ya no sirve para predecir. La confianza se limita a " + PLAN_LIMITED_MAX_CONF + "%."
    );
  /* 3b. Base de los mercados y del modelo (si hay partido próximo, t1 ya es el local). En la NHL son hasta HOCKEY.VENTANA
         partidos por equipo; en las demás ligas, los últimos 5, igual que la forma de pantalla. */
  const baseN = spec.baseN || 5;
  const baseRows = t =>
    all
      .filter(g => g.finished && spec.counts(g) && ofTeam(g, t.id))
      .sort((a, b) => b.ts - a.ts || b.id - a.id)
      .slice(0, baseN)
      .map(g => spec.row(g, t.id));
  const rows1 = baseRows(t1);
  const rows2 = baseRows(t2);
  // Sin partido próximo no se sabe quién juega en casa: el modelo se calcula en campo neutral.
  const modelo = spec.modelo ? hockeyModel(rows1, rows2, !next) : null;
  if (modelo) avisos.push(HOCKEY_AVISO + (next ? " Se aplica la ventaja de local." : " Sin partido programado no se aplica la ventaja de local."));
  const payloadExtra = spec.extra ? await spec.extra({ all, g1, g2, t1, t2, next, ref, avisos, notas, mkc, bajasP }) : null;
  avisos.push(spec.aviso);

  const comp = spec.comp(next);
  const other = !!mkc && !isBaseMarket(mkc.mk); // un mercado distinto al ganador del partido
  return {
    t1, t2, s1, s2, avisos, notas, prediccion: null, cuotas, planLimited: stale.length > 0,
    marketAware: true,
    // Cuotas de los OTROS mercados de este mismo partido (pick alternativo); sin partido próximo no hay.
    altOdds: next
      ? (m, line) => altMarketOdds(mk2 => nbaOdds(next, t1, t2, nowMs, mk2, spec.oddsKey), m, line, { cols: ["1", "2"], mercado: spec.baseOdds })
      : null,
    cols: other ? (odds && odds.cols) || mkc.mk.cols : ["1", "2"],
    mercadoCuotas: other ? (odds && odds.mercado) || null : spec.baseOdds,
    labels: (odds && odds.labels) || null,
    linea: odds && odds.linea !== undefined ? odds.linea : null,
    jugador: (odds && odds.jugador) || null,
    when: !next ? { fecha: null, hora: null } : next.exact ? localDateTime(new Date(next.ts).toISOString()) : { fecha: next.date, hora: null },
    estadio: next ? next.venue : null,
    competicion: comp,
    liga: { nombre: comp, logo: null },
    payloadExtra: payloadExtra || undefined,
    rows1, rows2, modelo // base de los mercados (30 partidos en la NHL) y modelo de hockey, si lo hay
  };
}

/* ══ FÚTBOL AMERICANO (NFL) GRATIS: BALLDONTLIE NFL + The Odds API ═══════════════════
   Se usa cuando existe la variable BALLDONTLIE_API_KEY (la misma de la NBA) y la liga es la NFL (o no se escribió liga).
   • BALLDONTLIE NFL (plan gratis: equipos, jugadores y partidos con marcador por cuarto; 5 consultas por minuto):
     equipos, últimos 5 partidos terminados y próximo partido. NO trae lesiones, alineaciones, estadísticas ni cuotas (eso es de pago).
   • The Odds API: ganador, spread y total del tablero de la NFL (1 crédito cada uno) y total de puntos de cada equipo
     (mercado adicional: 1 crédito solo si trae datos). Sin ODDS_API_KEY no hay cuotas.
   Cada análisis gasta 2 de las 5 consultas por minuto de BALLDONTLIE (equipos + partidos); los equipos se guardan 12 horas. */

const NFL_ODDS_KEY = "americanfootball_nfl";
const NFL_DAYS_AHEAD = 21; // el próximo partido se busca en las 3 semanas siguientes
const NFL_ODDS_DAYS = 9; // las casas publican la línea de la semana siguiente al terminar la anterior

// ¿La liga escrita es la NFL? Sin liga se asume que sí.
function wantsNfl(leagueText) {
  const t = norm(leagueText);
  return !t || /\bnfl\b|national football league/.test(t);
}

// Cómo se suele escribir → apodo oficial (todo en minúsculas y sin tildes). Solo vale si es lo ÚNICO que se escribió.
const NFL_ALIAS = {
  pats: "patriots", niners: "49ers", "9ers": "49ers", bucs: "buccaneers", tampa: "buccaneers", jags: "jaguars", fins: "dolphins",
  phins: "dolphins", cards: "cardinals", pack: "packers", vikes: "vikings", boys: "cowboys", bolts: "chargers", gmen: "giants",
  "g men": "giants", hawks: "seahawks", skins: "commanders", wash: "commanders", "las vegas": "raiders", vegas: "raiders",
  jefes: "chiefs", aguilas: "eagles", vaqueros: "cowboys", "halcones marinos": "seahawks", potros: "colts", osos: "bears",
  leones: "lions", gigantes: "giants", delfines: "dolphins", patriotas: "patriots", vikingos: "vikings", santos: "saints",
  cuervos: "ravens", halcones: "falcons", panteras: "panthers", cardenales: "cardinals", carneros: "rams", cargadores: "chargers",
  invasores: "raiders", tejanos: "texans", jaguares: "jaguars", titanes: "titans", acereros: "steelers", empacadores: "packers",
  comandantes: "commanders", bucaneros: "buccaneers"
};
// Ciudades que en español o con siglas se escriben distinto.
const NFL_ES = [
  ["nueva york", "new york"], ["ny", "new york"], ["nyc", "new york"], ["nueva inglaterra", "new england"],
  ["nueva orleans", "new orleans"], ["filadelfia", "philadelphia"], ["bahia de tampa", "tampa bay"], ["ciudad de kansas", "kansas city"]
];

// Los 32 equipos, con el id que usa BALLDONTLIE (no está escrito aquí: se pide una vez y se guarda 12 horas).
const nflTeams = () =>
  memo("bdl:nfl:teams", 12 * 3600e3, async () => {
    const { rows } = await bdlList("/teams", {}, 2, NFL_BASE);
    const list = mergeSameNameTeams(
      rows
        .filter(t => t && t.id != null && (t.full_name || t.name))
        .map(t => ({
          id: t.id,
          name: t.full_name || [t.location, t.name].filter(Boolean).join(" "),
          shortName: t.name || "",
          tla: t.abbreviation || "",
          city: t.location || "",
          conference: t.conference || "",
          division: t.division || "",
          logo: null,
          country: null
        }))
    );
    // Si la lista incluyera equipos que no son de la NFL actual (sin conferencia), se dejan solo los que la tienen.
    const nfl = list.filter(t => t.conference);
    return nfl.length >= 28 ? nfl : list;
  });

async function nflResolveTeams(team1, team2) {
  const teams = await nflTeams();
  const r1 = pickNbaTeam(teams, team1, NFL_ALIAS, NFL_ES);
  const r2 = pickNbaTeam(teams, team2, NFL_ALIAS, NFL_ES);
  if (!r1 || !r2) {
    const missing = [!r1 && team1, !r2 && team2].filter(Boolean).map(n => '"' + n + '"');
    throw new AppError(
      "No encontré " + missing.join(" ni ") + " entre los equipos de la NFL (la versión gratis de fútbol americano solo cubre la NFL). " +
      "Escribe el nombre como aparece aquí: " + teams.map(t => t.name).join(", ") + ".",
      404
    );
  }
  return { t1: r1.team, t2: r2.team, notes: [r1.note, r2.note].filter(Boolean) };
}

// BALLDONTLIE llama «temporada 2026» a la que empieza en septiembre de 2026 y termina en febrero de 2027.
// De marzo a diciembre la actual lleva el año de hoy; en enero y febrero, el año anterior. Se piden la actual y la anterior
// (en las primeras semanas, los últimos 5 partidos todavía son de la temporada pasada).
function nflSeasons(nowMs) {
  const [y, m] = etDate(nowMs).split("-").map(Number);
  const cur = m >= 3 ? y : y - 1;
  return [cur, cur - 1];
}

function nflGame(r) {
  if (!r || r.id == null || !r.home_team || !r.visitor_team || r.home_team.id == null || r.visitor_team.id == null) return null;
  const ts = Date.parse(r.date); // fecha y hora exactas del inicio, en UTC
  if (!Number.isFinite(ts)) return null;
  const state = norm(r.status_state); // final, scheduled, in progress, postponed…
  const status = String(r.status || ""); // "Final", "Final/OT"…
  const hs = Number(r.home_team_score);
  const vs = Number(r.visitor_team_score);
  const scored = r.home_team_score != null && r.visitor_team_score != null && Number.isFinite(hs) && Number.isFinite(vs) && hs + vs > 0;
  const finished = (state === "final" || (!state && /^final/i.test(status))) && scored;
  const upcoming = !finished && (state === "scheduled" || (!state && !scored && !/postponed|cancel/i.test(status)));
  // Prórroga: puntos anotados en ella (home_team_ot / visitor_team_ot) o «Final/OT» en el estado.
  const ot = [r.home_team_ot, r.visitor_team_ot].some(v => v != null && Number(v) > 0) || /(^|[\/\s])\d?ot\b/i.test(status);
  return {
    id: r.id, ts, date: etDate(ts), exact: true,
    season: Number.isFinite(Number(r.season)) ? Number(r.season) : null,
    week: Number.isFinite(Number(r.week)) && Number(r.week) > 0 ? Number(r.week) : null,
    finished, upcoming, ot,
    postseason: !!r.postseason,
    venue: r.venue ? String(r.venue) : null,
    home: { id: r.home_team.id, name: r.home_team.full_name || r.home_team.name || "?" },
    away: { id: r.visitor_team.id, name: r.visitor_team.full_name || r.visitor_team.name || "?" },
    hs, vs
  };
}

// Partidos de la temporada actual y la anterior de los dos equipos, en una sola consulta (se guarda 5 minutos).
// Sin pretemporada: la API devuelve por defecto solo temporada regular y playoffs.
const nflSeasonGames = (ids, seasons) =>
  memo("bdl:nfl:games:" + ids.slice().sort((a, b) => a - b).join(",") + ":" + seasons.join(","), 5 * 60e3, async () => {
    const { rows, truncated } = await bdlList("/games", { "team_ids[]": ids, "seasons[]": seasons, per_page: 100 }, 4, NFL_BASE);
    const byId = new Map();
    for (const r of rows) {
      const g = nflGame(r);
      if (g && !byId.has(g.id)) byId.set(g.id, g);
    }
    return { games: [...byId.values()], truncated };
  });

// El orden de la API no está documentado: se ordena aquí (más reciente primero).
const nflLastFive = (games, id) =>
  games
    .filter(g => g.finished && ofTeam(g, id))
    .sort((a, b) => b.ts - a.ts || b.id - a.id)
    .slice(0, 5);

// Próximo partido programado entre los dos equipos, dentro de las próximas semanas.
const nflUpcoming = (games, idA, idB, nowMs) =>
  nbaUpcoming(games.filter(g => g.ts <= nowMs + NFL_DAYS_AHEAD * 86400000), idA, idB, nowMs);

function nflRow(g, teamId) {
  const home = g.home.id === teamId;
  const gf = home ? g.hs : g.vs;
  const gc = home ? g.vs : g.hs;
  return {
    rival: (home ? g.away : g.home).name,
    score: g.hs + "-" + g.vs + (g.ot ? " (OT)" : ""),
    loc: home ? "L" : "V",
    res: gf > gc ? "W" : gf < gc ? "L" : "D",
    fecha: g.date,
    competicion: g.postseason ? "NFL (playoffs)" : "NFL",
    gf, gc
  };
}

// Descanso de un equipo antes del partido: días desde su último partido. La NFL juega una vez por semana.
function nflRest(lastGame, refDate, hasNext) {
  const gap = daysBetween(lastGame.date, refDate);
  const out = { ultimo_partido: lastGame.date, dias_desde_el_ultimo_partido: gap };
  if (hasNext)
    out.descanso =
      gap <= 5 ? "semana corta (menos de 6 días: por ejemplo, jueves tras un domingo)"
        : gap >= 12 ? "viene de una semana libre (bye) o de un parón largo"
          : "semana normal";
  return out;
}

const nflComp = g => (g && g.postseason ? "NFL (playoffs)" : g && g.week ? "NFL · Semana " + g.week : "NFL");

// Lo que la IA debe saber de los datos de la NFL (se suma a la nota del deporte).
const NFL_NOTE =
  "Con los datos gratuitos de la NFL NO hay lesiones, alineaciones, mariscal de campo titular, clima ni estadísticas de jugadores o de yardas, " +
  "y en la NFL el mariscal de campo y las bajas pesan muchísimo: avísalo en 'alertas', usa solo lo que el usuario escriba en " +
  "'contexto_del_usuario' y baja la confianza. Si 'descanso_y_calendario' indica semana corta o que viene de una semana libre (bye), tenlo en cuenta. " +
  "Los marcadores de los últimos partidos son los FINALES y ya incluyen la prórroga (overtime, marcados «OT»), igual que los mercados de ganador, " +
  "hándicap (spread) y total de puntos, tanto del partido como de cada equipo: un partido que se decide en tiempo extra suma esos puntos al total. " +
  "Si 'avisos_de_datos' dice que la forma mezcla partidos de la temporada pasada, no los trates como la forma actual.";

/* ── Todo junto (misma forma de respuesta que loadNbaFree) ───────────── */

async function loadNflFree(cfg, { team1, team2, mkc }) {
  const nowMs = Date.now();

  /* 1. Equipos */
  const found = await nflResolveTeams(team1, team2);
  let t1 = found.t1;
  let t2 = found.t2;
  if (t1.id === t2.id) throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);
  const avisos = [...found.notes];

  /* 2. Partidos de los dos equipos en UNA consulta (temporada actual y anterior): el plan gratis solo deja 5 consultas
        por minuto. De ahí salen los últimos 5 terminados, el descanso y el próximo partido. */
  const today = etDate(nowMs);
  const seasons = nflSeasons(nowMs);
  const span = seasons.slice().reverse().join(" y ");
  const { games: rawGames, truncated } = await nflSeasonGames([...new Set([...teamIds(t1), ...teamIds(t2)])], seasons);
  const all = mergeGameIds(rawGames, t1, t2);
  if (truncated)
    avisos.push("BALLDONTLIE devolvió más partidos de los que se pudieron leer: la lista puede estar incompleta y faltar partidos recientes.");
  let g1 = nflLastFive(all, t1.id);
  let g2 = nflLastFive(all, t2.id);
  const noRows = t => new AppError(
    "BALLDONTLIE no tiene partidos terminados de " + t.name + " en las temporadas " + span + " (¿la temporada aún no empieza?).",
    422
  );
  if (!g1.length) throw noRows(t1);
  if (!g2.length) throw noRows(t2);
  let s1 = aggregate(g1.map(g => nflRow(g, t1.id)));
  let s2 = aggregate(g2.map(g => nflRow(g, t2.id)));

  const few = [[t1, g1], [t2, g2]].filter(([, g]) => g.length < 5).map(([t, g]) => t.name + " (" + g.length + ")");
  if (few.length)
    avisos.push("Hay menos de 5 partidos terminados de " + few.join(" y ") + " en las temporadas " + span + ": la muestra es muy pequeña.");

  /* 3. Próximo partido y cuotas (opcionales: si faltan, se avisa) */
  const next = nflUpcoming(all, t1.id, t2.id, nowMs);
  let cuotas = {};
  let odds = null; // lo que devolvió nbaOdds (columnas, línea…)
  const notas = [];
  if (!next) {
    avisos.push(
      "No hay un partido próximo programado entre ambos en las próximas " + NFL_DAYS_AHEAD / 7 +
      " semanas en BALLDONTLIE: el análisis usa solo la forma reciente y no incluye cuotas."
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
    const od = await nbaOdds(next, t1, t2, nowMs, mkc, NFL_ODDS_KEY, NFL_ODDS_DAYS);
    cuotas = od.cuotas;
    odds = od;
    avisos.push(...od.avisos);
    notas.push(...od.notas);
  }

  const ref = next ? next.date : today;
  // Si el último partido terminado es muy viejo (receso o fuera de temporada), la forma reciente no sirve: se avisa y la confianza baja.
  const stale = [[t1, g1], [t2, g2]]
    .map(([t, g]) => ({ t, days: daysBetween(g[0].date, ref) }))
    .filter(x => x.days > STALE_DAYS);
  if (stale.length)
    avisos.push(
      "Los últimos partidos terminados de " + stale.map(x => x.t.name + " (hace " + x.days + " días)").join(" y ") +
      " son muy viejos: la NFL puede estar fuera de temporada y esa forma ya no sirve para predecir. La confianza se limita a " + PLAN_LIMITED_MAX_CONF + "%."
    );
  else {
    // En las primeras semanas, parte de los últimos 5 partidos son de la temporada pasada.
    const cur = next && next.season ? next.season : Math.max(...all.filter(g => g.finished && g.season).map(g => g.season));
    const older = [[t1, g1], [t2, g2]]
      .map(([t, g]) => ({ t, n: g.filter(x => x.season && x.season < cur).length }))
      .filter(x => x.n > 0);
    if (older.length)
      avisos.push(
        "La forma mezcla partidos de la temporada pasada (" + older.map(x => x.t.name + ": " + x.n + " de " + 5).join(" y ") +
        "): en las primeras semanas de la temporada " + cur + " hay pocos partidos nuevos y los de antes pueden no parecerse a hoy."
      );
  }

  avisos.push(
    "Sin lesiones, mariscal de campo titular ni alineaciones: los datos gratuitos no los incluyen y en la NFL una baja importante cambia el partido. " +
    "Si sabes de alguna, escríbela en «Contexto adicional» y vuelve a analizar."
  );

  const comp = nflComp(next);
  const other = !!mkc && !isBaseMarket(mkc.mk); // un mercado distinto al ganador del partido
  return {
    t1, t2, s1, s2, avisos, notas, prediccion: null, cuotas, planLimited: stale.length > 0,
    marketAware: true,
    // Cuotas de los OTROS mercados de este mismo partido (pick alternativo); sin partido próximo no hay.
    altOdds: next
      ? (m, line) => altMarketOdds(
          mk2 => nbaOdds(next, t1, t2, nowMs, mk2, NFL_ODDS_KEY, NFL_ODDS_DAYS), m, line,
          { cols: ["1", "2"], mercado: "Ganador del partido (local / visitante)" }
        )
      : null,
    cols: other ? (odds && odds.cols) || mkc.mk.cols : ["1", "2"],
    mercadoCuotas: other ? (odds && odds.mercado) || null : "Ganador del partido (local / visitante)",
    labels: (odds && odds.labels) || null,
    linea: odds && odds.linea !== undefined ? odds.linea : null,
    jugador: null,
    when: !next ? { fecha: null, hora: null } : localDateTime(new Date(next.ts).toISOString()),
    estadio: next ? next.venue : null,
    competicion: comp,
    liga: { nombre: comp, logo: null },
    payloadExtra: {
      descanso_y_calendario: {
        fecha_de_referencia: ref,
        nota:
          "Días contados con la fecha del Este de EE. UU. (ET). La NFL juega una vez por semana: unos 7 días entre partidos es lo normal; " +
          "menos de 6 es semana corta (por ejemplo, jueves) y 12 o más suele ser semana libre (bye).",
        local: nflRest(g1[0], ref, !!next),
        visitante: nflRest(g2[0], ref, !!next)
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

// Reglas extra cuando el usuario eligió uno de los mercados de la lista (cfg.marketAware).
const MARKET_PROMPT =
  "El usuario eligió UN mercado concreto ('mercado_analizado'): analiza solo ese mercado y haz que 'pick' sea una selección de ese mercado. " +
  "Apóyate en las 'estadisticas' de ese bloque, que ya están calculadas con la base de partidos de cada equipo: no las recalcules y no inventes otras. " +
  "Si 'datos' es 'sin_datos', no hay estadísticas gratuitas de ese mercado: dilo en 'alertas', no inventes promedios de equipos ni de jugadores, " +
  "usa solo lo que el usuario escribió en 'contexto_del_usuario' y las cuotas si vienen, y la confianza no puede pasar de " + NO_DATA_MAX_CONF + ". " +
  "Si 'datos' es 'parciales', la muestra está incompleta: dilo en 'alertas' y baja la confianza. " +
  "Si 'origen_de_la_linea' dice que es solo una línea de referencia, no la presentes como la línea de una casa de apuestas. " +
  "En mercados de jugador no supongas que el jugador juega ni cuántos minutos va a estar; si no hay estadísticas del jugador, no inventes su rendimiento. " +
  "Si no hay cuotas de este mercado, no inventes cuotas: en 'ev' di la cuota mínima con valor (1 dividido entre tu probabilidad estimada). " +
  "Si viene 'probabilidades_implicitas_sin_margen_pct', compara tu estimación con ellas; si viene 'doble_oportunidad_a_partir_del_1X2' son cuotas justas " +
  "calculadas como referencia, no cuotas que ofrezca una casa. ";

function systemPrompt(cfg) {
  const extra = cfg.marketAware ? MARKET_PROMPT : "";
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
      (cfg.capturas ? CAPTURA_NOTA + " " : "") +
      extra +
      "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
    );
  return (
    "Eres un tipster profesional de " + cfg.nombre + " con 15 años de experiencia. " +
    "Analizas SOLO con los datos que recibes: forma de los últimos 5 partidos de cada equipo, " +
    cfg.unidadKey + " a favor y en contra y las cuotas reales. " +
    "No inventes lesiones, noticias, descansos, alineaciones, estadísticas ni cuotas que no estén en los datos; " +
    "si falta algo, dilo en 'alertas' y baja la confianza. " +
    cfg.nota + " " +
    (cfg.capturas ? CAPTURA_NOTA + " " : "") +
    (cfg.muestra || "Cinco partidos son una muestra pequeña: ") + "la confianza rara vez supera " + cfg.maxConf + ". " +
    "Si 'avisos_de_datos' advierte que los partidos son antiguos, repítelo en 'alertas' y baja mucho la confianza. " +
    "Calcula la probabilidad implícita de las cuotas (1/cuota) y solo habla de valor positivo (+EV) si tu estimación " +
    "es claramente mayor que la implícita; si no hay cuotas, no hables de +EV. " +
    extra +
    "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
  );
}

// Qué poner en pick_col según el mercado (las columnas de la tabla de cuotas).
function pickColHelp(mk, cols) {
  if (mk.kind === "total" || mk.kind === "prop") return "'MAS' si el pick es más (Over) que la línea, 'MENOS' si es menos (Under); si no, null";
  if (mk.kind === "btts") return "'SI' si el pick es que ambos marcan, 'NO' si no; si no, null";
  if (mk.kind === "handicap") return "'1' si el pick es el local con su hándicap, '2' si es el visitante con el suyo; si no, null";
  if (mk.kind === "dc") return "'1X', '12' o 'X2' según la doble oportunidad del pick; si no, null";
  if (cols.includes("X")) return "'1', 'X' o '2' si el pick equivale exactamente a ese resultado; si no, null";
  return "'1' (gana el local) o '2' (gana el visitante) si el pick equivale exactamente a ese ganador; si no, null";
}

function schemaFor(cfg, cols, mk) {
  if (mk)
    return {
      resumen: "2-3 frases sobre el partido y el momento de cada equipo, enfocadas en ESTE mercado",
      pick: "Selección recomendada de ESTE mercado, ej: '" + mk.pick + "'",
      pick_col: pickColHelp(mk, cols),
      confianza: 60,
      stake: "unidades sugeridas de 1 a 5 (1 = mínimo), ej: '2/5 unidades'",
      razon: "Razonamiento basado únicamente en los datos recibidos",
      ev: "texto corto sobre el valor frente a las cuotas; si no hay cuotas, la cuota mínima con valor; null si no aplica",
      alertas: ["limitaciones de los datos o riesgos a vigilar"],
      picks_alt: [{ mercado: "ej: " + mk.alt, cuota: null, conf: 55 }],
      analisis_mercado: "Lectura de las cuotas; si no hay cuotas, indícalo"
    };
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
function buildUserMsg(cfg, payload, { cols, mercadoCuotas, hasOdds, mk }) {
  const oddsLine = mk
    ? hasOdds ? "tenemos cuotas del mercado '" + mercadoCuotas + "'" : "no hay cuotas de este mercado"
    : cfg.key === "futbol"
      ? "solo tenemos cuotas 1X2"
      : hasOdds ? "solo tenemos cuotas del mercado '" + mercadoCuotas + "'" : "no hay cuotas para este partido";

  return (
    "Analiza este partido con los datos reales y devuelve el JSON.\n\n" +
    "DATOS REALES:\n" + JSON.stringify(payload, null, 2) + "\n\n" +
    "Esquema a completar (" + oddsLine + "; en picks_alt pon 'cuota' solo si viene en los datos, si no null):\n" +
    JSON.stringify(schemaFor(cfg, cols, mk), null, 2)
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

// Devuelve { analisis, ia } (ia = modelo que respondió). system = otro mensaje de sistema (el pick alternativo usa el suyo).
async function claudeAnalysis(cfg, userMsg, t0, system, opts) {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) throw new AppError("Falta la variable ANTHROPIC_API_KEY en Vercel.", 500);
  const model = process.env.ANTHROPIC_MODEL || DEFAULT_MODEL;

  // Si la búsqueda de datos consumió casi todo el tiempo, se avisa en vez de dejar que Vercel corte.
  const left = () => topeMs(opts) - (Date.now() - t0);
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
      system: system || systemPrompt(cfg),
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
          contents: [{ role: "user", parts: typeof userMsg === "string" ? [{ text: userMsg }] : userMsg }],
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

// Devuelve { analisis, ia } (ia = modelo que respondió). system = otro mensaje de sistema (el pick alternativo usa el suyo).
async function geminiAnalysis(cfg, userMsg, t0, system, opts) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new AppError("Falta la variable GEMINI_API_KEY en Vercel.", 500);

  const left = () => topeMs(opts) - (Date.now() - t0);
  if (left() < 8000)
    throw new AppError("Las consultas de datos tardaron demasiado y no quedó tiempo para el análisis. Intenta de nuevo.", 504);

  const sysText = system || systemPrompt(cfg);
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
    let r = await geminiOnce(model, key, sysText, userMsg, thinking, ms(i));
    // Algunos modelos no aceptan el nivel de razonamiento: se repite sin ese campo.
    if (!r.ok && r.status === 400 && /think/i.test(r.message) && !/api key/i.test(r.message)) {
      thinking = false;
      r = await geminiOnce(model, key, sysText, userMsg, thinking, ms(i));
    }
    // Falla pasajera de Google: un reintento (no si ya se pasó del tiempo: ahí se pasa al siguiente modelo).
    if (!r.ok && !r.timedOut && r.status >= 500 && left() > 20000) {
      await sleep(1500);
      r = await geminiOnce(model, key, sysText, userMsg, thinking, ms(i));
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

// Lo mismo con un mensaje de sistema y un mensaje de usuario ya armados (pick alternativo).
async function aiAsk(provider, cfg, system, userMsg, t0) {
  return provider === "gemini" ? geminiAnalysis(cfg, userMsg, t0, system) : claudeAnalysis(cfg, userMsg, t0, system);
}

/* ══ CAPTURAS DE PANTALLA (alineaciones, lesionados y suspendidos) ═════════════════════════════════════
   El cliente manda hasta 6 capturas (JPEG reducido) en «images». La IA las lee con la misma clave del análisis y
   lo que sale se le da al análisis como datos del usuario. La lectura corre mientras se buscan los datos del partido:
   si no sale a tiempo o falla, el análisis sigue sin ellas y la pantalla lo dice. No se guarda nada. */

const CAPTURAS_MAX = 6;                  // lo mismo que MAX_CAPTURAS en components/capturas.js
const CAPTURAS_MIMES = ["image/jpeg", "image/png", "image/webp"];
const CAPTURA_B64_MAX = 700000;          // ~525 KB en base64 por captura (el cliente manda hasta ~420 KB)
const CAPTURAS_MS = 35000;               // tiempo máximo de la lectura, contado desde que empieza la consulta

// Para que la IA no ignore las capturas aunque la nota del deporte diga que no hay lesiones o que solo se usa 'contexto_del_usuario'.
const CAPTURA_NOTA =
  "Además de 'contexto_del_usuario', las bajas y alineaciones de 'capturas_del_usuario' sí son datos: " +
  "úsalas aunque esta nota diga que no hay lesiones o que solo se usa 'contexto_del_usuario'.";
const CAPTURA_NOTA_DATOS =
  "Lesiones, suspensiones, dudas y alineaciones leídas de las capturas de pantalla que mandó el usuario. " +
  "La lectura de la IA puede tener errores. Son datos del usuario: tómalos en cuenta para la confianza y menciónalos en 'alertas'.";

const CAPTURA_EQUIPO_SCHEMA = {
  equipo: "nombre como aparece en la captura",
  formacion: "por ejemplo 4-3-3, o null",
  estado_alineacion: "confirmada, probable o null",
  titulares: ["jugador"],
  ausentes: [{ jugador: "nombre", estado: "Baja, Duda, Suspendido…", motivo: "motivo o null" }]
};
const CAPTURA_SCHEMA = {
  es_del_partido: true,
  local: CAPTURA_EQUIPO_SCHEMA,
  visitante: CAPTURA_EQUIPO_SCHEMA,
  avisos: ["lo que no se pudo leer bien"]
};

// Mensaje de sistema para leer las capturas: solo copiar lo que se ve, y separar local y visitante.
function capturasSystem(cfg, team1, team2, league) {
  return (
    "Lees capturas de pantalla de alineaciones, lesionados y suspendidos de un partido de " + (cfg.nombre || "este deporte") + ". " +
    "El partido pedido es «" + team1 + "» (local) contra «" + team2 + "» (visitante)" + (league ? ", " + league : "") + ". " +
    "Reglas: (1) Copia solo lo que se ve en las capturas: no inventes jugadores, estados ni motivos. Lo que no se lee, déjalo vacío o en null. " +
    "(2) Si las capturas son de otro partido (otros equipos), pon \"es_del_partido\": false y deja vacíos los equipos. " +
    "(3) Asigna cada equipo de la captura a \"local\" o \"visitante\" según los nombres pedidos; pueden venir abreviados o en otro idioma. " +
    "(4) En \"ausentes\" van los lesionados, suspendidos, dudosos y bajas anunciadas, con el \"estado\" tal como aparece (Baja, Duda, Suspendido, Out, Questionable, etc.) y el \"motivo\" si aparece. " +
    "(5) En \"titulares\" van los jugadores de la alineación inicial si se ven; si no, lista vacía. \"estado_alineacion\" solo vale \"confirmada\" o \"probable\", y solo si la captura lo dice. " +
    "(6) En \"avisos\" pon lo que no se pudo leer bien (texto borroso, recortado, etc.). " +
    "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
  );
}

// Un texto de la IA, limpio y acotado. Si no es texto (un número, un objeto o una lista), no vale.
const textoCorto = (v, n) => (typeof v === "string" ? clean(v, n) : "");

// Un equipo de la lectura, con la forma que muestra la pantalla.
function equipoDeCaptura(t, nombre) {
  const lista = v => (Array.isArray(v) ? v : []);
  return {
    equipo: nombre,
    formacion: textoCorto(t && t.formacion, 20) || null,
    estado_alineacion: textoCorto(t && t.estado_alineacion, 20) || null,
    titulares: lista(t && t.titulares).map(j => textoCorto(j, 60)).filter(Boolean).slice(0, 30),
    ausentes: lista(t && t.ausentes)
      .map(a => ({
        jugador: textoCorto(a && a.jugador, 60),
        estado: textoCorto(a && a.estado, 40) || null,
        motivo: textoCorto(a && a.motivo, 120) || null
      }))
      .filter(a => a.jugador)
      .slice(0, 40)
  };
}

// Lo que devolvió la IA, ya validado y con la forma que muestra la pantalla. No lanza error.
function normalizarCapturas(raw, team1, team2, n) {
  const x = raw && typeof raw === "object" ? raw : {};
  if (x.es_del_partido === false) return { estado: "otro_partido", n };
  const local = equipoDeCaptura(x.local, team1);
  const visitante = equipoDeCaptura(x.visitante, team2);
  const avisos = (Array.isArray(x.avisos) ? x.avisos : []).map(a => textoCorto(a, 200)).filter(Boolean).slice(0, 5);
  const hay = [local, visitante].some(t => t.titulares.length > 0 || t.ausentes.length > 0);
  if (!hay) return { estado: "sin_datos", n, avisos };
  return { estado: "leidas", n, local, visitante, avisos };
}

// Lee las capturas con la IA que escribe el análisis. No lanza error: si algo falla, devuelve estado "error".
async function leerCapturas(provider, cfg, imagenes, team1, team2, league, t0) {
  const n = imagenes.length;
  try {
    const texto = "Lee las capturas adjuntas y devuelve el JSON con este formato:\n" + JSON.stringify(CAPTURA_SCHEMA, null, 2);
    const partes =
      provider === "gemini"
        ? [...imagenes.map(i => ({ inlineData: { mimeType: i.mime, data: i.data } })), { text: texto }]
        : [...imagenes.map(i => ({ type: "image", source: { type: "base64", media_type: i.mime, data: i.data } })), { type: "text", text: texto }];
    const system = capturasSystem(cfg, team1, team2, league);
    const r =
      provider === "gemini"
        ? await geminiAnalysis(cfg, partes, t0, system, { maxMs: CAPTURAS_MS })
        : await claudeAnalysis(cfg, partes, t0, system, { maxMs: CAPTURAS_MS });
    return normalizarCapturas(r.analisis, team1, team2, n);
  } catch (e) {
    return { estado: "error", n, motivo: redactSecrets(textoCorto(e && e.message, 220)) || "error inesperado" };
  }
}

// Las capturas que llegan en la consulta, comprobadas. Un formato raro se rechaza con un mensaje claro.
function capturasDe(lista) {
  if (lista === undefined || lista === null) return [];
  if (!Array.isArray(lista))
    throw new AppError("Las capturas llegaron en un formato que no se reconoce. Quítalas y vuelve a agregarlas.", 400);
  if (lista.length > CAPTURAS_MAX)
    throw new AppError("Solo se pueden mandar hasta " + CAPTURAS_MAX + " capturas por análisis.", 400);
  return lista.map(f => {
    const mime = String((f && f.mime) || "").toLowerCase();
    const data = String((f && f.data) || "");
    if (!CAPTURAS_MIMES.includes(mime) || !data || data.length > CAPTURA_B64_MAX || !/^[A-Za-z0-9+/]+=*$/.test(data))
      throw new AppError("Una de las capturas no se pudo leer. Quítala y vuelve a agregarla.", 400);
    return { mime, data };
  });
}

// Tiempo máximo de una consulta de IA: el del análisis completo, o el que pida la llamada (la lectura de capturas).
const topeMs = opts => (opts && opts.maxMs ? Math.min(TOTAL_BUDGET_MS, opts.maxMs) : TOTAL_BUDGET_MS);


/* ══ PICK ALTERNATIVO (otros mercados del mismo partido) ═══════════════════════════════════════════════
   Cuando el pick del mercado elegido sale con menos de 60 % de confianza, el bot revisa los DEMÁS mercados de ese partido
   (los que tienen estadísticas gratuitas y cuotas publicadas), calcula la probabilidad implícita de cada opción sin el margen
   de la casa y le pide a la IA la selección más sólida de cada mercado. Se queda con la mejor si llega a 60 %; si ninguna llega,
   lo dice. The Odds API cobra 1 crédito por mercado revisado (de 1 a 6 en total) y solo cuando hace falta; las estadísticas
   se calculan con los mismos últimos 5 partidos, sin consultas nuevas a las APIs de datos.
   Todo lo que devuelve la IA se valida contra los datos reales: no puede inventar un mercado, una opción ni una cuota. */

const ALT_MIN_CONF = 60;         // por debajo de esta confianza se busca otro mercado (y es el mínimo que debe tener la alternativa)
const ALT_MIN_IMPLIED = 40;      // una selección que las casas dan por debajo de este % no se presenta como pick seguro
const ALT_LOW_IMPLIED_CAP = 55;  // tope de confianza de esa selección
const ALT_MIN_MS_LEFT = 24000;   // tiempo que debe quedar (cuotas + IA) para intentarlo
const ALT_AI_MIN_MS = 14000;     // tiempo que debe quedar cuando ya están las cuotas y falta la IA
const ALT_ODDS_MS = 13000;       // lo máximo que se espera por las cuotas de cada mercado
const ALT_DEFAULT_MAX_CONF = 75; // tope de confianza si el deporte no define maxConf (fútbol)
const ALT_MAX_MARKETS = 6;       // tope de mercados que se revisan (cuida los créditos de The Odds API)

// ALT_PICK=off en Vercel apaga la función (el análisis sale igual que antes, sin esta parte).
const altEnabled = () => !/^(off|no|0|false|apagado|desactivado)$/i.test(String(process.env.ALT_PICK || "").trim());

const altCap = cfg => Math.min(100, Number.isFinite(cfg.maxConf) ? cfg.maxConf : ALT_DEFAULT_MAX_CONF);

// Lo que se cuenta en cada mercado: "goles", "puntos", "carreras"…
const altNoun = (cfg, m) =>
  m.stat === "goles_1t" ? "goles en el primer tiempo" : m.stat === "puntos_1t" ? "puntos en la primera mitad" : cfg.unidadKey;
// "(run line)", "(puck line)", "(spread)" del nombre del mercado; si no tiene, "hándicap".
const altHandicapName = m => {
  const x = /\(([^)]+)\)/.exec(m.label || "");
  return x ? x[1] : "hándicap";
};

// La selección escrita como la leería una persona ("Más de 2.5 goles", "Chiefs -3.5 (spread)").
function altSelectionText(cfg, m, col, linea, names) {
  const [n1, n2] = names;
  const L = linea !== null && linea !== undefined && Number.isFinite(linea) ? linea : null;
  if (m.kind === "winner3") return col === "1" ? "Victoria de " + n1 : col === "2" ? "Victoria de " + n2 : "Empate";
  if (m.kind === "winner2") return "Gana " + (col === "1" ? n1 : n2);
  if (m.kind === "winner_h1")
    return col === "1" ? "Gana " + n1 + " la primera mitad" : col === "2" ? "Gana " + n2 + " la primera mitad" : "Empate en la primera mitad";
  if (m.kind === "total" && L !== null) {
    const who = m.team === "home" ? n1 + ": " : m.team === "away" ? n2 + ": " : "";
    return who + (col === "MAS" ? "Más de " : "Menos de ") + L + " " + altNoun(cfg, m);
  }
  if (m.kind === "handicap" && L !== null)
    return (col === "1" ? n1 + " " + signed(L) : n2 + " " + signed(-L)) + " (" + altHandicapName(m) + ")";
  if (m.kind === "btts") return "Ambos equipos marcan: " + (col === "SI" ? "Sí" : "No");
  if (m.kind === "dc")
    return col === "1X" ? n1 + " o empate (1X)" : col === "X2" ? n2 + " o empate (X2)" : n1 + " o " + n2 + ", sin empate (12)";
  return m.label + ": " + col;
}

// Los otros mercados del deporte que se pueden revisar: con cuotas en The Odds API y con estadísticas gratuitas
// (se comprueba ANTES de pedir cuotas, para no gastar créditos en un mercado que no se podría analizar).
function altCandidates(cfg, mk, rows1, rows2, names) {
  const ok = [];
  const sinDatos = [];
  for (const m of MARKETS[cfg.key] || []) {
    if (m.id === mk.id || m.kind === "prop" || !m.odds) continue;
    const st = marketStats(m, { rows1, rows2, line: null, lineSrc: null, player: "", names });
    if (st.datos === "sin_datos") sinDatos.push(m.label);
    else ok.push(m);
  }
  return { ok: ok.slice(0, ALT_MAX_MARKETS), sinDatos };
}

// Cuotas y probabilidad de cada opción de un mercado: la mejor cuota (y su casa) y la probabilidad media de las casas sin margen.
// La doble oportunidad de hockey no tiene cuotas de casa: sale del 1X2 a 60 minutos y su cuota es una cuota justa de REFERENCIA.
function altOptions(m, od) {
  const casas = Object.keys(od.cuotas || {}).length;
  if (!casas || !od.cols) return null;
  if (m.kind === "dc" && m.ref3) {
    const dc = dcFrom3way(impliedProbs(od.cuotas, od.cols));
    if (!dc) return null;
    return {
      casas,
      opciones: ["1X", "12", "X2"].map(c => ({ col: c, prob: dc[c].probabilidad_pct, cuota: dc[c].cuota_justa, casa: null, referencia: true }))
    };
  }
  const probs = impliedProbs(od.cuotas, od.cols, impliedTotal(m));
  if (!probs) return null;
  const opciones = [];
  for (const c of od.cols) {
    const b = bestFor(od.cuotas, c);
    if (b && Number.isFinite(probs[c])) opciones.push({ col: c, prob: probs[c], cuota: b.valor, casa: b.casa, referencia: false });
  }
  return opciones.length >= 2 ? { casas, opciones } : null;
}

// El bloque de un mercado para la IA (reglas, línea, opciones con cuotas y probabilidades, estadísticas) y lo que el servidor
// necesita para validar la respuesta. null si el mercado no se puede revisar.
function altEvidence(cfg, m, od, rows1, rows2, names, modelo) {
  const o = altOptions(m, od);
  if (!o) return null;
  const linea = od.linea !== undefined && od.linea !== null && Number.isFinite(od.linea) ? od.linea : null;
  if ((m.kind === "total" || m.kind === "handicap") && linea === null) return null;
  const st = marketStats(m, { rows1, rows2, line: linea, lineSrc: "cuotas", player: "", names });
  if (st.datos === "sin_datos") return null;
  const p = st.payload;
  const probs = modelo ? modelo.todas(m, linea) : null; // probabilidad del modelo de hockey (solo con datos de la NHL)
  const opciones = o.opciones.map(x => ({
    ...x,
    texto: altSelectionText(cfg, m, x.col, linea, names),
    modeloPct: probs && probs[x.col] !== undefined ? probs[x.col] : null
  }));
  const ev = { mercado_id: m.id, mercado: m.label, tipo: p.tipo, reglas: p.reglas };
  if (linea !== null) ev.linea = linea;
  ev.casas_con_cuotas = o.casas;
  ev.opciones = opciones.map(x => {
    const r = { pick_col: x.col, seleccion: x.texto, mejor_cuota: x.cuota };
    if (x.casa) r.casa = x.casa;
    r.probabilidad_implicita_pct = x.prob;
    if (x.modeloPct != null) r.probabilidad_modelo_pct = x.modeloPct;
    if (x.referencia) r.nota = "cuota justa calculada como referencia: no es una cuota de una casa";
    return r;
  });
  ev.datos = st.datos;
  if (p.aviso_de_datos) ev.aviso_de_datos = p.aviso_de_datos;
  ev.estadisticas = p.estadisticas;
  return { ev, m, linea, datos: st.datos, opciones };
}

function altSystemPrompt(cfg) {
  return (
    "Eres un tipster profesional de " + cfg.nombre + " con 15 años de experiencia. " +
    "El usuario eligió un mercado y su análisis salió con POCA confianza (menos de " + ALT_MIN_CONF + " %). " +
    "Tu tarea ahora es revisar los OTROS mercados del MISMO partido ('mercados_candidatos') y, de cada uno, elegir la selección más sólida " +
    "y decir con qué confianza se cumpliría; después el sistema se queda con la mejor. " +
    "Analizas SOLO con los datos que recibes: la forma de los últimos 5 partidos, las estadísticas ya calculadas de cada mercado ('estadisticas') " +
    "y las cuotas reales ('opciones'). No inventes lesiones, noticias, alineaciones, estadísticas ni cuotas. " +
    (cfg.nota ? cfg.nota + " " : "") +
    (cfg.capturas ? CAPTURA_NOTA + " " : "") +
    "Reglas: (1) La confianza es tu estimación honesta de que esa selección se cumpla; no la subas para tener algo que ofrecer. " +
    "Si ningún mercado tiene una selección clara, pon confianzas bajas (50 o menos): es una respuesta válida y útil. " +
    "(2) " + (cfg.muestra || "Cinco partidos son una muestra pequeña: ") + "la confianza no pasa de " + altCap(cfg) + ". " +
    "(3) Compara cada selección con su 'probabilidad_implicita_pct' (la de las casas, sin margen): si tu confianza es mucho mayor, " +
    "di en 'razon' qué datos lo justifican; una selección con menos de " + ALT_MIN_IMPLIED + " % de probabilidad implícita no pasa de " + ALT_LOW_IMPLIED_CAP + ". " +
    "(4) Si 'datos' de un mercado es 'parciales', su confianza no pasa de " + PARTIAL_DATA_MAX_CONF + "; dilo en 'riesgos'. " +
    "(5) Cada mercado se evalúa con SU propio bloque de estadísticas: no mezcles datos de un mercado con los de otro. " +
    "(6) Si una cuota trae la nota de que es de referencia, no la presentes como la cuota de una casa. " +
    "(7) No evalúes el mercado del análisis principal (ya salió con poca confianza). " +
    (cfg.modelo ? "(8) Si una opción trae 'probabilidad_modelo_pct', tu confianza para ella no puede pasar de ese valor + " + HOCKEY.TOLERANCIA + ": el sistema la recorta. " : "") +
    (cfg.lineaRef ? "(9) En la NBA la confianza de cada selección no pasa de su 'probabilidad_implicita_pct' + " + NBA_LINEA.TOLERANCIA + ": el sistema la recorta. " : "") +
    "Devuelves un objeto en 'evaluaciones' por cada mercado candidato, con 'mercado_id' igual al recibido y 'pick_col' igual a una de las 'pick_col' de sus 'opciones'. " +
    "Respondes ÚNICAMENTE con un objeto JSON válido, sin texto adicional, sin markdown y sin backticks."
  );
}

function altUserMsg(base, principal, candidatos) {
  const schema = {
    resumen: "1-2 frases: por qué el mercado elegido quedó flojo y qué muestran los otros mercados",
    evaluaciones: [{
      mercado_id: "el mercado_id de un mercado candidato",
      pick_col: "la pick_col de la opción elegida de ese mercado",
      confianza: 55,
      razon: "1-2 frases con los datos que apoyan esa selección",
      riesgos: ["lo que puede salir mal"]
    }]
  };
  return (
    "Revisa los otros mercados de este partido con los datos reales y devuelve el JSON.\n\n" +
    "DATOS REALES:\n" + JSON.stringify({ ...base, analisis_principal: principal, mercados_candidatos: candidatos }, null, 2) + "\n\n" +
    "Esquema a completar (un objeto en 'evaluaciones' por cada mercado candidato):\n" + JSON.stringify(schema, null, 2)
  );
}

const nivelOf = c => (c >= 70 ? "strong" : c >= 55 ? "medium" : "risky");

// De lo que contestó la IA, solo vale lo que coincide con los datos: un mercado revisado, una opción de ese mercado y una confianza
// dentro de los topes. De cada mercado se toma una sola evaluación (la de más confianza). Devuelve la lista ordenada, la mejor primero.
function altRank(cfg, evid, ai) {
  const cap = altCap(cfg);
  const byId = new Map(evid.map(e => [e.ev.mercado_id, e]));
  const byName = new Map(evid.map(e => [norm(e.ev.mercado), e]));
  const best = new Map();
  for (const x of Array.isArray(ai && ai.evaluaciones) ? ai.evaluaciones : []) {
    if (!x || typeof x !== "object") continue;
    // El mercado se reconoce por su id; si la IA puso el nombre en su lugar, también vale (es el mismo mercado de la lista).
    const e = byId.get(String(x.mercado_id == null ? "" : x.mercado_id).trim()) ||
      byName.get(norm(x.mercado_id)) || byName.get(norm(x.mercado));
    if (!e) continue;
    const col = String(x.pick_col == null ? "" : x.pick_col).trim().toUpperCase();
    const opt = e.opciones.find(o => o.col.toUpperCase() === col);
    if (!opt) continue;
    const raw = parseFloat(String(x.confianza).replace(",", "."));
    if (!Number.isFinite(raw)) continue;
    let conf = Math.min(Math.max(0, Math.min(100, Math.round(raw))), cap);
    if (e.datos === "parciales") conf = Math.min(conf, PARTIAL_DATA_MAX_CONF);
    if (opt.modeloPct != null) conf = Math.min(conf, Math.round(opt.modeloPct) + HOCKEY.TOLERANCIA); // tope del modelo de hockey
    if (opt.prob < ALT_MIN_IMPLIED) conf = Math.min(conf, ALT_LOW_IMPLIED_CAP);
    // NBA: cada selección no pasa de su probabilidad sin margen + NBA_LINEA.TOLERANCIA (la línea de mercado es la referencia).
    if (cfg.lineaRef && Number.isFinite(opt.prob)) conf = Math.min(conf, Math.round(opt.prob) + NBA_LINEA.TOLERANCIA);
    const cur = best.get(e.m.id);
    if (cur && cur.confianza >= conf) continue;
    best.set(e.m.id, {
      e, opt, confianza: conf,
      razon: clean(x.razon, 500) || null,
      riesgos: (Array.isArray(x.riesgos) ? x.riesgos : []).map(r => clean(r, 180)).filter(Boolean).slice(0, 3)
    });
  }
  return [...best.values()].sort((a, b) => b.confianza - a.confianza || b.opt.prob - a.opt.prob);
}

// Una fila ya validada, como la devuelve la API.
function altRow(r, withReason) {
  const o = {
    mercado_id: r.e.m.id,
    mercado: r.e.m.label,
    seleccion: r.opt.texto,
    linea: r.e.linea,
    col: r.opt.col,
    cuota: r.opt.cuota,
    casa: r.opt.casa,
    referencia: r.opt.referencia,
    prob_implicita: r.opt.prob,
    confianza: r.confianza
  };
  if (withReason) {
    o.nivel = nivelOf(r.confianza);
    o.razon = r.razon;
    o.riesgos = r.riesgos;
  }
  return o;
}

// Los datos del partido que ya se le dieron a la IA, sin lo que es propio del mercado elegido (cuotas, estadísticas, línea…).
const ALT_DROP = [
  "mercado_de_interes", "cuota_objetivo_del_usuario", "mercado_de_las_cuotas", "cuotas_por_casa", "cuotas_1X2_por_casa",
  "mercado_analizado", "probabilidades_implicitas_sin_margen_pct", "doble_oportunidad_a_partir_del_1X2", "prediccion_api_football"
];
const altBase = payload => Object.fromEntries(Object.entries(payload).filter(([k]) => !ALT_DROP.includes(k)));

// Busca el pick alternativo. NUNCA lanza error: pase lo que pase, el análisis principal se entrega igual.
//   estado: "sugerida" (hay un pick con 60 % o más) · "sin_alternativa" (se revisó y ninguno llega) ·
//           "no_buscada" (no se pudo intentar y se dice por qué) · "error" (falló algo al revisar)
async function buildAlternative({ provider, cfg, mk, data, t1, t2, s1, s2, rows1, rows2, modelo, base, principal, conf, t0 }) {
  const left = () => TOTAL_BUDGET_MS - (Date.now() - t0);
  const out = (estado, motivo, extra) => ({ estado, umbral: ALT_MIN_CONF, motivo, revisados: [], no_revisados: [], ...(extra || {}) });
  const names = [t1.name, t2.name];
  try {
    if (data.planLimited)
      return out("no_buscada", "No se buscó otro mercado: los últimos partidos son muy viejos (fuera de temporada) y con esos datos ningún mercado sale seguro.");
    if (data.altOdds === undefined)
      return out("no_buscada", "El pick alternativo solo funciona con los datos gratuitos (football-data.org, BALLDONTLIE, NHL o MLB + The Odds API); con API-Sports no está disponible.");
    if (!process.env.ODDS_API_KEY)
      return out("no_buscada", "No se buscó otro mercado: falta la variable ODDS_API_KEY en Vercel, y sin cuotas no se pueden comparar los mercados.");
    if (!data.altOdds)
      return out("no_buscada", "No se buscó otro mercado: no hay un partido próximo programado con cuotas publicadas.");
    if (left() < ALT_MIN_MS_LEFT)
      return out("no_buscada", "No se buscó otro mercado: el análisis ya usó casi todo el tiempo disponible. Vuelve a intentarlo.");

    const { ok, sinDatos } = altCandidates(cfg, mk, rows1, rows2, names);
    const noRev = sinDatos.map(l => ({ mercado: l, motivo: "sin estadísticas gratuitas" }));
    if (!ok.length)
      return out("no_buscada", "No hay otros mercados con estadísticas gratuitas para comparar en este deporte.", { no_revisados: noRev });

    /* 1. Cuotas de cada mercado, todas a la vez (cada una con su límite de tiempo) */
    const got = await Promise.all(ok.map(async m => {
      try {
        const od = await withDeadline(data.altOdds(m, null), ALT_ODDS_MS, "timeout");
        return { m, od: od === "timeout" ? null : od, tarde: od === "timeout" };
      } catch (e) {
        return { m, od: null, err: redactSecrets(e && e.message) };
      }
    }));

    /* 2. Bloques para la IA */
    const evid = [];
    const firstWhy = [];
    for (const g of got) {
      const e = g.od && Object.keys(g.od.cuotas || {}).length ? altEvidence(cfg, g.m, g.od, rows1, rows2, names, modelo) : null;
      if (e) {
        evid.push(e);
      } else {
        noRev.push({ mercado: g.m.label, motivo: g.tarde ? "las cuotas tardaron demasiado" : "sin cuotas publicadas" });
        const why = g.od && g.od.avisos && g.od.avisos[0];
        if (why && !firstWhy.includes(why)) firstWhy.push(why);
      }
    }
    if (!evid.length)
      return out(
        "no_buscada",
        "The Odds API todavía no tiene cuotas de los otros mercados de este partido" + (firstWhy.length ? ": " + redactSecrets(firstWhy[0]) : "."),
        { no_revisados: noRev }
      );

    /* 3. La IA elige la selección más sólida de cada mercado */
    if (left() < ALT_AI_MIN_MS)
      return out("no_buscada", "No se buscó otro mercado: ya no quedaba tiempo para el análisis. Vuelve a intentarlo.", { no_revisados: noRev });
    const ai = await aiAsk(provider, cfg, altSystemPrompt(cfg), altUserMsg(base, principal, evid.map(e => e.ev)), t0);
    const ranking = altRank(cfg, evid, ai.analisis);
    const resumen = clean(ai.analisis && ai.analisis.resumen, 400) || null;
    const revisados = ranking.map(r => altRow(r, false));
    const common = { resumen, revisados, no_revisados: noRev, ia: ai.ia };

    if (!ranking.length)
      return out("error", "La IA no devolvió una revisión válida de los otros mercados. Intenta de nuevo.", common);
    const top = ranking[0];
    const n = ranking.length;
    if (top.confianza >= ALT_MIN_CONF && top.confianza > conf)
      return out(
        "sugerida",
        "El pick elegido quedó en " + conf + " % (menos de " + ALT_MIN_CONF + " %). Revisé " + n + (n === 1 ? " mercado más" : " mercados más") +
          " del mismo partido y este es el más sólido.",
        { ...common, pick: { ...altRow(top, true), ...(cfg.key === "hockey" ? { stake: stakeHockey(top.opt.modeloPct, top.confianza) } : {}) } }
      );
    return out(
      "sin_alternativa",
      "El pick elegido quedó en " + conf + " %. Revisé " + n + (n === 1 ? " mercado más" : " mercados más") + " del mismo partido y ninguno llega a " +
        ALT_MIN_CONF + " % de confianza (el mejor: " + top.e.m.label + ", " + top.confianza + " %). Lo más prudente es no apostar este partido o esperar a tener más datos.",
      common
    );
  } catch (e) {
    return out("error", "No se pudo revisar los otros mercados: " + redactSecrets(e && e.message));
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
        'Por ahora el bot analiza fútbol, baloncesto, béisbol, hockey y fútbol americano (NFL). "' + sport + '" todavía no está disponible.',
        400
      );
    const market = clean(b.market, 80) || cfg.mercadoDefault;
    if (norm(team1) === norm(team2))
      throw new AppError("Elegiste el mismo equipo como local y visitante.", 400);

    // Mercado de la lista (con su jugador y su línea, si los usa). Un nombre que no está en la lista se analiza como antes.
    const mk = resolveMarket(cfg, market);
    const player = clean(b.player, 60);
    const lineIn = parseLine(b.line);
    if (Number.isNaN(lineIn))
      throw new AppError("La línea debe ser un número, por ejemplo 2.5 (o -1.5 en un hándicap).", 400);
    if (mk && (mk.kind === "total" || mk.kind === "prop") && lineIn !== null && lineIn <= 0)
      throw new AppError("La línea de este mercado debe ser mayor que 0 (por ejemplo 2.5).", 400);
    if (mk && mk.kind === "prop" && !player)
      throw new AppError("Escribe el nombre del " + (mk.pitcher ? "pitcher abridor" : "jugador") + " para analizar «" + mk.label + "».", 400);
    const usesLine = !!mk && (mk.kind === "total" || mk.kind === "handicap" || mk.kind === "prop");
    const userLine = usesLine ? (lineIn !== null ? lineIn : mk.forcedLine !== undefined ? mk.forcedLine : null) : null;
    const mkc = mk ? { mk, line: userLine, player: mk.kind === "prop" ? player : "" } : null;

    // Se validan las claves ANTES de gastar consultas de las APIs de datos.
    // Fútbol: con FOOTBALL_DATA_TOKEN se usan los datos gratis de football-data.org. Las ligas de football-data.co.uk
    // sin plan gratis (emuFutbol) usan sus CSV y no piden token.
    // Baloncesto: con BALLDONTLIE_API_KEY y liga NBA (o sin liga) se usan los datos gratis de BALLDONTLIE.
    // Hockey y béisbol: con liga NHL / MLB (o sin liga) se usan las APIs gratuitas de la NHL y la MLB, que no piden clave.
    // Fútbol americano: solo con BALLDONTLIE_API_KEY y la liga NFL (o sin liga); no tiene otra fuente de respaldo.
    // Ligas de football-data.co.uk sin plan gratis (League One, MLS…): no piden token, salen de sus CSV.
    const emuFutbol = cfg.key === "futbol" && !!emuDeTexto(league);
    const freeFootball = cfg.key === "futbol" && (!!process.env.FOOTBALL_DATA_TOKEN || emuFutbol);
    const freeNba = cfg.key === "baloncesto" && !!process.env.BALLDONTLIE_API_KEY && wantsNba(league);
    const freeNhl = cfg.key === "hockey" && wantsNhl(league);
    const freeMlb = cfg.key === "beisbol" && wantsMlb(league);
    const freeNfl = cfg.key === "americano" && !!process.env.BALLDONTLIE_API_KEY && wantsNfl(league);
    if (cfg.key === "americano" && !freeNfl)
      throw new AppError(
        process.env.BALLDONTLIE_API_KEY
          ? "La versión gratis de fútbol americano solo cubre la NFL. «" + league + "» todavía no está disponible."
          : "Falta la variable BALLDONTLIE_API_KEY en Vercel (gratis en app.balldontlie.io) para analizar la NFL (es la misma clave de la NBA).",
        process.env.BALLDONTLIE_API_KEY ? 400 : 500
      );
    if (!freeFootball && !freeNba && !freeNhl && !freeMlb && !freeNfl && !apiKeyFor(cfg))
      throw new AppError(
        cfg.key === "futbol"
          ? "Falta la variable FOOTBALL_DATA_TOKEN en Vercel (gratis en football-data.org), o FOOTBALL_API_KEY si usas API-Football (Settings → Environment Variables)."
          : cfg.key === "baloncesto"
            ? process.env.BALLDONTLIE_API_KEY
              ? "La versión gratis de baloncesto solo cubre la NBA. Para «" + league + "» hace falta FOOTBALL_API_KEY (API-Sports) en Vercel (Settings → Environment Variables)."
              : "Falta la variable BALLDONTLIE_API_KEY en Vercel (gratis en app.balldontlie.io) para analizar la NBA, o FOOTBALL_API_KEY si usas API-Sports (Settings → Environment Variables)."
            : cfg.key === "hockey"
              ? "La versión gratis de hockey solo cubre la NHL. Para «" + league + "» hace falta FOOTBALL_API_KEY (API-Sports) en Vercel (Settings → Environment Variables)."
              : "La versión gratis de béisbol solo cubre la MLB. Para «" + league + "» hace falta FOOTBALL_API_KEY (API-Sports) en Vercel (Settings → Environment Variables).",
        500
      );
    const provider = aiProvider();
    if (!provider)
      throw new AppError(
        "Falta la variable GEMINI_API_KEY en Vercel (gratis en aistudio.google.com/apikey) o, si prefieres Claude, ANTHROPIC_API_KEY (Settings → Environment Variables).",
        500
      );

    /* Capturas de pantalla (alineaciones, lesionados y suspendidos): la IA las lee mientras se buscan los datos. */
    const imagenes = capturasDe(b.images);
    const lecturaCapturas = imagenes.length ? leerCapturas(provider, cfg, imagenes, team1, team2, league, t0) : null;

    /* 1-3. Datos reales: equipos, últimos 5, próximo partido, cuotas */
    const args = { team1, team2, league, mkc };
    let nbaFree = freeNba;
    let nhlFree = freeNhl;
    let mlbFree = freeMlb;
    let data;
    if (cfg.key === "futbol") {
      data = await (freeFootball ? loadFootballFD : loadFootball)(cfg, args);
    } else if (freeNfl) {
      data = await loadNflFree(cfg, args);
    } else if (freeNba) {
      try {
        data = await loadNbaFree(cfg, args);
      } catch (e) {
        // Con una clave de API-Sports, un equipo que no es de la NBA (Euroliga, etc.) se busca ahí.
        if (!(e && e.notNba && apiKeyFor(cfg))) throw e;
        nbaFree = false;
        data = await loadOther(cfg, args);
      }
    } else if (freeNhl || freeMlb) {
      try {
        data = await loadLeagueFree(freeNhl ? NHL_SPEC : MLB_SPEC, cfg, args);
      } catch (e) {
        // Un equipo que no es de la NHL / MLB, o una API gratuita caída o cambiada: con clave de API-Sports se busca ahí.
        const fallback = !!e && (e.notFree || (e instanceof AppError && e.status >= 502));
        if (!(fallback && apiKeyFor(cfg))) throw e;
        nhlFree = false;
        mlbFree = false;
        data = await loadOther(cfg, args);
      }
    } else {
      data = await loadOther(cfg, args);
    }
    const { t1, t2, s1, s2, avisos, prediccion } = data;
    // Base de los mercados: en la NHL son hasta 30 partidos por equipo (la forma de 5 sigue en pantalla); en el resto, los últimos 5.
    const rows1 = data.rows1 || s1.ultimos5;
    const rows2 = data.rows2 || s2.ultimos5;
    // API-Sports solo trae las cuotas del ganador / 1X2: no se mezclan con otro mercado.
    const legacyMismatch = !!mk && !data.marketAware && !isBaseMarket(mk);
    const cuotas = legacyMismatch ? {} : data.cuotas;
    const cols = legacyMismatch ? mk.cols : data.cols;
    const mercadoCuotas = legacyMismatch ? null : data.mercadoCuotas;
    if (legacyMismatch && Object.keys(data.cuotas).length)
      avisos.push(
        "Las cuotas de API-Sports son del ganador / 1X2 y no corresponden a «" + mk.label + "»: no se muestran. " +
        "Con los datos gratuitos (football-data.org / BALLDONTLIE + The Odds API) sí se piden las cuotas de este mercado."
      );
    const hasOdds = Object.keys(cuotas).length > 0;
    const tz = process.env.APP_TIMEZONE || "America/Tegucigalpa";
    // Con los datos gratis de la NBA no hay lesiones: la IA recibe esa advertencia y un tope de confianza menor.
    const aiBase = freeNfl
      ? { ...cfg, nota: cfg.nota + " " + NFL_NOTE }
      : nbaFree
        ? { ...cfg, maxConf: 70, muestra: NBA_MUESTRA, nota: cfg.nota + " " + NBA_NOTE, lineaRef: true }
        : nhlFree
          ? data.modelo
            ? { ...cfg, nota: cfg.nota + " " + NHL_NOTE + " " + HOCKEY_MODELO_NOTE, muestra: HOCKEY_MUESTRA, modelo: true }
            : { ...cfg, nota: cfg.nota + " " + NHL_NOTE }
          : mlbFree
            ? { ...cfg, nota: MLB_NOTE }
            : cfg;
    const aiCfg = mk ? { ...aiBase, marketAware: true } : aiBase;

    // Estadísticas del mercado elegido (con los últimos 5 partidos de cada equipo) y la línea que se analiza:
    // la que escribió el usuario, si no la principal de las casas y, si no hay, una línea típica de referencia.
    let mstats = null;
    let lineSrc = null;
    let effLine = null;
    if (mk) {
      const oddsLine = data.linea !== undefined && data.linea !== null ? data.linea : null;
      lineSrc = userLine !== null ? "usuario" : oddsLine !== null ? "cuotas" : mk.defLine !== undefined ? "referencia" : null;
      effLine = userLine !== null ? userLine : oddsLine !== null ? oddsLine : mk.defLine !== undefined ? mk.defLine : null;
      mstats = marketStats(mk, {
        rows1, rows2, line: effLine, lineSrc, player,
        jugadorResuelto: data.jugador, jugadorData: data.jugadorData, names: [t1.name, t2.name]
      });
    }
    // Modelo de hockey: probabilidad (%) de cada selección de este mercado, con la misma línea que se analiza (null si no aplica).
    const probModelo = mk && data.modelo ? data.modelo.todas(mk, effLine) : null;
    if (mstats && probModelo) mstats.payload.probabilidad_modelo_pct = probModelo;

    // Lo que se leyó de las capturas (si se mandó alguna) entra al análisis como datos del usuario.
    const capturas = lecturaCapturas ? await lecturaCapturas : null;
    const capturasOk = capturas && capturas.estado === "leidas" ? capturas : null;

    /* 4. Análisis de Claude con datos reales */
    const payload = {
      partido: t1.name + " (local) vs " + t2.name + " (visitante)",
      competicion: data.competicion || league || "No especificada",
      fecha: data.when.fecha
        ? data.when.fecha + (data.when.hora ? " " + data.when.hora + " (" + tz + ")" : "")
        : "Sin partido próximo programado",
      estadio: data.estadio,
      mercado_de_interes: mk ? mk.label : market,
      cuota_objetivo_del_usuario: cuota || null,
      contexto_del_usuario: ctx || null,
      local: compactTeam(aiCfg, t1.name, s1),
      visitante: compactTeam(aiCfg, t2.name, s2)
    };
    if (cfg.key === "futbol" && !freeFootball) payload.prediccion_api_football = prediccion;
    if (cfg.key === "futbol" && (!mk || isBaseMarket(mk))) {
      payload.cuotas_1X2_por_casa = hasOdds ? cuotas : null;
    } else {
      payload.mercado_de_las_cuotas = hasOdds ? mercadoCuotas : null;
      payload.cuotas_por_casa = hasOdds ? cuotas : null;
    }
    if (mstats) payload.mercado_analizado = mstats.payload;
    if (data.modelo) payload.modelo_del_partido = data.modelo.resumen;
    // La probabilidad sin margen de la línea de mercado. En la NBA es la referencia de la confianza, también para el ganador.
    const esLineaNba = !!aiBase.lineaRef;
    const impliedMain = hasOdds && (esLineaNba || (mk && !isBaseMarket(mk))) ? impliedProbs(cuotas, cols, impliedTotal(mk)) : null;
    if (impliedMain) {
      payload.probabilidades_implicitas_sin_margen_pct = impliedMain;
      if (mk && mk.kind === "dc" && mk.ref3) payload.doble_oportunidad_a_partir_del_1X2 = dcFrom3way(impliedMain);
    }
    if (data.payloadExtra) Object.assign(payload, data.payloadExtra);
    payload.avisos_de_datos = avisos;
    if (capturasOk) payload.capturas_del_usuario = { nota: CAPTURA_NOTA_DATOS, local: capturasOk.local, visitante: capturasOk.visitante };
    // Con capturas, la IA sabe que sus bajas y alineaciones sí son datos, aunque la nota del deporte diga otra cosa.
    const aiCfgUso = capturasOk ? { ...aiCfg, capturas: true } : aiCfg;

    const ai = await aiAnalysis(
      provider, aiCfgUso, payload, { cols, mercadoCuotas, hasOdds, mk }, t0
    );
    const analisis = ai.analisis;
    const aiAlertas = (Array.isArray(analisis.alertas) ? analisis.alertas : []).map(String); // las de la IA, antes de sumar las de los datos

    /* 5. Normalizar lo que devuelve Claude (no se confía en su formato) */
    const rawConf = parseFloat(String(analisis.confianza).replace(",", "."));
    let conf = Number.isFinite(rawConf) ? Math.max(0, Math.min(100, Math.round(rawConf))) : 50;
    // Con un plan de la API que no trae la temporada actual, el análisis usa partidos viejos:
    // nunca puede salir como una recomendación segura, diga lo que diga el modelo.
    if (data.planLimited) conf = Math.min(conf, PLAN_LIMITED_MAX_CONF);
    // Sin estadísticas del mercado (córners, tarjetas, jugadores…) nunca puede salir como una apuesta segura.
    if (mstats && mstats.datos === "sin_datos") conf = Math.min(conf, NO_DATA_MAX_CONF);
    else if (mstats && mstats.datos === "parciales") conf = Math.min(conf, PARTIAL_DATA_MAX_CONF);
    // Hockey (modelo): la confianza no pasa de la probabilidad del modelo para la selección elegida, más HOCKEY.TOLERANCIA.
    const colPick = analisis.pick_col == null ? "" : String(analisis.pick_col).trim().toUpperCase();
    const tope = topeDelModelo(probModelo, colPick);
    const confSinTope = conf;
    if (tope && conf > tope.tope) conf = tope.tope;
    // NBA: la confianza no pasa de la probabilidad de la línea de mercado para la selección elegida (ver lineaNba).
    const ajusteLinea = esLineaNba ? lineaNba(conf, impliedMain, colPick) : null;
    if (ajusteLinea) conf = ajusteLinea.conf;
    analisis.confianza = conf;
    analisis.nivel = conf >= 70 ? "strong" : conf >= 55 ? "medium" : "risky";
    analisis.pick = analisis.pick || "Sin pick claro";
    analisis.alertas = [
      ...avisos, ...(data.notas || []), ...(mstats ? mstats.alertas : []),
      ...(Array.isArray(analisis.alertas) ? analisis.alertas : []).map(String)
    ];
    if (tope && confSinTope > conf)
      analisis.alertas.push(
        "Confianza ajustada al modelo de hockey: de " + confSinTope + " % a " + conf + " % (el modelo da " + tope.prob + " % a esa selección)."
      );
    if (ajusteLinea && ajusteLinea.alerta) analisis.alertas.push(ajusteLinea.alerta);
    if (mstats && mstats.datos === "sin_datos") analisis.stake = "Sin stake: no hay datos verificados de este mercado";
    // Hockey: el stake lo fija la regla, no la IA. Usa la probabilidad de la columna elegida, la misma que usa el tope.
    else if (cfg.key === "hockey") analisis.stake = stakeHockey(probModelo && probModelo[colPick] !== undefined ? probModelo[colPick] : null, conf);
    analisis.picks_alt = (Array.isArray(analisis.picks_alt) ? analisis.picks_alt : []).filter(p => p && p.mercado);

    // Solo se acepta una columna que exista en las cuotas mostradas (en 2 opciones no hay "X").
    const col = analisis.pick_col == null ? "" : String(analisis.pick_col).trim().toUpperCase();
    const mejor = cols.includes(col) ? bestFor(cuotas, col) : null;

    /* 6. Pick alternativo: si el pick del mercado elegido quedó por debajo de 60 %, se revisan los demás mercados del partido */
    let alternativa = null;
    if (mk && conf < ALT_MIN_CONF && altEnabled())
      alternativa = await buildAlternative({
        provider, cfg: aiCfgUso, mk, data, t1, t2, s1, s2, rows1, rows2, modelo: data.modelo, conf, t0,
        base: altBase(payload),
        principal: {
          mercado: mk.label,
          linea: mstats && mstats.payload.linea !== undefined ? mstats.payload.linea : null,
          pick: analisis.pick,
          confianza: conf,
          razon: clean(analisis.razon, 500),
          alertas: aiAlertas.slice(0, 3).map(a => clean(a, 200))
        }
      });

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
      cuotas_cols: cols,
      cuotas_mercado: hasOdds ? mercadoCuotas : null,
      cuotas_labels: hasOdds && data.labels ? data.labels : null,
      mejor,
      mercado: mk && mstats
        ? {
            id: mk.id,
            nombre: mk.label,
            tipo: mk.kind,
            jugador: mstats.payload.jugador || null,
            linea: mstats.payload.linea !== undefined ? mstats.payload.linea : null,
            origen_linea: lineSrc,
            datos: mstats.datos,
            nota: mstats.payload.aviso_de_datos || null,
            probabilidad_modelo_pct: probModelo || null
          }
        : null,
      analisis,
      alternativa,
      ...(capturas ? { capturas_leidas: capturas } : {}),
      meta: {
        datos: freeFootball
          ? (emuFutbol ? "football-data.co.uk (CSV, sin cuotas)" : "football-data.org + The Odds API")
          : freeNfl
            ? "BALLDONTLIE (NFL) + The Odds API"
            : nbaFree
              ? "BALLDONTLIE + The Odds API"
              : nhlFree
                ? "NHL (api-web.nhle.com) + The Odds API"
                : mlbFree
                  ? "MLB (statsapi.mlb.com) + The Odds API"
                  : "API-Sports",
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
