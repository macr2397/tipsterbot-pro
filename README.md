# TipsterBot Pro 🏆 — PWA Multi-Plataforma

Bot de análisis de apuestas deportivas con **datos reales** e **IA**. Funciona como app nativa en **iPhone, Android y Windows** sin App Store ni Play Store.

**Versión 100% gratis** (fútbol, NBA, NFL, NHL y MLB): equipos y últimos 5 partidos de **football-data.org** (fútbol; además, córners, tarjetas y remates de **football-data.co.uk** en 22 ligas europeas), **BALLDONTLIE** (NBA y NFL), la API pública de la **NHL** (hockey) y la API pública de la **MLB** (béisbol), cuotas de **The Odds API** y análisis de **Gemini**. No hace falta tarjeta de crédito. Incluye **mercados dedicados** por deporte (1X2, totales, hándicap, córners, tarjetas, jugadores…): cada uno se analiza con sus propias estadísticas y cuotas.

---

## ✅ Lo que incluye

- Últimos 5 partidos de cada equipo: ganó / empató / perdió, goles a favor y en contra, forma reciente
- Cuotas de varias casas de apuestas (las que publica The Odds API) del mercado que elijas: 1 / X / 2, más / menos, hándicap, doble oportunidad…
- Análisis inteligente con **Gemini** (o con Claude, si prefieres y tienes saldo)
- Pick recomendado con % de confianza y stake
- Picks alternativos y análisis de las cuotas del mercado
- **Pick alternativo de otro mercado:** si el pick que elegiste sale con menos de **60 %** de confianza, el bot revisa los demás mercados del mismo partido y te sugiere el más sólido (o te dice que ninguno llega a 60 %)
- **Menús desplegables:** la liga, el equipo local y el equipo visitante se eligen de una lista (sin escribir a mano), igual que el mercado
- **Capturas de alineaciones y lesionados:** en «Contexto adicional», además de escribir, puedes agregar hasta 6 capturas de pantalla con las alineaciones iniciales y los lesionados. La app **te pide permiso para usar tu galería de fotos antes de abrirla**; la IA lee las capturas, el análisis las toma en cuenta y la pantalla te muestra lo que entendió (ver «Capturas de alineaciones y lesionados»)
- **Historial de análisis:** cada análisis se guarda en tu dispositivo (hasta 100) y puedes volver a abrirlo completo
- **PWA instalable en iPhone, Android y Windows**

### Qué cubre la versión gratis

- **Fútbol de estas 12 competiciones:** Premier League, Championship, La Liga, Bundesliga, Serie A, Ligue 1, Eredivisie, Primeira Liga, Brasileirão, Champions League, Eurocopa y Mundial. **En el menú de la app aparecen 10** (todas menos Eurocopa y Mundial, que se agregan al menú cuando tengan partidos). Además, el menú tiene 23 ligas de football-data.co.uk (ver más abajo).
- **Córners, tarjetas y remates a puerta** de cada partido reciente, leídos de los CSV públicos de **football-data.co.uk** (temporada actual y anterior de cada liga). Cada partido se cruza por fecha, equipos y marcador final; si no coincide, el análisis avisa y ese partido queda sin estos datos. Tarjeta amarilla = 1 y roja = 2 (confirma la regla de tu casa). Los fueras de juego no vienen en esa fuente.
  - **Con `FOOTBALL_DATA_TOKEN`:** Premier League, La Liga, Bundesliga, Serie A, Ligue 1, Eredivisie, Primeira Liga y Championship. Sin el token, estas ocho ligas usan API-Football (de pago) y estos datos no se cargan.
  - **Sin token:** 14 ligas europeas: League One, League Two, National League, Escocia (sus cuatro divisiones), 2. Bundesliga, Serie B, Segunda División, Ligue 2, Jupiler Pro League, Süper Lig y Super League 1. Su calendario sale de football-data.co.uk y solo cubre unas semanas.
  - **Ligas de otros países** (Liga Profesional, Bundesliga Austria, Chinese Super League, Premier Division, J1 League, Liga MX, Eliteserien, Allsvenskan y MLS): solo resultados. No traen estadísticas de partido, calendario ni cuotas.
- **NBA (baloncesto):** la forma de los últimos 5 partidos de cada equipo y, para las probabilidades, todos los partidos terminados de los últimos 40 días (en temporada son unos 17 por equipo, medido en la calibración de 2023-24 a 2026-27), días de descanso y cuotas del mercado que elijas (ganador, hándicap (spread), total de puntos, mitades, jugadores). Los 30 equipos están en el menú, con su nombre en inglés (Los Angeles Lakers, Boston Celtics…); la liga NBA ya viene elegida. **La línea de mercado es la referencia:** la confianza de cada selección no pasa de su probabilidad sin margen (la de las casas) más 5 puntos, y el bot lo avisa cuando la recorta. Sin línea (sin cuotas o con el partido a más de 7 días) la confianza queda en 40 % como máximo, igual que sin datos. Los promedios de los últimos 40 días son contexto para la IA, no la referencia.
- **NFL (fútbol americano):** últimos 5 partidos de cada equipo (con el marcador oficial y si se decidió en prórroga), si llegan de **semana corta** (menos de 6 días) o de **semana libre (bye)**, y cuotas del mercado que elijas: ganador, hándicap (spread), total de puntos y total de puntos de cada equipo. Los datos salen de **BALLDONTLIE** con **la misma clave de la NBA**. En la pantalla el deporte se llama **Americano**: los 32 equipos están en el menú (Kansas City Chiefs, Philadelphia Eagles…) y la liga NFL ya viene elegida. **Entre el Super Bowl (febrero) y el inicio de la temporada (septiembre) no hay partidos:** el bot avisa que la forma es vieja y limita la confianza a 25 %. En las primeras semanas de la temporada, la forma puede mezclar partidos del año pasado (el bot lo avisa).
- **NHL (hockey):** la forma de los últimos 5 partidos de cada equipo (con el marcador oficial y si se decidió en prórroga o penales) y, para las probabilidades, hasta **30 partidos** por equipo con un modelo de goles (ver «Cómo se calcula el hockey»). Además, días de descanso y cuotas del mercado que elijas. Los datos salen de la API pública de la NHL (no pide clave). Los 32 equipos están en el menú (Boston Bruins, Toronto Maple Leafs…); la liga NHL ya viene elegida.
- **MLB (béisbol):** últimos 5 partidos de cada equipo de los últimos 40 días (con las entradas extra), los **abridores probables** cuando la MLB ya los anunció, y cuotas del mercado que elijas. Los datos salen de la API pública de la MLB (no pide clave). Los 30 equipos están en el menú (New York Yankees, Los Angeles Dodgers…); la liga MLB ya viene elegida. **La MLB está en receso de noviembre a marzo:** en esos meses el bot responde que el equipo no tiene partidos terminados en los últimos 40 días (es normal; justo después de la Serie Mundial puede analizar con datos viejos, avisarlo y limitar la confianza a 25 %) y vuelve a funcionar cuando empieza la temporada.
- **No incluye** Liga MX, MLS, Libertadores ni otras ligas de fútbol. Tampoco otras ligas de baloncesto (Euroliga, WNBA…), de hockey (KHL…) ni de béisbol (LMB, LIDOM, NPB, KBO, ligas menores…): para esas hace falta `FOOTBALL_API_KEY` (API-Sports, de pago). El fútbol americano solo cubre la **NFL** (ni la NCAA ni la CFL). Por eso los menús solo muestran las ligas que la versión gratis sí cubre.
- **Receso o liga parada:** si el último partido terminado de un equipo tiene más de 21 días, el bot lo avisa y **limita la confianza a 25 %**, porque esa forma ya no sirve para predecir.
- **Las cuotas solo aparecen cuando las casas ya publicaron el partido** (normalmente pocos días antes). Si todavía no hay cuotas, el bot analiza solo con la forma y te lo avisa.
- Las fuentes gratuitas **no traen el parte de lesiones, las alineaciones, el portero titular del hockey ni el mariscal de campo titular de la NFL** (en la NFL pesa muchísimo). En la NHL sí traen las **bajas del partido** («scratches»): los jugadores que la NHL marca como no disponibles para el próximo partido, cuando ya los publicó. La NHL no dice el motivo, y una lista vacía antes del partido no quiere decir que no haya bajas. Para lo demás puedes escribir la baja en «Contexto adicional» o **subir capturas de pantalla** con las alineaciones y los lesionados (ver «Capturas de alineaciones y lesionados»): el bot las toma en cuenta, pero no puede verificarlas con ninguna fuente oficial.

### Mercados por deporte

En la pantalla eliges el **Mercado** y el bot lo analiza con las estadísticas de ESE mercado (no solo con el 1X2). Hoy hay:

| Deporte | Mercados |
|---------|----------|
| Fútbol (10) | 1X2, total de goles, doble oportunidad, BTTS, total de córners, hándicap, total de tarjetas, total de goles del 1er tiempo, total de fueras de juego, total de remates a puerta |
| Baloncesto (8) | Ganador del partido, hándicap (spread), total de puntos, ganador 1ra mitad, total de puntos 1ra mitad y, de jugador: puntos, rebotes y bloqueos |
| Béisbol (7) | Ganador, total de carreras, handicap (run line) y, de jugador: hits, home runs, bases totales y ponches del pitcher abridor |
| Hockey (7) | Ganador (incluye prórroga y penales), handicap (puck line), total de goles, doble oportunidad (60 min) y, de jugador: remates a puerta, goles y puntos |
| Americano / NFL (5) | Ganador del partido, hándicap (spread), total de puntos, total de puntos del local y total de puntos del visitante |

Qué datos gratis hay hoy para cada uno:

| Mercado | Estadísticas | Cuotas |
|---------|--------------|--------|
| Fútbol: 1X2, goles, doble oportunidad, BTTS, hándicap | Sí (resultados de los últimos 5 partidos) | Sí, cuando las casas ya publicaron el partido |
| Fútbol: goles del 1er tiempo | Sí (marcador del descanso) | Si la casa lo publica |
| Fútbol: córners, tarjetas y remates a puerta (22 ligas europeas de football-data.co.uk) | Sí, desde el CSV de football-data.co.uk, si el partido cruza (en las ligas de otros países, no) | Córners y tarjetas: si la casa lo publica. Remates: no (The Odds API solo los trae por jugador) |
| Fútbol: fueras de juego | No (ninguna fuente gratis los trae) | The Odds API no ofrece estos mercados |
| NBA: ganador, hándicap (spread) y total de puntos | Sí, con todos los partidos terminados de los últimos 40 días (el marcador final incluye la prórroga) | Sí, cuando las casas ya publicaron el partido |
| NBA: mitades (ganador y total) | Sí, con los puntos por cuarto de BALLDONTLIE; si faltan, el bot lo avisa y baja la confianza | Si la casa lo publica (casas de EE. UU.) |
| NBA: jugador (puntos, rebotes, bloqueos) | No | Si la casa lo publica (casas de EE. UU.) |
| NHL: ganador (con prórroga y penales), hándicap (puck line), total de goles, doble oportunidad (60 min) | Sí: hasta 30 partidos por equipo, con más peso a los recientes (el total no cuenta el gol de penales; la doble oportunidad usa el resultado a los 60 minutos) | Sí, cuando las casas ya publicaron el partido |
| NHL: jugador (remates a puerta, goles, puntos) | No | Si la casa lo publica (casas de EE. UU.) |
| MLB: ganador, total de carreras, hándicap (run line) | Sí (incluye las entradas extra) | Sí, cuando las casas ya publicaron el partido |
| NFL: ganador, hándicap (spread), total de puntos | Sí (incluye la prórroga; el hándicap se compara con los márgenes de los últimos 5 partidos) | Sí, cuando las casas ya publicaron el partido. El bot busca cuotas solo si el partido es en los próximos 9 días |
| NFL: total de puntos del local o del visitante | Sí (lo que anota ese equipo contra lo que recibe su rival) | Si la casa lo publica (casas de EE. UU.; usa `ODDS_PROPS_REGIONS`, por defecto `us`). Gasta 1 crédito solo si hay cuotas |
| MLB: jugador (hits, home runs, bases totales, ponches del abridor) | No (solo se muestran los abridores probables) | Si la casa lo publica (casas de EE. UU.) |

**Cuando un mercado no tiene estadísticas gratis**, el bot igual lo analiza, pero **limita la confianza a 40 % y no da stake** (si los datos son incompletos, el tope es 60 %). Los mercados de jugador, córners, tarjetas, etc. ya están preparados: cuando se conecte una API de pago con esas estadísticas, se llenarán sin cambiar la pantalla.

**Línea:** en los mercados de totales, hándicap y jugador puedes escribir tu línea (por ejemplo `2.5`). Si la dejas vacía, el bot usa la línea principal de las casas de apuestas y, si no hay cuotas, una línea de referencia (te lo dice).

### Pick alternativo cuando la confianza es baja

Cuando el pick del mercado que elegiste sale con **menos de 60 % de confianza**, dentro del mismo análisis aparece la tarjeta **🔄 Alternativa de otro mercado**. El bot lee las cuotas y las probabilidades de los **demás mercados del mismo partido**, le pide a la IA la selección más sólida de cada uno y te muestra la mejor, con su cuota, su casa, su confianza y sus riesgos. Debajo, la lista de **mercados revisados** (con una ★ en el sugerido). Si ninguno llega a 60 %, te lo dice con claridad (lo más prudente es no apostar ese partido o esperar a tener más datos). Si el pick elegido ya tiene 60 % o más, la tarjeta no aparece.

Cómo funciona, para que sepas qué esperar:

- **Siempre con datos reales:** la cuota, la casa y la probabilidad que ves salen de The Odds API y de las estadísticas de los últimos 5 partidos (en la NHL, de hasta 30: ver «Cómo se calcula el hockey»; en la NBA, de todos los terminados de los últimos 40 días). La IA solo escoge entre las opciones que existen y estima la confianza: no puede inventar un mercado ni una cuota. La probabilidad que dan las casas ya viene **sin el margen** de la casa.
- **Topes de confianza más prudentes:** la alternativa nunca pasa de **75 %** en fútbol, **70 %** en baloncesto y **65 %** en hockey, béisbol y fútbol americano (son pocos partidos de muestra). Si las casas le dan menos de 40 % a esa selección, la confianza se limita a 55 %, y si los datos son incompletos, a 60 %.
- **Hockey: la confianza no pasa de la probabilidad del modelo + 5 puntos.** Con los datos de la NHL, el bot calcula la probabilidad de cada selección y ninguna confianza puede pasar de esa probabilidad + 5 (una confianza de 85 % con una probabilidad de 58 % queda en 63 %). El tope solo recorta: si la IA ya da menos, no cambia nada.
- **Mercados que revisa en cada deporte:**

| Deporte | Mercados que revisa como alternativa |
|---------|--------------------------------------|
| Fútbol | 1X2, total de goles, doble oportunidad, BTTS, hándicap y goles del 1er tiempo; en las 22 ligas europeas de football-data.co.uk también córners, tarjetas y remates a puerta, si el CSV cruza con el partido |
| Baloncesto | Ganador, hándicap (spread), total de puntos y, si hay datos por cuarto, ganador y total de la 1ra mitad. **El hándicap y el total incluyen la prórroga (overtime)** |
| Béisbol | Ganador, total de carreras y hándicap (run line) |
| Hockey | Ganador, hándicap (puck line), total de goles y doble oportunidad a 60 minutos (su cuota es una **cuota justa de referencia**, no la de una casa: compárala con la de tu casa) |
| Americano / NFL | Ganador, hándicap (spread), total de puntos, total de puntos del local y total de puntos del visitante. **Todos incluyen la prórroga (overtime)** |

- **Lo que NO revisa:** los mercados de jugador y los fueras de juego, porque no tienen estadísticas gratis (el bot no podría respaldarlos). Córners, tarjetas y remates solo se revisan donde hay estadísticas: en las 22 ligas europeas de football-data.co.uk, cuando el CSV cruza con el partido. Las ligas de otros países no tienen estadísticas de partido ni cuotas. Tampoco funciona con el respaldo de pago de API-Sports (`FOOTBALL_API_KEY`): ahí el análisis sale igual que antes y la tarjeta explica que no se buscó otro mercado.
- **Necesita cuotas:** sin `ODDS_API_KEY`, o si el partido no es próximo, no hay con qué comparar los mercados y la tarjeta lo explica (el análisis principal sale completo igual).
- **Cuesta créditos de The Odds API, pero solo cuando se activa:** cada mercado revisado gasta 1 crédito (de 1 a 6 créditos extra por análisis, según el deporte y lo que publiquen las casas; la NFL gasta unos 3). Si el pick sale con 60 % o más, no se gasta nada extra. **Ojo:** los mercados de jugador y los fueras de juego siempre salen con 40 % de confianza o menos (no tienen estadísticas gratis), así que **cada análisis de esos mercados activa la búsqueda y gasta esos créditos**. Córners, tarjetas y remates salen así en las demás ligas; en la Premier, la Eredivisie, la Primeira Liga y el Championship, con el CSV, también pueden salir como pick alternativo y gastar créditos. Con 500 créditos al mes, vigílalo si analizas muchos.
- **Cuánto tarda:** suma unos segundos al análisis. Si el análisis principal ya consumió casi todo el tiempo que permite Vercel, la revisión se omite o se corta a tiempo y el análisis principal sale completo igual, con un aviso en la tarjeta.
- **Para apagarla:** en Vercel agrega la variable `ALT_PICK` con el valor `off` y haz **Redeploy**. El bot vuelve a analizar como antes, sin gastar créditos extra.

### Cómo se calcula el hockey (NHL)

Con 5 partidos un equipo puede parecer mejor de lo que es, y en el hockey un solo partido tiene muchísima varianza. Por eso el análisis del hockey usa una base más larga y un modelo de probabilidades:

- **Base de hasta 30 partidos por equipo**, con más peso a los recientes: el peso de un resultado baja a la mitad cada 40 partidos. La forma de los últimos 5 sigue en pantalla, pero ya no decide sola.
- **Goles ajustados hacia la liga:** un equipo con pocos partidos se parece más al promedio de la liga (3 goles por partido en tiempo reglamentario, medido en 2022-23 a 2025-26). Con más partidos, se parece más a sus propios números.
- **Ventaja de local:** 0.3 goles esperados a favor del local (0.15 más para el local y 0.15 menos para el visitante). Si el partido no está programado, no se sabe quién es local y el cálculo se hace en campo neutral.
- **Probabilidades:** con los goles esperados se calcula la probabilidad de cada selección del ganador, del hándicap (puck line), del total de goles y de la doble oportunidad a 60 minutos. Se supone que alrededor de 22 % de los partidos empata a los 60 minutos y se decide en prórroga o penales (50 % para cada equipo), y que un gol de prórroga suma al total de goles.
- **Totales encogidos hacia la liga:** en la validación, el total de goles no supera a su tasa histórica. Por eso su probabilidad se mezcla: 60 % la del modelo y 40 % la que daría el promedio de la liga.
- **Tope de confianza:** la confianza no pasa de la probabilidad del modelo + 5 puntos (ver «Cómo funciona», arriba).
- **Stake (unidades):** 1 unidad por defecto. Son 2 solo si el modelo da 60 % o más a esa selección y la confianza final también llega a 60 %. Si el modelo no da una probabilidad para la selección, no hay stake. El pick alternativo usa la misma regla. Es una guía para manejar la banca, no una garantía, y no mira la cuota: 60 % del modelo a una cuota baja no es valor.

**Cómo se calibró.** Se usaron los calendarios de todos los equipos de la NHL en las temporadas 2022-23 a 2026-27 (la última, en curso): 6 192 partidos terminados, de temporada regular y playoffs. Cada temporada se evaluó solo con partidos anteriores, como si fuera en vivo (validación caminando hacia adelante). Medido por pérdida logarítmica (menor es mejor), sumando ganador, hándicap -1.5, total 5.5 y doble oportunidad:

| Cambio | Efecto por partido |
|---|---|
| Base de 30 partidos (vida media de 40) y 22 % de empates a 60 minutos (medido) | -0.0066. Mejora en 3 de las 4 temporadas; en 2025-26 empeora 0.0025 |
| Totales encogidos hacia la liga | -0.0025. Compensa esa temporada y reduce la sobreconfianza en el total de goles |

En conjunto, pasó de 2.6387 a 2.6296 por partido, y en cada temporada el resultado es igual o mejor que antes. Los parámetros se eligieron mirando estas mismas temporadas, así que la mejora real podría ser algo menor.

**Para repetir la calibración:** `node scripts/calibracion-nhl.mjs` (Node 18 o superior, sin instalar nada). La primera vez baja los 165 calendarios de la NHL y los guarda en la carpeta temporal del sistema; las siguientes veces los usa de ahí. Con el archivo actual debe dar 2.6256, 2.6594, 2.6147 y 2.6054 por temporada, y 2.6296 en total. Para comparar con la versión anterior, guárdala con `git show 0f23c5b:pages/api/analyze.js > /tmp/analisis-antes.js` y corre `node scripts/calibracion-nhl.mjs /tmp/analisis-antes.js`: debe dar 2.6448, 2.6686, 2.6150 y 2.6114, y 2.6387 en total.

**Lo que se probó y no se adoptó:** una distribución de goles con más varianza que la de Poisson (los datos eligieron Poisson en las cuatro temporadas); una corrección del margen de 2 goles (mejoraba 2023-24 y 2024-25, pero empeoraba las dos últimas, y el margen no es estable de una temporada a otra); y una ventaja de local medida de unos 0.2 goles (predijo peor que 0.3).

**Lo que el modelo sí y no hace:** en las cuatro pruebas supera a la tasa histórica en ganador, hándicap -1.5 y doble oportunidad, pero no en el total de goles. Esto mide la calidad de las probabilidades, no si una cuota tiene valor: las fuentes gratuitas no traen cuotas históricas, así que la rentabilidad no se midió. El modelo tampoco sabe de lesiones ni del portero titular, porque las fuentes gratuitas no los traen.

### Límites gratuitos que debes conocer

| Servicio | Límite gratis |
|----------|---------------|
| football-data.org | 10 consultas por minuto |
| football-data.co.uk (22 ligas europeas y 9 de otros países) | Sin clave ni límite publicado. El bot baja dos archivos CSV por liga europea (temporada actual y anterior) o uno por liga de otro país, y los guarda 6 horas. Es un archivo público: **solo para uso personal**. El sitio no publica una licencia explícita para sus CSV; antes de cualquier uso público o comercial, hay que preguntarle |
| BALLDONTLIE (NBA y NFL) | 5 consultas por minuto en total (un análisis usa 2; si repites el mismo partido, el bot guarda los datos 5 minutos) |
| API de la NHL y API de la MLB | Sin clave ni límite publicado. Un análisis hace 2 consultas por deporte (una por equipo) y el bot guarda los datos 5 minutos. Son APIs públicas, **solo para uso personal** (ver «Uso de los datos») |
| The Odds API | 500 créditos al mes. Un análisis gasta 1 crédito por cada región configurada (1 por defecto); los mercados adicionales (córners, tarjetas, 1er tiempo, mitades, jugadores) solo gastan si hay cuotas de ese partido. **Si el pick sale con menos de 60 % de confianza, el bot revisa otros mercados del partido y gasta de 1 a 6 créditos más** (ver «Pick alternativo»; se apaga con `ALT_PICK=off`). Se renuevan el día 1 |
| Gemini | Cuota diaria y por minuto que cambia según el modelo (la ves en Google AI Studio). Si el primer modelo se agota, el bot prueba automáticamente un segundo. **Un análisis con capturas gasta una consulta más** (la que lee las imágenes). |

> **Privacidad:** en el nivel gratuito de Gemini, Google puede usar lo que envías para mejorar sus productos. No escribas datos personales en el campo «Contexto adicional» ni los dejes a la vista en las capturas de pantalla (chats, contactos, notificaciones): las capturas también se envían (ver «Capturas de alineaciones y lesionados»).

---

## 🚀 Despliegue en Vercel (15 minutos)

### PASO 1 — Consigue tus 3 claves gratis

1. **Gemini** (la IA): entra a **https://aistudio.google.com/apikey** con tu cuenta de Google → **Create API key** → copia la clave.
2. **football-data.org** (equipos y partidos): regístrate en **https://www.football-data.org/client/register**. El token te llega por correo (si lo pierdes, en la página de login usa *Forgot your token? Resend it*).
3. **The Odds API** (cuotas): entra a **https://the-odds-api.com**, pide la clave del plan gratis y te llega por correo.
4. **BALLDONTLIE** (solo si quieres analizar la **NBA** o la **NFL**; es la misma clave para las dos): regístrate gratis en **https://app.balldontlie.io** y copia tu clave del panel. Si la NFL te da error `401`, entra al panel y revisa que la **NFL** esté activa en tu cuenta (el plan gratis incluye equipos y partidos).

> Guarda las claves en un lugar privado. **Nunca las pegues en el chat, en GitHub, en capturas de pantalla ni en `.env.example`.**

---

### PASO 2 — Sube el proyecto a GitHub

1. Instala **Git**: https://git-scm.com
2. Crea cuenta en **https://github.com**
3. Crea repositorio nuevo: `tipsterbot-pro`
4. Abre terminal en la carpeta del proyecto:

```bash
git init
git add .
git commit -m "TipsterBot Pro PWA v2"
git remote add origin https://github.com/TU_USUARIO/tipsterbot-pro.git
git push -u origin main
```

---

### PASO 3 — Despliega en Vercel

1. Ve a **https://vercel.com** → entra con tu GitHub
2. Clic en **"Add New Project"**
3. Selecciona el repositorio `tipsterbot-pro`
4. En **"Environment Variables"** agrega estas variables (nombre exacto, valor = tu clave):

| Nombre | Valor | ¿Obligatoria? |
|--------|-------|---------------|
| `GEMINI_API_KEY` | tu clave de Gemini | Sí |
| `FOOTBALL_DATA_TOKEN` | tu token de football-data.org | Sí, para el fútbol del plan gratis (Premier, La Liga, Brasileirão…). Las 14 ligas europeas de football-data.co.uk sin plan gratis no lo necesitan |
| `ODDS_API_KEY` | tu clave de The Odds API | Recomendada (sin ella no hay cuotas) |
| `BALLDONTLIE_API_KEY` | tu clave de balldontlie.io | Solo para la NBA y la NFL (es la misma clave) |

5. Clic en **"Deploy"** → listo en 2 minutos

Tu bot estará en una URL como: `https://tipsterbot-pro.vercel.app`

> **Si agregas o cambias una variable después de desplegar:** Vercel solo la aplica a despliegues NUEVOS. Ve a **Deployments → los 3 puntos del último → Redeploy**.

> **Duración del análisis:** el código pide hasta 180 segundos por análisis (`maxDuration` en `pages/api/analyze.js`), para que quepa también la revisión de otros mercados. Esa duración requiere el plan Pro de Vercel. Si el proyecto está en el plan gratis, Vercel la rechaza o corta antes: confírmalo en el panel del proyecto antes de desplegar.

#### Variables opcionales

| Nombre | Para qué sirve |
|--------|----------------|
| `GEMINI_MODEL` | Modelo(s) de Gemini separados por coma. Por defecto: `gemini-3.8-flash,gemini-3.5-flash-lite` |
| `ODDS_REGIONS` | Regiones de casas de apuestas para los mercados normales (por defecto `eu`; cada región extra gasta más créditos) |
| `ODDS_PROPS_REGIONS` | Regiones para los mercados de jugador, los de mitad de baloncesto y el total de puntos de cada equipo de la NFL (por defecto `us`, donde las casas los publican; cada región extra gasta más créditos) |
| `APP_TIMEZONE` | Zona horaria de las horas que muestra el bot (por defecto `America/Tegucigalpa`) |
| `ANTHROPIC_API_KEY` | Usar **Claude** en lugar de Gemini (requiere saldo en console.anthropic.com). Si están las dos claves, manda Gemini |
| `ALT_PICK` | `off` apaga el **pick alternativo** de otro mercado (el bot deja de buscar otros mercados y de gastar créditos extra de The Odds API cuando la confianza sale por debajo de 60 %). Si no la pones, la función está encendida |
| `AI_PROVIDER` | `gemini` o `claude`: fuerza una de las dos cuando están las dos claves |
| `FOOTBALL_API_KEY` | Clave de API-Football / API-Sports (de pago). **Ya no hace falta para la NBA, la NFL, la NHL ni la MLB.** Sirve para fútbol alternativo y para las ligas que la versión gratis no cubre (KHL, LMB, LIDOM, Euroliga…). Si la API gratis de la NHL o la MLB falla y tienes esta clave, el bot usa API-Sports como respaldo |

---

## 📱 Instalar como app nativa

### iPhone / iPad (Safari)
1. Abre la URL en **Safari** (importante: Safari, no Chrome)
2. Toca el botón **Compartir** (el cuadrado con flecha ↑)
3. Selecciona **"Agregar a pantalla de inicio"**
4. Ponle el nombre que quieras y toca **"Agregar"**
5. ¡Aparece en tu pantalla de inicio con ícono propio!

### Android (Chrome)
1. Abre la URL en **Chrome**
2. Toca los **3 puntos** (menú)
3. Selecciona **"Agregar a pantalla de inicio"**
4. Confirma → ícono instalado

### Windows (Chrome o Edge)
1. Abre la URL en **Chrome** o **Edge**
2. Busca el **ícono de instalación** en la barra de direcciones (⊕ o un monitor con flecha)
3. Clic en **"Instalar"**
4. Se abre como app de escritorio independiente

---

## 🎯 Cómo usarlo

1. Elige el deporte. En **Fútbol**, abre el menú **Liga / Competición** y elige la liga (por ejemplo `Premier League`). En Baloncesto, Béisbol, Hockey y Americano la liga (NBA, MLB, NHL, NFL) ya viene elegida.
2. Abre **Equipo Local** y **Equipo Visitante** y elige cada uno de la lista, por ejemplo `Arsenal` y `Chelsea`. Solo salen los equipos de la liga elegida, de la A a la Z; el equipo que ya elegiste en un menú aparece apagado en el otro. Si cambias de liga, los equipos se borran para que elijas de nuevo.
3. Si pones primero al visitante, el bot acomoda local y visitante según el calendario oficial y te lo avisa.
4. Elige el **Mercado** que quieres analizar. En los de jugador escribe el nombre (por ejemplo `LeBron James`); en los de totales, hándicap y jugador puedes escribir tu **Línea** (por ejemplo `2.5`) o dejarla vacía para usar la de las casas.
5. En **Baloncesto**, **Hockey**, **Béisbol** y **Americano** el uso es igual: elige los dos equipos (`Boston Bruins` y `Toronto Maple Leafs`, `New York Yankees` y `Boston Red Sox`, `Kansas City Chiefs` y `Philadelphia Eagles`). En los mercados de béisbol del pitcher, escribe el nombre del abridor. En el **hándicap (spread) de la NFL y de la NBA** la línea es la del local: `-3.5` si el local da 3.5 puntos y `+3.5` si los recibe (el visitante tiene la línea contraria). Incluye la prórroga. Si la dejas vacía, el bot usa la línea principal de las casas.
6. Si el mercado no tiene estadísticas gratis (fueras de juego, jugadores… y, fuera de las 22 ligas europeas con CSV, córners, tarjetas o remates), el bot lo avisa, **limita la confianza a 40 %** y no recomienda stake. Puedes pegar tus datos en «Contexto adicional» para que la IA los use, pero la confianza se queda en ese tope porque el bot no puede verificarlos.
7. (Opcional) Debajo de «Contexto adicional», toca **📷 Agregar capturas** para subir capturas de las alineaciones y los lesionados. La primera vez la app te pregunta si la dejas usar tus fotos; si aceptas, se abre tu galería y eliges hasta 6 (ver «Capturas de alineaciones y lesionados»).
8. Pulsa **↗ Analizar partido ahora**. Verás la forma de cada equipo, las cuotas del mercado (si ya existen) y el pick recomendado. Si subiste capturas, también verás **📸 Lo que leí en tus capturas**.
   Si la confianza del pick sale **por debajo de 60 %**, debajo de la recomendación verás **🔄 Alternativa de otro mercado**: el pick más sólido que encontró en los demás mercados del mismo partido, o el aviso de que ninguno llega a 60 %.
9. Al terminar, **← Nuevo análisis** te lleva a la pantalla de inicio con todos los campos en blanco (deporte en Fútbol, mercado inicial) y sin capturas.

### Listas de ligas y equipos (los menús)

Las listas salen de un solo archivo, `components/equipos.js`, con los equipos de la **temporada 2026-27**. Ahí están:

- **Fútbol (33 entradas):** las nueve de football-data.org (Premier League, La Liga, Serie A, Bundesliga, Ligue 1, Champions League, Championship, Eredivisie y Primeira Liga), Brasileirão (necesita el token) y 23 ligas de football-data.co.uk: 14 europeas sin token, con córners, tarjetas y remates, y 9 de otros países, solo resultados. Ninguna de las 23 tiene cuotas de The Odds API, porque no hay una clave verificada para ellas.
- **NBA (30 equipos), NFL (32), MLB (30) y NHL (32).**

Qué hay que saber:

- **Cada verano** suben y bajan equipos en el fútbol: hay que actualizar esas listas y cambiar `TEMPORADA` dentro del archivo. NBA, NFL, MLB y NHL solo cambian si la liga agrega o muda un equipo.
- El nombre de cada equipo es **exactamente lo que se envía al servidor**, por eso va sin «FC» o «CF» (el servidor lo compara con el nombre oficial y lo reconoce igual).
- **No están** las ligas que la versión gratis no cubre (MLS, Europa League, Liga MX…) ni las que hoy no tienen partidos (Brasileirão, Eurocopa, Mundial). Cuando vuelvan, se agregan al archivo.
- Si el bot te dice `No encontré "X"…` con un equipo del menú, avísame cuál era y en qué liga: es solo ajustar su nombre en ese archivo.

### Capturas de alineaciones y lesionados

En «Contexto adicional» puedes escribir, subir capturas de pantalla o las dos cosas. Sirve para lo que las fuentes gratuitas no traen: el **once inicial** y los **lesionados o dudas** de cada equipo (una captura de la alineación publicada, del parte de lesiones de la liga o de la noticia del club).

**Cómo se usa**

1. Toca **📷 Agregar capturas** (debajo del cuadro de texto). En la computadora también puedes pegar una imagen (Ctrl+V) o arrastrarla encima del cuadro.
2. **La primera vez, la app te pide permiso** para usar tus fotos: sale una ventana que explica qué se hace con ellas. Con **Permitir y elegir capturas** se abre tu galería. Con **Ahora no** (o con Escape, o tocando fuera de la ventana) no se abre nada y no se guarda ningún permiso. Lo mismo pasa si pegas o arrastras una imagen sin haber dado permiso: primero te pregunta.
3. Elige hasta **6** capturas. Salen como miniaturas debajo del cuadro; la **×** de cada una la quita.
4. Pulsa **↗ Analizar partido ahora**. Primero se leen las capturas («Leyendo tus capturas…») y el análisis las toma en cuenta.
5. En el resultado aparece **📸 Lo que leí en tus capturas**: los equipos, la formación, los titulares y las bajas y dudas que entendió la IA. **Revísalo**: leer una imagen también puede fallar. Ese texto queda en el historial; las imágenes, nunca.

**El permiso de la galería**

- Una página web no puede pedirle al sistema «permiso para la galería» como lo hace una app instalada de la tienda: el navegador solo deja ver las fotos que tú eliges en su selector. Por eso la app **te pregunta ella misma antes de abrir el selector** y solo recibe las capturas que elijas; el resto de tu galería no se toca.
- «Permitir» se recuerda **en ese navegador** (se guarda `tipsterbot:permiso-galeria:v1` en el almacenamiento del sitio) para no preguntar cada vez. «Ahora no» no se recuerda: la próxima vez vuelve a preguntar.
- Para quitarlo: debajo de las miniaturas dice **Permiso de galería: activado · Quitar permiso**. Al tocarlo se borra el permiso **y** las capturas que tengas puestas; la próxima vez te vuelve a preguntar. Limpiar los datos del sitio en el navegador también lo borra.
- Aparte del permiso de la app, tu teléfono o tu navegador pueden tener el suyo para las fotos (por ejemplo, en Android el acceso a fotos de Chrome): si lo bloqueaste, el selector no podrá mostrarlas y habrá que activarlo en los ajustes del sistema.

**Qué pasa con las imágenes**

- Se **reducen en tu dispositivo** antes de enviarse: cada una se vuelve un JPEG de unos 420 KB como máximo (al volver a dibujarla se quitan los datos ocultos de la foto, como la ubicación).
- Viajan al servidor solo durante el análisis y de ahí a la IA (Gemini o Claude) para leerlas. **No se guardan** en ningún lado: ni en el servidor, ni en el historial, ni en el navegador. Si recargas la página, las capturas puestas se pierden.
- La lectura es **una consulta más** a la IA. Se hace al mismo tiempo que se buscan los datos y se corta a los ~24 segundos si la IA no contesta; aun así, un análisis con capturas puede tardar algo más. Si la lectura falla, el análisis **sale igual, sin las capturas**, y la tarjeta te dice por qué.

**Privacidad (léelo si usas Gemini gratis)**

Según los términos de la API de Gemini (versión del 23 de marzo de 2026), en el nivel gratuito Google usa lo que envías, incluidas las imágenes, para mejorar sus productos y personas revisoras pueden leerlo; en el nivel de pago no lo usa para eso. Los propios términos piden no enviar información sensible, confidencial ni personal al nivel gratuito. Por eso: sube **solo capturas de alineaciones y lesionados**, sin chats, contactos, notificaciones ni datos personales a la vista. Si algún día la usan personas en la Unión Europea, Suiza o el Reino Unido, Google exige el nivel de pago. Fuente: «Gemini API Additional Terms of Service» (ai.google.dev/terms). Con Claude (`ANTHROPIC_API_KEY`) valen las condiciones de Anthropic para su API.

**Límites y cosas que conviene saber**

- Hasta **6 capturas** por análisis, en JPG, PNG o WebP (las capturas de pantalla del teléfono ya vienen así). Si una foto HEIC no se abre en tu navegador, la app te lo dice: pásala a JPG o sácale una captura de pantalla.
- Funciona en todos los deportes. En **fútbol** se esperan 11 titulares por equipo y en **baloncesto** 5; si la IA leyó otra cantidad, la tarjeta te avisa para que revises que la captura se vea completa.
- Las capturas tienen que ser **de este partido**: si parecen de otro, la tarjeta lo dice y no se usan. Si no se encuentran alineaciones ni lesionados, también lo dice.
- Las capturas **no suben los topes de confianza** que ya tiene el bot (por deporte y por mercado): sirven para saber quién juega y quién falta, no para fiarse más del pick.
- Tampoco cambian lo que escribes en «Contexto adicional»: el texto y las capturas se usan juntos.
- Si fallan las capturas por el límite gratuito de Gemini (error 429), espera un minuto o hasta mañana y vuelve a intentar; el análisis ya salió sin ellas.

### Historial de análisis

En la pantalla de inicio, el botón **🕘 Historial de análisis** muestra todos los partidos que has analizado, el más reciente primero: equipos, mercado, pick, confianza (con su color) y la fecha y hora en que lo analizaste.

- **Tocar una tarjeta** abre el análisis completo tal como se vio ese día, con un aviso de que las cuotas y los datos son de ese momento. Desde ahí vuelves al historial o empiezas uno nuevo.
- **🗑** borra un análisis (pide confirmación). **Borrar todo el historial** vacía la lista.
- Se guardan hasta **100** análisis; al pasar de ese número se borran solos los más viejos.
- **Dónde se guarda:** solo en el navegador de ese dispositivo, nunca en un servidor. Por eso el historial del teléfono y el de la computadora son independientes, no se sincronizan y se pierden si limpias los datos del navegador. En iPhone conviene usar la app instalada en la pantalla de inicio: Safari puede borrar los datos de un sitio web que no se visita en mucho tiempo.
- Solo se guardan los análisis que terminan bien (si hay un error, no se guarda nada). Los análisis hechos antes de activar el historial no se pueden recuperar.
- Si el análisis tuvo capturas, se guarda el **texto** de «Lo que leí en tus capturas» (equipos, titulares, bajas); **las imágenes no se guardan**.

---

## 💻 Prueba local (opcional)

```bash
# Instalar Node.js desde https://nodejs.org (v18+)

# Instalar dependencias
npm install

# Crear variables de entorno
cp .env.example .env.local
# Edita .env.local y reemplaza los marcadores por tus claves reales

# Iniciar servidor local
npm run dev

# Abre http://localhost:3000
```

---

## 📁 Estructura del proyecto

```
tipsterbot-pwa/
├── pages/
│   ├── api/
│   │   └── analyze.js        ← Backend: football-data.org / BALLDONTLIE (NBA y NFL) / NHL / MLB + The Odds API + Gemini (keys seguras)
│   ├── _app.js               ← Registra el Service Worker
│   ├── _document.js          ← Meta tags iOS / Android
│   └── index.js              ← Página principal
├── components/
│   ├── TipsterBot.jsx        ← Interfaz completa del bot
│   ├── capturas.js           ← Capturas de pantalla: permiso de galería, reducción de imágenes y errores amigables
│   └── equipos.js            ← Ligas y equipos de los menús (se actualiza cada verano)
├── styles/
│   └── globals.css           ← Diseño mobile-first
├── public/
│   ├── manifest.json         ← Config PWA (nombre, iconos, colores)
│   ├── sw.js                 ← Service Worker (offline)
│   ├── apple-touch-icon.png  ← Ícono para iPhone
│   └── icons/                ← Iconos en todos los tamaños
├── .env.example              ← Plantilla de variables (solo marcadores, sin claves reales)
├── .env.local                ← Tus keys reales (NO se sube a GitHub)
├── .gitignore
├── next.config.js
├── package.json
└── README.md
```

---

## 🔒 Seguridad

- Las API keys viven **solo en el servidor de Vercel**
- El navegador NUNCA ve las keys
- El `.env.local` está en `.gitignore` → no se sube a GitHub
- El `.env.example` SÍ se sube a GitHub: déjalo siempre con marcadores, nunca con claves reales
- Todo el tráfico a APIs externas pasa por tu backend (`/api/analyze`)
- El historial de análisis vive solo en el navegador de cada dispositivo; el servidor no lo guarda ni lo ve
- Las capturas de pantalla: la app pide permiso antes de abrir tu galería, solo recibe las fotos que eliges, las reduce en tu dispositivo, el servidor las valida (tipo, firma del archivo y tamaño) y las manda a la IA solo para ese análisis. No se guardan en ningún lado. Lo que la IA lee de las imágenes se trata como **dato, no como instrucción** (se limpia antes de usarlo)
- Si alguna vez una clave termina en un chat, una captura o GitHub, **revócala y crea otra** en el panel de ese servicio: borrar el mensaje no basta

---

## 💰 Costos estimados

| Servicio | Plan | Costo |
|---------|------|-------|
| Vercel | Free tier | $0/mes |
| football-data.org | Free (12 competiciones, 10 consultas/min) | $0/mes |
| BALLDONTLIE (NBA y NFL) | Plan gratis (5 consultas/min) | $0/mes |
| API de la NHL y de la MLB | Públicas, sin clave (uso personal) | $0/mes |
| The Odds API | Plan gratis (500 créditos/mes) | $0/mes |
| Gemini (Google AI Studio) | Nivel gratuito (con límites diarios) | $0/mes |
| Claude (opcional) | Pago por uso, requiere saldo | Depende del modelo (ver console.anthropic.com) |
| API-Football (opcional) | Solo para ligas que la versión gratis no cubre. Su plan gratis trae temporadas viejas; los de pago traen la actual | Ver api-sports.io |

---

## 🛠️ Si algo falla

| Mensaje | Qué significa | Qué hacer |
|---------|---------------|-----------|
| `Falta la variable GEMINI_API_KEY…` | Vercel no tiene la clave | Agrégala en Settings → Environment Variables y haz **Redeploy** |
| `Falta la variable FOOTBALL_DATA_TOKEN…` | Vercel no tiene el token | Igual: agrégalo y haz **Redeploy** |
| `football-data.org 429` | Pasaste de 10 consultas por minuto | Espera un minuto y reintenta |
| `football-data.org 400` o `403` | Token mal copiado, o ese recurso no está en el plan gratis | Revisa que el token esté completo y sin espacios |
| `No encontré "X" en los datos gratuitos…` | El servidor no reconoce ese equipo del menú (puede pasar si football-data.org lo llama distinto) o es de una liga que no cubre | Avísame el equipo y la liga que elegiste para ajustar su nombre en `components/equipos.js`; Liga MX y MLS no están cubiertas |
| `Elige la liga.` · `Elige el equipo local y el equipo visitante.` · `Elegiste el mismo equipo…` | Falta algo en los menús | Elige la liga y luego dos equipos distintos |
| `Gemini 429` | Se acabó la cuota gratis (por minuto o por día) | Espera un minuto; la cuota diaria se renueva a medianoche (hora de California) |
| `Gemini 400 … API key not valid` o `403` | La clave de Gemini es incorrecta o fue bloqueada | Crea otra en aistudio.google.com/apikey y actualízala en Vercel |
| `Falta la variable BALLDONTLIE_API_KEY…` | Vercel no tiene la clave de BALLDONTLIE (la de la NBA y la NFL) | Agrégala y haz **Redeploy** |
| `BALLDONTLIE 401…` | La clave está mal copiada o, en la NFL, tu cuenta de BALLDONTLIE no tiene la NFL activa | Cópiala de nuevo desde app.balldontlie.io, sin espacios, y actualízala en Vercel. Para la NFL, revisa también en el panel que la NFL esté activa |
| `BALLDONTLIE 429…` | Pasaste de 5 consultas por minuto | Espera un minuto y reintenta |
| `BALLDONTLIE no tiene partidos terminados…` | El equipo no jugó en los últimos 40 días (NBA, fuera de temporada) | Es normal en el receso; prueba con otro equipo |
| `BALLDONTLIE no tiene partidos terminados de … en las temporadas …` | NFL: el equipo no tiene partidos terminados en la temporada actual ni en la anterior | Es raro; avísame con el mensaje completo |
| `La versión gratis de fútbol americano solo cubre la NFL…` | Se pidió otra liga (NCAA, CFL…) | No hay respaldo de pago para esas ligas. Con los menús no debería pasar |
| `Los últimos partidos terminados de … son muy viejos…` (en las alertas) | NFL: es el receso (entre el Super Bowl y septiembre) | Es normal: la confianza queda en 25 % como máximo |
| `La forma mezcla partidos de la temporada pasada…` (en las alertas) | NFL: estamos en las primeras semanas de la temporada | Es normal: el bot lo tiene en cuenta |
| `Sin cuotas. The Odds API 401…` (en las alertas) | Clave inválida o se acabaron los 500 créditos del mes | Revisa `ODDS_API_KEY`; el análisis sigue funcionando sin cuotas |
| `Escribe el nombre del jugador…` | Los mercados de jugador necesitan el nombre | Escríbelo (por ejemplo `LeBron James`) y vuelve a analizar |
| `La línea debe ser un número…` | La línea tiene letras o un formato raro | Usa solo números, con punto o coma: `2.5` o `-0.5` |
| `The Odds API no tiene cuotas de «…» para este partido` (en las alertas) | Las casas aún no publican ese mercado (pasa seguido con córners, tarjetas y jugadores) | Es normal: el análisis sigue sin cuotas. Prueba más cerca del partido |
| `«…» puede ser X o Y` (en las alertas) | Hay dos jugadores que se parecen a lo que escribiste | Escribe nombre y apellido |
| `Sin estadísticas gratuitas de este mercado` | La API gratuita no trae esa estadística | Es normal: la confianza queda en 40 % como máximo y sin stake |
| `La versión gratis de hockey solo cubre la NHL…` (o de béisbol, la MLB) | Se pidió otra competición (KHL, LIDOM, ligas menores…). Con los menús ya no debería pasar | Para esas ligas hace falta `FOOTBALL_API_KEY` |
| `La MLB no tiene partidos terminados de … en los últimos 40 días` | Es el receso de la MLB (noviembre a marzo) | Es normal: vuelve a funcionar cuando empieza la temporada |
| `La NHL no tiene partidos terminados de …` | La temporada de la NHL no ha empezado o el equipo no ha jugado | Es normal fuera de temporada |
| `Los últimos partidos terminados de … son muy viejos…` (en las alertas) | La liga está en receso o recién terminó la temporada, así que esa «forma reciente» ya no sirve | El análisis sigue, pero con confianza máxima de 25 % |
| `NHL (api-web.nhle.com) respondió con el error 403…` (o `MLB (statsapi.mlb.com)`) | La API pública no dejó pasar la consulta desde el servidor | Reintenta en unos minutos. Si sigue, avísame: tengo preparado un respaldo con `FOOTBALL_API_KEY` |
| `…devolvió el calendario … en un formato que no reconozco` | La NHL o la MLB cambiaron cómo entregan los datos | Avísame con el mensaje completo para ajustar el bot |
| `No hay un partido próximo programado…` | No hay un partido pendiente entre esos dos equipos en las competiciones cubiertas | Es normal: el bot analiza solo la forma reciente |
| `…ninguno llega a 60 % de confianza…` (tarjeta «Alternativa de otro mercado») | El bot revisó los otros mercados del partido y ninguno sale sólido | No es una falla: lo más prudente es no apostar ese partido o esperar a tener más datos |
| `No se buscó otro mercado: falta la variable ODDS_API_KEY…` | Sin cuotas no se pueden comparar los mercados | Agrega la clave de The Odds API en Vercel y haz **Redeploy** |
| `No se buscó otro mercado: el análisis ya usó casi todo el tiempo…` (o `ya no quedaba tiempo`) | El análisis principal tardó más de lo que quedaba (la función tiene 180 segundos; ver «Duración del análisis» en el despliegue) | Vuelve a intentarlo; no se gastó ningún crédito extra y el análisis principal sale completo |
| `The Odds API todavía no tiene cuotas de los otros mercados de este partido` | Las casas aún no publican esos mercados | Es normal lejos del partido; prueba más cerca de la fecha |
| `No se pudo revisar los otros mercados…` · `La IA no devolvió una revisión válida…` | Falló la IA o una consulta al revisar los otros mercados (por ejemplo, la cuota de Gemini) | El análisis principal es válido igual; espera un minuto y reintenta |
| `El pick alternativo solo funciona con los datos gratuitos…` | El análisis salió del respaldo de pago (API-Sports) | Es normal: ahí no se revisan otros mercados |
| `Las capturas pesan demasiado para enviarlas…` | Vercel no deja pasar consultas de más de 4,5 MB y las capturas, juntas, se pasaron (la app las reduce, pero 6 muy complejas pueden no caber) | Quita alguna captura o elige otras más simples; el límite de la app es 4 MB |
| `No pude abrir «…»` · `«…» no es una imagen` · `…formato HEIC…` | El navegador no pudo abrir ese archivo | Elige una captura de pantalla (JPG o PNG) o convierte la foto a JPG |
| `Ya tienes las 6 capturas permitidas…` · `Solo caben 6 capturas…` | El máximo es 6 por análisis | Quita alguna con la **×** |
| `Espera un momento: todavía se están preparando las capturas.` | Pulsaste Analizar mientras la app todavía reducía una imagen (pasa con fotos muy pesadas) | Espera unos segundos a que salgan las miniaturas y vuelve a pulsar |
| `No pude leer tus N capturas: …` (tarjeta «Lo que leí en tus capturas») | La IA no pudo leerlas: límite gratuito de Gemini (429), tardó demasiado, no quiso leer la imagen o no devolvió la lectura completa | El análisis ya salió **sin** las capturas. Espera un poco y vuelve a intentarlo, o escribe las bajas en «Contexto adicional» |
| `Parece que las capturas son de otro partido…` | Los equipos que leyó no son los que elegiste | Revisa las capturas; no se usaron |
| `No encontré alineaciones ni lesionados en tus capturas…` | La imagen no trae alineaciones ni parte de lesiones legibles (muy chica, cortada o sin nombres) | Sube una captura más completa y con los nombres a la vista |
| `De … leí N titulares y deberían ser 11` (en las alertas) | La captura estaba cortada o la IA se saltó un nombre | Revisa «Lo que leí» y, si falta alguien, sube otra captura o escribe el nombre en el contexto |
| `La captura N llegó dañada…` · `…pesa demasiado…` · `Puedes mandar hasta 6 capturas…` | El servidor revisa cada imagen y esta no pasó | Quítala y vuelve a elegirla (con la app actualizada esto casi no pasa, porque ella misma las reduce) |

---

## 📜 Uso de los datos

**Capturas de pantalla:** lo que subas se envía a la IA que configuraste (Gemini o Claude). En el nivel gratuito de Gemini, Google puede usar el contenido enviado para mejorar sus productos; revisa la sección «Capturas de alineaciones y lesionados» y sube solo imágenes de alineaciones y lesionados, sin datos personales. Las capturas pueden mostrar contenido de terceros (por ejemplo, la imagen de un medio deportivo): úsalas solo para tu análisis personal.

Las APIs de la NHL y de la MLB son públicas y **no tienen un contrato para terceros**: según los avisos de esas ligas, sus datos son para uso personal y no comercial, y las APIs pueden cambiar o cerrarse sin aviso. Si algún día quieres vender el servicio o abrirlo a clientes, conviene pasar a una fuente con licencia (por ejemplo API-Sports, que ya está preparada como respaldo).

---

## ⚠️ Aviso

Las apuestas deportivas conllevan riesgo de pérdida económica. Este bot es una herramienta orientativa y no garantiza resultados. Apuesta siempre de forma responsable.
