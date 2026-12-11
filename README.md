# TipsterBot Pro 🏆 — PWA Multi-Plataforma

Bot de análisis de apuestas deportivas con **datos reales** e **IA**. Funciona como app nativa en **iPhone, Android y Windows** sin App Store ni Play Store.

**Versión 100% gratis** (fútbol): equipos y últimos 5 partidos de **football-data.org**, cuotas de **The Odds API** y análisis de **Gemini**. No hace falta tarjeta de crédito.

---

## ✅ Lo que incluye

- Últimos 5 partidos de cada equipo: ganó / empató / perdió, goles a favor y en contra, forma reciente
- Cuotas 1 / X / 2 de varias casas de apuestas europeas (las que publica The Odds API)
- Análisis inteligente con **Gemini** (o con Claude, si prefieres y tienes saldo)
- Pick recomendado con % de confianza y stake
- Picks alternativos y análisis de las cuotas del mercado
- **PWA instalable en iPhone, Android y Windows**

### Qué cubre la versión gratis

- **Fútbol de estas 12 competiciones:** Premier League, Championship, La Liga, Bundesliga, Serie A, Ligue 1, Eredivisie, Primeira Liga, Brasileirão, Champions League, Eurocopa y Mundial.
- **No incluye** Liga MX, MLS, Libertadores ni otras ligas. Tampoco baloncesto, hockey ni béisbol: para eso hace falta API-Sports (su plan gratis solo trae temporadas viejas). Si escribes un equipo que no está cubierto, el bot te lo dice con un mensaje claro.
- **Las cuotas solo aparecen cuando las casas ya publicaron el partido** (normalmente pocos días antes). Si todavía no hay cuotas, el bot analiza solo con la forma y te lo avisa.
- No incluye lesiones ni alineaciones.

### Límites gratuitos que debes conocer

| Servicio | Límite gratis |
|----------|---------------|
| football-data.org | 10 consultas por minuto |
| The Odds API | 500 créditos al mes (un análisis gasta como máximo 1 crédito; se renuevan el día 1) |
| Gemini | Cuota diaria y por minuto que cambia según el modelo (la ves en Google AI Studio). Si el primer modelo se agota, el bot prueba automáticamente un segundo. |

> **Privacidad:** en el nivel gratuito de Gemini, Google puede usar lo que envías para mejorar sus productos. No escribas datos personales en el campo «Contexto adicional».

---

## 🚀 Despliegue en Vercel (15 minutos)

### PASO 1 — Consigue tus 3 claves gratis

1. **Gemini** (la IA): entra a **https://aistudio.google.com/apikey** con tu cuenta de Google → **Create API key** → copia la clave.
2. **football-data.org** (equipos y partidos): regístrate en **https://www.football-data.org/client/register**. El token te llega por correo (si lo pierdes, en la página de login usa *Forgot your token? Resend it*).
3. **The Odds API** (cuotas): entra a **https://the-odds-api.com**, pide la clave del plan gratis y te llega por correo.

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
| `FOOTBALL_DATA_TOKEN` | tu token de football-data.org | Sí |
| `ODDS_API_KEY` | tu clave de The Odds API | Recomendada (sin ella no hay cuotas) |

5. Clic en **"Deploy"** → listo en 2 minutos

Tu bot estará en una URL como: `https://tipsterbot-pro.vercel.app`

> **Si agregas o cambias una variable después de desplegar:** Vercel solo la aplica a despliegues NUEVOS. Ve a **Deployments → los 3 puntos del último → Redeploy**.

#### Variables opcionales

| Nombre | Para qué sirve |
|--------|----------------|
| `GEMINI_MODEL` | Modelo(s) de Gemini separados por coma. Por defecto: `gemini-3.8-flash,gemini-3.5-flash-lite` |
| `ODDS_REGIONS` | Regiones de casas de apuestas (por defecto `eu`; cada región extra gasta más créditos) |
| `APP_TIMEZONE` | Zona horaria de las horas que muestra el bot (por defecto `America/Tegucigalpa`) |
| `ANTHROPIC_API_KEY` | Usar **Claude** en lugar de Gemini (requiere saldo en console.anthropic.com). Si están las dos claves, manda Gemini |
| `AI_PROVIDER` | `gemini` o `claude`: fuerza una de las dos cuando están las dos claves |
| `FOOTBALL_API_KEY` | Clave de API-Football / API-Sports (de pago): datos de fútbol alternativos y los otros deportes |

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

1. Elige **Fútbol** y escribe la liga en «Liga / Competición» (por ejemplo `Premier League`). Con la liga escrita el bot encuentra los equipos con menos consultas. *«Europa League» y «MLS» aparecen como sugerencia, pero no están en la versión gratis.*
2. Escribe los dos equipos, por ejemplo `Arsenal` y `Chelsea`. Suelen funcionar los nombres comunes (`Man City`, `Spurs`, `Barça`, `Juve`, `PSG`); si uno no se encuentra, prueba el nombre oficial.
3. Si pones primero al visitante, el bot acomoda local y visitante según el calendario oficial y te lo avisa.
4. Pulsa **↗ Analizar partido ahora**. Verás la forma de cada equipo, las cuotas (si ya existen) y el pick recomendado.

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
│   │   └── analyze.js        ← Backend: football-data.org + The Odds API + Gemini (keys seguras)
│   ├── _app.js               ← Registra el Service Worker
│   ├── _document.js          ← Meta tags iOS / Android
│   └── index.js              ← Página principal
├── components/
│   └── TipsterBot.jsx        ← Interfaz completa del bot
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
- Si alguna vez una clave termina en un chat, una captura o GitHub, **revócala y crea otra** en el panel de ese servicio: borrar el mensaje no basta

---

## 💰 Costos estimados

| Servicio | Plan | Costo |
|---------|------|-------|
| Vercel | Free tier | $0/mes |
| football-data.org | Free (12 competiciones, 10 consultas/min) | $0/mes |
| The Odds API | Plan gratis (500 créditos/mes) | $0/mes |
| Gemini (Google AI Studio) | Nivel gratuito (con límites diarios) | $0/mes |
| Claude (opcional) | Pago por uso, requiere saldo | Depende del modelo (ver console.anthropic.com) |
| API-Football (opcional) | Plan gratis solo con temporadas viejas; los planes de pago traen la actual | Ver api-sports.io |

---

## 🛠️ Si algo falla

| Mensaje | Qué significa | Qué hacer |
|---------|---------------|-----------|
| `Falta la variable GEMINI_API_KEY…` | Vercel no tiene la clave | Agrégala en Settings → Environment Variables y haz **Redeploy** |
| `Falta la variable FOOTBALL_DATA_TOKEN…` | Vercel no tiene el token | Igual: agrégalo y haz **Redeploy** |
| `football-data.org 429` | Pasaste de 10 consultas por minuto | Espera un minuto y reintenta |
| `football-data.org 400` o `403` | Token mal copiado, o ese recurso no está en el plan gratis | Revisa que el token esté completo y sin espacios |
| `No encontré "X" en los datos gratuitos…` | Equipo mal escrito o fuera de las 12 competiciones | Prueba el nombre en inglés u oficial; Liga MX y MLS no están cubiertas |
| `Gemini 429` | Se acabó la cuota gratis (por minuto o por día) | Espera un minuto; la cuota diaria se renueva a medianoche (hora de California) |
| `Gemini 400 … API key not valid` o `403` | La clave de Gemini es incorrecta o fue bloqueada | Crea otra en aistudio.google.com/apikey y actualízala en Vercel |
| `Sin cuotas. The Odds API 401…` (en las alertas) | Clave inválida o se acabaron los 500 créditos del mes | Revisa `ODDS_API_KEY`; el análisis sigue funcionando sin cuotas |
| `No hay un partido próximo programado…` | No hay un partido pendiente entre esos dos equipos en las competiciones cubiertas | Es normal: el bot analiza solo la forma reciente |

---

## ⚠️ Aviso

Las apuestas deportivas conllevan riesgo de pérdida económica. Este bot es una herramienta orientativa y no garantiza resultados. Apuesta siempre de forma responsable.
