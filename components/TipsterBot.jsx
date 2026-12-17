import { useState, useEffect, useRef } from "react";
import { ligasDe, equiposDe, ligaUnica, etiquetaLiga } from "./equipos";

/* Deportes: los que tienen datos reales (ok) y los que llegarán después. */
const SPORTS = [
  { id: "Futbol",     emoji: "⚽", ok: true  },
  { id: "Baloncesto", emoji: "🏀", ok: true  },
  { id: "Beisbol",    emoji: "⚾", ok: true  },
  { id: "Hockey",     emoji: "🏒", ok: true  },
  { id: "Americano",  emoji: "🏈", ok: true  },
  { id: "Tenis",      emoji: "🎾", ok: false },
  { id: "Rugby",      emoji: "🏉", ok: false },
  { id: "MMA/UFC",    emoji: "🥊", ok: false }
];

/* Mercados de cada deporte. El nombre (label) tiene que ser IGUAL al que usa el servidor (pages/api/analyze.js).
   line: casilla de línea (opcional), con un ejemplo · player: pide un jugador (obligatorio; "pitcher" = lanzador abridor)
   neg: la línea puede ser negativa (teclado normal) · hint: explicación corta
   sinDatos: aviso cuando las APIs gratuitas no traen la estadística de ese mercado */
const SIN_ESTADISTICA = "Las APIs gratuitas no traen esta estadística de los últimos partidos. Puedes pegar tus datos en «Contexto adicional» para que la IA los use, pero la confianza no pasa de 40% porque el bot no puede verificarlos.";
const SIN_JUGADOR     = "Las APIs gratuitas no traen estadísticas por jugador (cuando conectemos una de pago se llenarán solas). Puedes pegar sus últimos partidos en «Contexto adicional» para que la IA los use, pero la confianza no pasa de 40% porque el bot no puede verificarlos.";
const MARKETS = {
  Futbol: [
    { label: "1X2 (Resultado)" },
    { label: "Total de goles (Over/Under)", line: "2.5" },
    { label: "Doble oportunidad", hint: "1X: local o empate · 12: gana alguno de los dos · X2: visitante o empate." },
    { label: "BTTS (Ambos marcan)" },
    { label: "Total de córners", line: "9.5", sinDatos: SIN_ESTADISTICA },
    { label: "Hándicap", line: "-1.5", neg: true, hint: "La línea es la del equipo local: -1.5 si el local da 1.5 goles, +1.5 si los recibe." },
    { label: "Total de tarjetas", line: "4.5", sinDatos: SIN_ESTADISTICA },
    { label: "Total de goles 1er tiempo", line: "1.5" },
    { label: "Total de fueras de juego", line: "3.5", sinDatos: SIN_ESTADISTICA + " Además, las casas de la API de cuotas no ofrecen este mercado." },
    { label: "Total de remates a puerta", line: "8.5", sinDatos: SIN_ESTADISTICA + " Además, la API de cuotas solo trae los remates de cada jugador, no el total del partido." }
  ],
  Baloncesto: [
    { label: "Ganador del partido" },
    { label: "Hándicap (spread)", line: "-5.5", neg: true, hint: "La línea es la del equipo local: -5.5 si el local da 5.5 puntos, +5.5 si los recibe. Incluye la prórroga." },
    { label: "Total de puntos (Over/Under)", line: "225.5" },
    { label: "Ganador 1ra mitad", hint: "Usa los puntos de los dos primeros cuartos de los últimos partidos, si la API los trae." },
    { label: "Total de puntos 1ra mitad", line: "112.5" },
    { label: "Jugador: Puntos",   player: true, playerEx: "LeBron James", line: "24.5", sinDatos: SIN_JUGADOR },
    { label: "Jugador: Rebotes",  player: true, playerEx: "LeBron James", line: "8.5",  sinDatos: SIN_JUGADOR },
    { label: "Jugador: Bloqueos", player: true, playerEx: "Victor Wembanyama", line: "1.5", sinDatos: SIN_JUGADOR }
  ],
  Beisbol: [
    { label: "Ganador del partido", hint: "Incluye entradas extra." },
    { label: "Total de carreras (Over/Under)", line: "8.5", hint: "Incluye entradas extra." },
    { label: "Handicap (run line)", line: "-1.5", neg: true, hint: "La línea es la del equipo local: -1.5 si el local da 1.5 carreras, +1.5 si las recibe." },
    { label: "Jugador: Hits",         player: true, playerEx: "Aaron Judge", line: "0.5", sinDatos: SIN_JUGADOR },
    { label: "Jugador: Home runs",    player: true, playerEx: "Aaron Judge", line: "0.5", sinDatos: SIN_JUGADOR },
    { label: "Jugador: Bases totales", player: true, playerEx: "Aaron Judge", line: "1.5", sinDatos: SIN_JUGADOR },
    { label: "Pitcher abridor: Ponches", player: "pitcher", playerEx: "Gerrit Cole", line: "5.5", sinDatos: SIN_JUGADOR }
  ],
  Hockey: [
    { label: "Ganador del partido (incl. prórroga y penales)" },
    { label: "Handicap (puck line)", line: "-1.5", neg: true, hint: "La línea es la del equipo local: -1.5 si el local da 1.5 goles, +1.5 si los recibe." },
    { label: "Total de goles (Over/Under)", line: "5.5" },
    { label: "Doble oportunidad (60 min)", hint: "Cuenta el resultado a los 60 minutos: si hay prórroga o penales, se toma como empate." },
    { label: "Jugador: Remates a puerta", player: true, playerEx: "Auston Matthews", line: "2.5", sinDatos: SIN_JUGADOR },
    { label: "Jugador: Goles",            player: true, playerEx: "Auston Matthews", line: "0.5", sinDatos: SIN_JUGADOR },
    { label: "Jugador: Puntos",           player: true, playerEx: "Auston Matthews", line: "0.5", sinDatos: SIN_JUGADOR }
  ],
  Americano: [
    { label: "Ganador del partido", hint: "Incluye la prórroga (overtime)." },
    { label: "Hándicap (spread)", line: "-3.5", neg: true, hint: "La línea es la del equipo local: -3.5 si el local da 3.5 puntos, +3.5 si los recibe. Incluye la prórroga. Los márgenes de 3 y de 7 puntos son los que más pesan." },
    { label: "Total de puntos (Over/Under)", line: "44.5", hint: "Suma los puntos de los dos equipos e incluye la prórroga (overtime)." },
    { label: "Total de puntos del local (Over/Under)", line: "23.5", hint: "Solo los puntos que anota el equipo local, prórroga incluida. Casi solo las casas de EE. UU. ofrecen este mercado." },
    { label: "Total de puntos del visitante (Over/Under)", line: "20.5", hint: "Solo los puntos que anota el equipo visitante, prórroga incluida. Casi solo las casas de EE. UU. ofrecen este mercado." }
  ]
};
const marketOf = (sport, label) => (MARKETS[sport] || MARKETS.Futbol).find(m => m.label === label) || (MARKETS[sport] || MARKETS.Futbol)[0];

/* Las ligas y los equipos de cada deporte (los menús del formulario) están en ./equipos.js */

/* Qué se anota en cada deporte (la clave es el "deporte" que devuelve el servidor). */
const UNIT_LABELS = {
  futbol:     ["Goles anotados",    "Goles recibidos"],
  baloncesto: ["Puntos anotados",   "Puntos recibidos"],
  hockey:     ["Goles anotados",    "Goles recibidos"],
  beisbol:    ["Carreras anotadas", "Carreras recibidas"],
  americano:  ["Puntos anotados",   "Puntos recibidos"]
};

const COL_NAMES = {
  "1": "1 (Local)", "X": "X (Empate)", "2": "2 (Visitante)",
  "1X": "1X (Local o empate)", "12": "12 (Cualquiera gana)", "X2": "X2 (Visitante o empate)",
  "SI": "Sí", "NO": "No", "MAS": "Más (Over)", "MENOS": "Menos (Under)"
};
const LINE_ORIGIN = { usuario: " (la tuya)", cuotas: " (de las casas)", referencia: " (solo de referencia)" };

const STEPS = [
  "Buscando equipos...",
  "Consultando los últimos 5 partidos...",
  "Buscando el próximo partido y las cuotas...",
  "Generando análisis con IA...",
  "Si la confianza sale baja, reviso los otros mercados del partido..."
];

/* ─── Forma dots ─────────────────────────────────────────── */
function FormDots({ arr = [] }) {
  return (
    <div className="form-strip">
      {arr.map((r, i) => (
        <span key={i} className={"fdot " + (r === "W" ? "fw" : r === "D" ? "fd" : "fl")}>{r}</span>
      ))}
    </div>
  );
}

/* ─── Fila de estadística ────────────────────────────────── */
function SR({ k, v, col }) {
  return (
    <div className="sr">
      <span className="sk">{k}</span>
      <span className="sv" style={col ? { color: col } : {}}>{v}</span>
    </div>
  );
}

/* ─── Alternativa de otro mercado ────────────────────────── */
/* El servidor la manda cuando el pick elegido quedó por debajo de 60 % (campo "alternativa"):
   estado "sugerida" (hay un pick de otro mercado con 60 % o más) · "sin_alternativa" · "no_buscada" · "error". */
const num = v => (v !== null && v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : null);
const cuotaTxt = x => {
  const c = num(x && x.cuota);
  return c === null ? "—" : (x.referencia ? "≈ " : "") + c.toFixed(2);
};
const confIcon = c => (c >= 70 ? "🔥" : c >= 55 ? "⚡" : "⚠️");

function AltCard({ alt }) {
  if (!alt || typeof alt !== "object" || !alt.estado) return null;
  const p = alt.estado === "sugerida" && alt.pick && typeof alt.pick === "object" ? alt.pick : null;
  const revisados = Array.isArray(alt.revisados) ? alt.revisados : [];
  const noRev = Array.isArray(alt.no_revisados) ? alt.no_revisados : [];
  const riesgos = p && Array.isArray(p.riesgos) ? p.riesgos : [];
  const prob = p ? num(p.prob_implicita) : null;
  const conf = p ? num(p.confianza) || 0 : 0;
  const linea = p ? num(p.linea) : null;
  // En el hándicap la línea es siempre la del LOCAL, aunque el pick sea el visitante («Boston Celtics +5.5» con «línea del local -5.5»).
  const lineaTxt = linea === null ? "" : p.mercado_id === "handicap" ? " · línea del local " + (linea > 0 ? "+" + linea : linea) : " · línea " + linea;
  return (
    <div className="sec-outer">
      <div className="sec">🔄 Alternativa de otro mercado</div>
      {p ? (
        <div className={"rec-box alt-box " + lvlOf(p)}>
          <div className="alt-lead">{alt.motivo}</div>
          <div className="alt-mkt">{p.mercado}{lineaTxt}</div>
          <div className="rec-pick-row">
            <div className="rec-pick">{p.seleccion}</div>
            <div className="rec-stake">
              {p.referencia ? "Cuota justa " + cuotaTxt(p) : "Cuota " + cuotaTxt(p) + (p.casa ? " · " + p.casa : "")}
            </div>
          </div>
          <div className="conf-bar-wrap">
            <div className="conf-bar" style={{ "--w": conf + "%" }} />
          </div>
          <div className="alt-facts">
            <span>{confIcon(conf)} <b>{conf}%</b> de confianza</span>
            {prob !== null && <span>Las casas le dan ≈ <b>{prob}%</b></span>}
          </div>
          {alt.resumen && <div className="rec-resumen">{alt.resumen}</div>}
          {p.razon && <div className="rec-razon">{p.razon}</div>}
          {p.referencia && (
            <div className="rec-alerta">⚡ Esta cuota no es de una casa: es la cuota «justa» que sale de las probabilidades del 1X2 a 60 minutos. Compárala con la que veas en tu casa de apuestas.</div>
          )}
          {riesgos.map((r, i) => (
            <div key={i} className="rec-alerta">⚡ {r}</div>
          ))}
        </div>
      ) : (
        <div className="card">
          <div className="prose">{alt.motivo}</div>
          {alt.resumen && <div className="prose alt-resumen">{alt.resumen}</div>}
        </div>
      )}
      {revisados.length > 0 && (
        <div className="card alt-list">
          <div className="alt-sub">Mercados revisados del mismo partido</div>
          {revisados.map((r, i) => (
            <div key={(r.mercado_id || "m") + i} className="alt-row">
              <span className="alt-mercado">
                {p && r.mercado_id === p.mercado_id ? "★ " : ""}{r.seleccion}
                <small>{r.mercado}</small>
              </span>
              <span className="alt-right">
                <span className="alt-cuota">{cuotaTxt(r)}</span>
                <span className="alt-conf">{num(r.confianza) ?? 0}%</span>
              </span>
            </div>
          ))}
        </div>
      )}
      {noRev.length > 0 && (
        <div className="alt-skip">
          No se pudieron revisar: {noRev.map(x => (x.mercado || "") + (x.motivo ? " (" + x.motivo + ")" : "")).join(" · ")}.
        </div>
      )}
    </div>
  );
}

/* ─── Bloque de equipo ───────────────────────────────────── */
function TeamCard({ t, label, deporte, sinEmpates }) {
  if (!t) return null;
  const [lblA, lblC] = UNIT_LABELS[deporte] || UNIT_LABELS.futbol;
  const showDraws = !sinEmpates || t.empatados > 0; // baloncesto, béisbol y hockey no tienen empates; en la NFL son rarísimos (si hay uno, se muestra)
  return (
    <div className="team-card">
      <div className="tc-head">
        {t.logo && <img src={t.logo} alt={t.nombre} width={34} height={34} />}
        <div>
          <div className="tc-name">{t.nombre}</div>
          <div className="tc-sub">{label}</div>
        </div>
      </div>
      <FormDots arr={t.forma} />
      <div className="tc-stats">
        <SR k="Partidos" v={t.partidos} />
        <div className="sr">
          <span className="sk">{showDraws ? "G / E / P" : "G / P"}</span>
          <span className="gep">
            <span className="sv" style={{ color:"var(--green)" }}>{t.ganados}</span>
            {showDraws && <span className="sep">/</span>}
            {showDraws && <span className="sv">{t.empatados}</span>}
            <span className="sep">/</span>
            <span className="sv" style={{ color:"var(--red)" }}>{t.perdidos}</span>
          </span>
        </div>
        <SR k={lblA} v={t.goles_a + "  (" + t.prom_a + "/p)"} />
        <SR k={lblC} v={t.goles_c + "  (" + t.prom_c + "/p)"} />
      </div>
    </div>
  );
}

/* ─── Tabla últimos 5 ────────────────────────────────────── */
function Last5({ t }) {
  if (!t || !t.ultimos5) return null;
  return (
    <div className="team-card">
      <div className="tc-name l5-title">{t.nombre}</div>
      <table className="t5">
        <thead><tr><th>Rival</th><th>Score</th><th>C/F</th><th>Res.</th></tr></thead>
        <tbody>
          {t.ultimos5.map((m, i) => (
            <tr key={i}>
              <td>{m.rival}</td>
              <td className="score">{m.score}</td>
              <td className="loc">{m.loc}</td>
              <td className={"res-" + m.res}>{m.res}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ══ HISTORIAL ═══════════════════════════════════════════════
   Cada análisis exitoso se guarda en este dispositivo (en el navegador, con localStorage).
   No viaja a ningún servidor: el teléfono y la computadora tienen cada uno su propio historial. */
const HISTORY_KEY = "tipsterbot:historial:v1";
const HISTORY_MAX = 100; // al pasar de esto, los más viejos se van borrando solos

/* Lee la lista guardada. Si no hay permiso para leer o los datos están dañados, devuelve una lista vacía. */
const loadHistory = () => {
  try {
    const list = JSON.parse(window.localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(list)
      ? list.filter(it => it && typeof it.id === "string" && Number.isFinite(it.ts) && it.result && typeof it.result === "object")
      : [];
  } catch (err) {
    return [];
  }
};

/* Guarda la lista completa. Devuelve false si el navegador no deja (sin espacio, modo privado, etc.). */
const saveList = list => {
  try {
    window.localStorage.setItem(HISTORY_KEY, JSON.stringify(list));
    return true;
  } catch (err) {
    return false;
  }
};

/* Pone el análisis nuevo al principio y devuelve la lista resultante (con el tope de HISTORY_MAX). */
const addToHistory = (list, entry) => {
  let next = [entry, ...list].slice(0, HISTORY_MAX);
  if (!saveList(next) && saveList([])) {
    // El navegador sí guarda, pero ya no cabe: se descartan los más viejos hasta que quepa.
    while (next.length > 0 && !saveList(next)) next = next.slice(0, -1);
    if (next.length === 0) next = [entry]; // ni uno solo cabe: se queda solo mientras la pantalla esté abierta
  }
  // (si el navegador no deja guardar nada, la lista vive solo mientras la pantalla esté abierta)
  return next;
};

const removeFromHistory = (list, id) => {
  const next = list.filter(it => it.id !== id);
  saveList(next);
  return next;
};

/* Fecha y hora de un análisis, en el idioma y la zona horaria del dispositivo. */
const fmtWhen = ts => {
  try {
    const d = new Date(ts);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return d.toLocaleString("es", {
      weekday: "short", day: "numeric", month: "short", ...(sameYear ? {} : { year: "numeric" }),
      hour: "2-digit", minute: "2-digit"
    });
  } catch (err) {
    return "";
  }
};

/* Clase de color según el nivel de confianza que devolvió el servidor. */
const lvlOf = rec => {
  const n = rec?.nivel || "strong";
  return n === "strong" ? "lvl-strong" : n === "medium" ? "lvl-medium" : "lvl-risky";
};

/* ══ COMPONENTE PRINCIPAL ════════════════════════════════════ */
const DEPORTE_INICIAL = "Futbol"; // el deporte con el que arranca la pantalla de inicio

export default function TipsterBot() {
  const [sport,   setSport]   = useState(DEPORTE_INICIAL);
  const [league,  setLeague]  = useState("");
  const [team1,   setTeam1]   = useState("");
  const [team2,   setTeam2]   = useState("");
  const [market,  setMarket]  = useState(MARKETS[DEPORTE_INICIAL][0].label);
  const [player,  setPlayer]  = useState("");
  const [line,    setLine]    = useState("");
  const [ctx,     setCtx]     = useState("");
  const [loading, setLoading] = useState(false);
  const [result,  setResult]  = useState(null);
  const [error,   setError]   = useState("");
  const [step,    setStep]    = useState(""); // estado de carga

  /* Historial */
  const [view,       setView]       = useState("form"); // "form" = pantalla de inicio · "history" = historial
  const [history,    setHistory]    = useState([]);
  const [savedAt,    setSavedAt]    = useState(null);   // si se está viendo un análisis guardado: cuándo se hizo
  const [confirmDel, setConfirmDel] = useState(null);   // id del análisis que se va a borrar, o "all"
  const historyRef = useRef([]); // la lista más reciente (para no depender de valores viejos dentro de analyze)
  const histScroll = useRef(0);  // por dónde iba la lista al abrir un análisis, para volver al mismo lugar

  useEffect(() => {
    const saved = loadHistory();
    historyRef.current = saved;
    setHistory(saved);
  }, []);

  const commitHistory = list => {
    historyRef.current = list;
    setHistory(list);
  };

  const sportInfo = SPORTS.find(s => s.id === sport) || SPORTS[0];
  const mk = marketOf(sport, market);
  const ligas   = ligasDe(sport);            // las ligas del deporte elegido
  const equipos = equiposDe(sport, league);  // los equipos de la liga elegida (vacío mientras no hay liga)

  /* Al cambiar de deporte, mercado, liga y equipos se reinician (cada deporte tiene los suyos).
     Si el deporte tiene una sola liga (NBA, MLB, NHL), ya queda elegida. Volver a tocar el deporte
     que ya está elegido no borra nada. */
  const pickSport = id => {
    if (id === sport) return;
    setSport(id);
    setMarket(MARKETS[id][0].label);
    setLeague(ligaUnica(id));
    setTeam1("");
    setTeam2("");
    setPlayer("");
    setLine("");
    setError("");
  };

  /* Al cambiar de liga se borran los equipos (cada liga tiene los suyos). */
  const pickLeague = value => {
    setLeague(value);
    setTeam1("");
    setTeam2("");
    setError("");
  };

  /* Al cambiar de mercado se borran el jugador y la línea (cada mercado usa los suyos). */
  const pickMarket = label => {
    setMarket(label);
    setPlayer("");
    setLine("");
    setError("");
  };

  /* «← Nuevo análisis»: vuelve a la pantalla de inicio igual que al abrir la app por primera vez
     (deporte y mercado iniciales, todos los campos en blanco) y arriba del todo. */
  const newAnalysis = () => {
    setResult(null);
    setSavedAt(null);
    setView("form");
    setConfirmDel(null);
    setError("");
    setSport(DEPORTE_INICIAL);
    setMarket(MARKETS[DEPORTE_INICIAL][0].label);
    setLeague(ligaUnica(DEPORTE_INICIAL));
    setTeam1("");
    setTeam2("");
    setPlayer("");
    setLine("");
    setCtx("");
    if (typeof window !== "undefined") window.scrollTo(0, 0);
  };

  /* ── Historial: abrir, volver, borrar ── */
  const openHistory = () => {
    setError("");
    setConfirmDel(null);
    setView("history");
    window.scrollTo(0, 0);
  };
  const closeHistory = () => {
    setConfirmDel(null);
    setView("form");
    window.scrollTo(0, 0);
  };
  /* Abre un análisis guardado: el resultado se muestra tal como se vio ese día (el formulario no se toca). */
  const openEntry = entry => {
    histScroll.current = window.scrollY;
    setConfirmDel(null);
    setSavedAt(entry.ts);
    setResult(entry.result);
    window.scrollTo(0, 0);
  };
  const backToHistory = () => {
    setResult(null);
    setSavedAt(null);
    setView("history");
    const y = histScroll.current;
    window.requestAnimationFrame(() => window.scrollTo(0, y));
  };
  const deleteEntry = id => {
    commitHistory(removeFromHistory(historyRef.current, id));
    setConfirmDel(null);
  };
  const clearHistory = () => {
    saveList([]);
    commitHistory([]);
    setConfirmDel(null);
  };

  const analyze = async () => {
    if (!league) { setError("Elige la liga."); return; }
    if (!team1 || !team2) { setError("Elige el equipo local y el equipo visitante."); return; }
    if (team1 === team2) { setError("Elegiste el mismo equipo como local y visitante."); return; }
    if (mk.player && !player.trim()) {
      setError("Escribe el nombre del " + (mk.player === "pitcher" ? "pitcher abridor" : "jugador") + " para analizar «" + mk.label + "».");
      return;
    }
    if (mk.line && line.trim() && !/^[+\-−]?\d{1,3}([.,]\d{1,2})?$/.test(line.trim())) {
      setError("La línea debe ser un número, por ejemplo " + mk.line + ".");
      return;
    }
    setError(""); setLoading(true); setResult(null);

    // Simular pasos de carga
    let stepIdx = 0;
    setStep(STEPS[0]);
    const stepTimer = setInterval(() => {
      stepIdx = Math.min(stepIdx + 1, STEPS.length - 1);
      setStep(STEPS[stepIdx]);
    }, 1800);

    try {
      const res  = await fetch("/api/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sport, league, team1, team2, market, ctx,
          player: mk.player ? player.trim() : "",
          line:   mk.line   ? line.trim()   : ""
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Error del servidor");
      setResult(data);
      setSavedAt(null);
      // Se guarda en el historial. Si algo falla al guardar, el análisis se muestra igual.
      try {
        commitHistory(addToHistory(historyRef.current, {
          id: Date.now().toString(36) + Math.random().toString(36).slice(2, 8),
          ts: Date.now(),
          sport, market, team1: team1.trim(), team2: team2.trim(),
          result: data
        }));
      } catch (e2) { /* el historial es un extra: no debe estorbar al análisis */ }
    } catch (err) {
      setError("Error: " + err.message);
    }
    clearInterval(stepTimer);
    setLoading(false);
    setStep("");
  };

  /* Colores según nivel de confianza (los define el CSS: lvl-strong / lvl-medium / lvl-risky) */
  const rec   = result?.analisis;
  const nivel = rec?.nivel || "strong";
  const lvl   = nivel === "strong" ? "lvl-strong" : nivel === "medium" ? "lvl-medium" : "lvl-risky";
  const cIcon = (rec?.confianza || 0) >= 70 ? "🔥" : (rec?.confianza || 0) >= 55 ? "⚡" : "⚠️";

  /* Cuotas: 3 columnas (1 X 2) o solo 2 (ganador) según lo que devuelva el servidor */
  const oddsCols  = result?.cuotas_cols?.length ? result.cuotas_cols : ["1", "X", "2"];
  const oddsStyle = oddsCols.length === 2 ? { gridTemplateColumns: "minmax(70px, 90px) 1fr 1fr" } : undefined;
  const colName   = k => result?.cuotas_labels?.[k] || COL_NAMES[k] || k; // el servidor pone la línea (ej: "Más 2.5")

  return (
    <div className="app">

      {/* ── Header ── */}
      <header className="header">
        <div className="logo-box">T</div>
        <div className="header-text">
          <h1>TipsterBot Pro</h1>
          <p>Datos reales · IA profesional</p>
        </div>
        <div className="online">
          <div className="online-dot pulse" />
          EN LÍNEA
        </div>
      </header>

      {/* ── Formulario ── */}
      {!result && !loading && view === "form" && (
        <div className="card anim-in">
          <div className="sec">{sportInfo.emoji} Partido a analizar</div>

          {/* Deporte */}
          <div className="field-group">
            <div className="lbl" id="lbl-deporte">Deporte</div>
            <div className="chip-row" role="group" aria-labelledby="lbl-deporte">
              {SPORTS.map(s => (
                <button key={s.id}
                  className={"chip" + (sport === s.id ? " chip-on" : "")}
                  disabled={!s.ok}
                  title={s.ok ? undefined : "Próximamente"}
                  style={s.ok ? undefined : { opacity: 0.4, cursor: "not-allowed" }}
                  onClick={() => s.ok && pickSport(s.id)}>
                  {s.id}{s.ok ? "" : " · pronto"}
                </button>
              ))}
            </div>
          </div>

          {/* Liga */}
          <div className="field-group">
            <label className="lbl" htmlFor="f-liga">Liga / Competición</label>
            <select id="f-liga" className={"inp" + (league ? "" : " inp-vacio")} value={league}
              onChange={e => pickLeague(e.target.value)}>
              <option value="" disabled>Elige la liga…</option>
              {ligas.map(l => <option key={l.liga} value={l.liga}>{etiquetaLiga(l)}</option>)}
            </select>
          </div>

          {/* Equipos: los de la liga elegida. El que ya es local no se puede elegir de visitante, y al revés. */}
          <div className="two-col">
            <div className="field-group">
              <label className="lbl" htmlFor="f-local">🏠 Equipo Local</label>
              <select id="f-local" className={"inp" + (team1 ? "" : " inp-vacio")} value={team1} disabled={!league}
                onChange={e => { setTeam1(e.target.value); setError(""); }}>
                <option value="" disabled>{league ? "Elige el equipo local…" : "Primero elige la liga"}</option>
                {equipos.map(t => <option key={t} value={t} disabled={t === team2}>{t}</option>)}
              </select>
            </div>
            <div className="field-group">
              <label className="lbl" htmlFor="f-visitante">✈️ Equipo Visitante</label>
              <select id="f-visitante" className={"inp" + (team2 ? "" : " inp-vacio")} value={team2} disabled={!league}
                onChange={e => { setTeam2(e.target.value); setError(""); }}>
                <option value="" disabled>{league ? "Elige el equipo visitante…" : "Primero elige la liga"}</option>
                {equipos.map(t => <option key={t} value={t} disabled={t === team1}>{t}</option>)}
              </select>
            </div>
          </div>

          {/* Mercado */}
          <div className="field-group">
            <label className="lbl" htmlFor="f-mercado">Mercado</label>
            <select id="f-mercado" className="inp" value={market} onChange={e => pickMarket(e.target.value)}>
              {MARKETS[sport].map(m => <option key={m.label} value={m.label}>{m.label}</option>)}
            </select>
            {mk.hint && <div className="odds-note" style={{ marginTop: 8, marginBottom: 0 }}>{mk.hint}</div>}
            {mk.sinDatos && <div className="rec-alerta">⚡ {mk.sinDatos}</div>}
          </div>

          {/* Jugador y línea (solo en los mercados que los usan) */}
          {(mk.player || mk.line) && (
            <div className={mk.player && mk.line ? "two-col" : undefined}>
              {mk.player && (
                <div className="field-group">
                  <label className="lbl" htmlFor="f-jugador">{mk.player === "pitcher" ? "⚾ Pitcher abridor" : "👤 Jugador"}</label>
                  <input id="f-jugador" className="inp" value={player} onChange={e => setPlayer(e.target.value)}
                    placeholder={"Ej: " + (mk.playerEx || "nombre y apellido")} autoComplete="off" autoCapitalize="words" spellCheck={false} />
                </div>
              )}
              {mk.line && (
                <div className="field-group">
                  <label className="lbl" htmlFor="f-linea">Línea (opcional)</label>
                  <input id="f-linea" className="inp" value={line} onChange={e => setLine(e.target.value)}
                    inputMode={mk.neg ? undefined : "decimal"} placeholder={"Ej: " + mk.line}
                    autoComplete="off" autoCapitalize="off" spellCheck={false} />
                </div>
              )}
            </div>
          )}
          {mk.line && (
            <div className="odds-note" style={{ marginTop: -6, marginBottom: 16 }}>
              Si dejas la línea vacía uso la principal de las casas de apuestas (o una de referencia si no hay cuotas).
            </div>
          )}

          {/* Contexto */}
          <div className="field-group">
            <label className="lbl" htmlFor="f-ctx">Contexto adicional</label>
            <textarea id="f-ctx" className="inp inp-ta" value={ctx} onChange={e => setCtx(e.target.value)}
              rows={3}
              placeholder={mk.sinDatos
                ? "Pega aquí los datos que tengas (últimos partidos, promedios, la línea de tu casa), lesiones, noticias..."
                : sport === "Americano"
                  ? "Mariscal de campo titular, lesiones, clima, noticias..."
                  : "Lesiones, suspensiones, condiciones, noticias..."} />
          </div>

          {error && <div className="err-box">{error}</div>}

          <button className="btn-primary" onClick={analyze}>
            ↗ Analizar partido ahora
          </button>

          <button className="btn-ghost" onClick={openHistory}>
            🕘 Historial de análisis{history.length > 0 ? " (" + history.length + ")" : ""}
          </button>
        </div>
      )}

      {/* ── Historial ── */}
      {!result && !loading && view === "history" && (
        <div className="anim-in">
          <button className="btn-back" onClick={closeHistory}>← Volver al inicio</button>
          <div className="sec">🕘 Historial de análisis</div>

          {history.length === 0 ? (
            <div className="card hist-empty">
              <div className="hist-empty-title">Todavía no hay análisis guardados</div>
              <div className="hist-empty-sub">
                Cada partido que analices aparecerá aquí, con su pick y su confianza, para que puedas volver a verlo.
              </div>
            </div>
          ) : (
            <>
              <div className="hist-note">
                {history.length} {history.length === 1 ? "análisis guardado" : "análisis guardados"} en este dispositivo, el más reciente primero.
                Se guardan hasta {HISTORY_MAX}; los más viejos se borran solos.
              </div>

              {history.map(it => {
                const r = it.result || {};
                const rec = r.analisis;
                const m = r.mercado || {};
                const home = r.local?.nombre || it.team1 || "Local";
                const away = r.visitante?.nombre || it.team2 || "Visitante";
                const mercado = (m.nombre || it.market || "") + (m.jugador ? " · " + m.jugador : "") +
                  (m.linea !== null && m.linea !== undefined ? " · línea " + m.linea : "");
                const emoji = (SPORTS.find(s => s.id === it.sport) || {}).emoji || "🏟️";
                return (
                  <div key={it.id} className={"card hist-item " + lvlOf(rec)}>
                    <button className="hist-open" onClick={() => openEntry(it)}>
                      <span className="hist-top">
                        <span className="hist-teams">{emoji} {home} vs {away}</span>
                        {rec?.confianza ? <span className="hist-conf">{rec.confianza}%</span> : null}
                      </span>
                      {mercado && <span className="hist-market">🎯 {mercado}</span>}
                      {rec?.pick && <span className="hist-pick">{rec.pick}</span>}
                      {r.alternativa?.estado === "sugerida" && r.alternativa.pick?.seleccion && (
                        <span className="hist-alt">🔄 Alternativa: {r.alternativa.pick.seleccion} · {r.alternativa.pick.confianza}%</span>
                      )}
                    </button>
                    <div className="hist-foot">
                      <div className="hist-date">
                        {r.partido?.fecha && <div>Partido: {r.partido.fecha}{r.partido.hora ? " " + r.partido.hora : ""}</div>}
                        <div>Analizado: {fmtWhen(it.ts)}</div>
                      </div>
                      {confirmDel === it.id ? (
                        <div className="hist-confirm">
                          <span>¿Borrar?</span>
                          <button className="yes" onClick={() => deleteEntry(it.id)}>Sí</button>
                          <button onClick={() => setConfirmDel(null)}>No</button>
                        </div>
                      ) : (
                        <button className="hist-del" aria-label="Borrar este análisis" title="Borrar este análisis"
                          onClick={() => setConfirmDel(it.id)}>🗑</button>
                      )}
                    </div>
                  </div>
                );
              })}

              {confirmDel === "all" ? (
                <div className="hist-confirm-all">
                  <div>¿Borrar los {history.length} análisis guardados? No se puede deshacer.</div>
                  <button className="btn-ghost hist-danger" onClick={clearHistory}>Sí, borrar todo el historial</button>
                  <button className="btn-ghost" onClick={() => setConfirmDel(null)}>Cancelar</button>
                </div>
              ) : (
                <button className="btn-ghost hist-clear" onClick={() => setConfirmDel("all")}>🗑 Borrar todo el historial</button>
              )}
              <button className="btn-ghost" onClick={closeHistory}>← Volver al inicio</button>
            </>
          )}
        </div>
      )}

      {/* ── Cargando ── */}
      {loading && (
        <div className="card loading-card anim-in" role="status" aria-live="polite">
          <div className="loading-title">Analizando partido...</div>
          <div className="load-track"><div className="load-bar" /></div>
          <div className="loading-step">{step}</div>
        </div>
      )}

      {/* ── Resultado ── */}
      {result && (
        <div className="result">

          {/* Aviso cuando se está viendo un análisis guardado en el historial */}
          {savedAt && (
            <div className="saved-banner">
              <button className="btn-back" onClick={backToHistory}>← Historial</button>
              <span>🕘 Análisis guardado el {fmtWhen(savedAt)}. Los datos y las cuotas son de ese momento.</span>
            </div>
          )}

          {/* Cabecera partido */}
          <div className="card">
            <div className="match-head">
              <div className="match-teams">
                <div className="mt-team">
                  {result.local?.logo && <img src={result.local.logo} alt="" width={46} height={46} />}
                  <span>{result.local?.nombre}</span>
                </div>
                <span className="vs">vs</span>
                <div className="mt-team">
                  {result.visitante?.logo && <img src={result.visitante.logo} alt="" width={46} height={46} />}
                  <span>{result.visitante?.nombre}</span>
                </div>
              </div>
              {result.partido?.liga?.nombre && (
                <div className="match-meta">
                  {result.partido.liga?.logo && <img src={result.partido.liga.logo} alt="" width={14} height={14} />}
                  {result.partido.liga.nombre}
                  {result.partido.fecha && " · " + result.partido.fecha}
                  {result.partido.hora  && " " + result.partido.hora}
                </div>
              )}
              {result.partido?.estadio && (
                <div className="match-meta">📍 {result.partido.estadio}</div>
              )}
              {result.mercado?.nombre && (
                <div className="match-meta">
                  🎯 {result.mercado.nombre}
                  {result.mercado.jugador && " · " + result.mercado.jugador}
                  {result.mercado.linea !== null && result.mercado.linea !== undefined &&
                    " · línea " + result.mercado.linea + (LINE_ORIGIN[result.mercado.origen_linea] || "")}
                </div>
              )}
              {result.mercado?.datos === "sin_datos" && (
                <div className="rec-alerta" style={{ textAlign: "center" }}>⚡ Sin estadísticas gratuitas de este mercado: la confianza está limitada.</div>
              )}
              {result.mercado?.datos === "parciales" && (
                <div className="rec-alerta" style={{ textAlign: "center" }}>⚡ Datos parciales de este mercado: la confianza está reducida.</div>
              )}
            </div>

            {/* Badge confianza */}
            <div className="conf-row">
              <div className={"conf-badge " + lvl}>
                <span>
                  {cIcon} {(rec?.confianza || 0) >= 70 ? "ALTA CONFIANZA" : (rec?.confianza || 0) >= 55 ? "MEDIA CONFIANZA" : "RIESGO ELEVADO"}
                </span>
                {rec?.confianza ? <span className="conf-pct">{rec.confianza}%</span> : null}
              </div>
            </div>

            {/* Predicción API-Football (solo fútbol) */}
            {result.prediccion_api && (
              <div className="pred-box">
                <div className="pred-title">📊 Predicción API-Football</div>
                {result.prediccion_api.consejo && (
                  <div className="pred-advice">{result.prediccion_api.consejo}</div>
                )}
                {(result.prediccion_api.porc_local || result.prediccion_api.porc_empate) && (
                  <div className="pred-pcts">
                    <div className="pct-item">
                      <div className="pct-val" style={{ color:"var(--green)" }}>{result.prediccion_api.porc_local}</div>
                      <div className="pct-lbl">Local</div>
                    </div>
                    <div className="pct-item">
                      <div className="pct-val">{result.prediccion_api.porc_empate}</div>
                      <div className="pct-lbl">Empate</div>
                    </div>
                    <div className="pct-item">
                      <div className="pct-val" style={{ color:"var(--red)" }}>{result.prediccion_api.porc_vis}</div>
                      <div className="pct-lbl">Visitante</div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Estadísticas equipos */}
          <div className="sec-outer">
            <div className="sec">📈 Rendimiento — Últimos 5</div>
            <div className="two-col">
              <TeamCard t={result.local}     label="Local"     deporte={result.deporte} sinEmpates={result.sinEmpates} />
              <TeamCard t={result.visitante} label="Visitante" deporte={result.deporte} sinEmpates={result.sinEmpates} />
            </div>
          </div>

          {/* Detalle últimos 5 */}
          <div className="sec-outer">
            <div className="sec">📋 Detalle últimos 5 partidos</div>
            <div className="two-col">
              <Last5 t={result.local} />
              <Last5 t={result.visitante} />
            </div>
          </div>

          {/* Cuotas */}
          {result.cuotas && Object.keys(result.cuotas).length > 0 && (
            <div className="sec-outer">
              <div className="sec">💰 Cuotas de mercado (datos reales)</div>
              <div className="card">
                {result.cuotas_mercado && (
                  <div className="odds-note">Mercado: {result.cuotas_mercado}</div>
                )}
                <div className="odds-header" style={oddsStyle}>
                  <div />
                  {oddsCols.map(k => <div key={k} className="oh">{colName(k)}</div>)}
                </div>
                {Object.entries(result.cuotas).map(([book, odds]) => {
                  const isBest = result.mejor?.casa?.toLowerCase() === book.toLowerCase();
                  return (
                    <div key={book} className={"odds-row" + (isBest ? " odds-row-best" : "")} style={oddsStyle}>
                      <div className="book-name">{book}{isBest ? " ★" : ""}</div>
                      {oddsCols.map(k => (
                        <div key={k} className={"oc" + (isBest && result.mejor?.col === k ? " oc-best" : "")}>
                          {odds[k] ?? "—"}
                        </div>
                      ))}
                    </div>
                  );
                })}
                {result.mejor && (
                  <div className="best-tip">
                    ★ Mejor cuota: <strong>{result.mejor.casa}</strong> — <strong>{colName(result.mejor.col)}</strong> → <strong>{result.mejor.valor}</strong>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Recomendación */}
          {rec && (
            <div className="sec-outer">
              <div className="sec">🎯 Recomendación del Tipster</div>
              <div className={"rec-box " + lvl}>
                <div className="rec-pick-row">
                  <div className="rec-pick">{rec.pick}</div>
                  {rec.stake && <div className="rec-stake">{rec.stake}</div>}
                </div>
                <div className="conf-bar-wrap">
                  <div className="conf-bar" style={{ "--w": (rec.confianza || 0) + "%" }} />
                </div>
                {rec.resumen && (
                  <div className="rec-resumen">{rec.resumen}</div>
                )}
                <div className="rec-razon">{rec.razon}</div>
                {rec.ev && <div className="rec-ev">{rec.ev}</div>}
                {(rec.alertas || []).map((a, i) => (
                  <div key={i} className="rec-alerta">⚡ {a}</div>
                ))}
              </div>
            </div>
          )}

          {/* Alternativa de otro mercado (solo si el pick quedó por debajo de 60 %) */}
          {result.alternativa && <AltCard alt={result.alternativa} />}

          {/* Picks alternativos */}
          {rec?.picks_alt?.length > 0 && (
            <div className="sec-outer">
              <div className="sec">🔀 Picks alternativos</div>
              <div className="card">
                {rec.picks_alt.map((p, i) => (
                  <div key={i} className="alt-row">
                    <span className="alt-mercado">{p.mercado}</span>
                    <span className="alt-right">
                      <span className="alt-cuota">{p.cuota}</span>
                      <span className="alt-conf">{p.conf}%</span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Análisis de mercado */}
          {rec?.analisis_mercado && (
            <div className="sec-outer">
              <div className="sec">📉 Análisis de mercado</div>
              <div className="card prose">
                {rec.analisis_mercado}
              </div>
            </div>
          )}

          {/* Disclaimer */}
          <div className="disclaimer">
            ⚠ Las apuestas deportivas conllevan riesgo de pérdida económica. Este análisis es orientativo. Apuesta siempre de forma responsable.
          </div>

          {savedAt && (
            <button className="btn-ghost" onClick={backToHistory}>
              ← Volver al historial
            </button>
          )}
          <button className="btn-ghost" onClick={newAnalysis}>
            ← Nuevo análisis
          </button>
        </div>
      )}
    </div>
  );
}
