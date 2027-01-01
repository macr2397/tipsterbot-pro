/* ══════════════════════════════════════════════════════════════════════════════
   LIGAS Y EQUIPOS DEL FORMULARIO  ·  temporada 2026-27
   ──────────────────────────────────────────────────────────────────────────────
   De aquí salen las listas desplegables «Liga / Competición», «Equipo Local» y «Equipo Visitante».

   • Solo están las ligas que los datos gratuitos del servidor sí cubren (pages/api/analyze.js):
     football-data.org (fútbol), BALLDONTLIE (NBA y NFL), la API de la NHL y la API de la MLB.
   • El nombre de cada equipo es EXACTAMENTE lo que se envía al servidor. Por eso van sin «FC», «CF», etc.:
     el servidor los compara con los nombres oficiales de esas APIs y ya los reconoce así.
   • Cada lista va ordenada de la A a la Z.
   • «liga» es lo que se envía como liga; «detalle» solo se muestra en el menú.

   ➜ CADA VERANO (cuando suben y bajan equipos) hay que actualizar las listas de FÚTBOL y cambiar TEMPORADA.
     NBA, NFL, NHL y MLB solo cambian si la liga agrega o muda un equipo.
   ══════════════════════════════════════════════════════════════════════════════ */

export const TEMPORADA = "2026-27";

export const LIGAS = {
  Futbol: [
    {
      // Subieron: Coventry City, Ipswich Town, Hull City · Bajaron: West Ham, Burnley, Wolverhampton
      liga: "Premier League", detalle: "Inglaterra",
      equipos: [
        "Arsenal", "Aston Villa", "Bournemouth", "Brentford", "Brighton", "Chelsea", "Coventry City", "Crystal Palace",
        "Everton", "Fulham", "Hull City", "Ipswich Town", "Leeds United", "Liverpool", "Manchester City",
        "Manchester United", "Newcastle United", "Nottingham Forest", "Sunderland", "Tottenham Hotspur"
      ]
    },
    {
      // Subieron: Racing Santander, Deportivo La Coruña, Málaga · Bajaron: Mallorca, Girona, Oviedo
      liga: "La Liga", detalle: "España",
      equipos: [
        "Alavés", "Athletic Club", "Atlético Madrid", "Barcelona", "Celta Vigo", "Deportivo La Coruña", "Elche",
        "Espanyol", "Getafe", "Levante", "Málaga", "Osasuna", "Racing Santander", "Rayo Vallecano", "Real Betis",
        "Real Madrid", "Real Sociedad", "Sevilla", "Valencia", "Villarreal"
      ]
    },
    {
      // Subieron: Venezia, Frosinone, Monza · Bajaron: Cremonese, Hellas Verona, Pisa
      liga: "Serie A", detalle: "Italia",
      equipos: [
        "AC Milan", "Atalanta", "Bologna", "Cagliari", "Como", "Fiorentina", "Frosinone", "Genoa", "Inter Milan",
        "Juventus", "Lazio", "Lecce", "Monza", "Napoli", "Parma", "Roma", "Sassuolo", "Torino", "Udinese", "Venezia"
      ]
    },
    {
      // Subieron: Schalke 04, Elversberg, Paderborn · Bajaron: Wolfsburg, Heidenheim, St. Pauli
      liga: "Bundesliga", detalle: "Alemania",
      equipos: [
        "Augsburg", "Bayer Leverkusen", "Bayern Munich", "Borussia Dortmund", "Borussia Mönchengladbach",
        "Eintracht Frankfurt", "Elversberg", "Freiburg", "Hamburger SV", "Hoffenheim", "Köln", "Mainz 05",
        "Paderborn", "RB Leipzig", "Schalke 04", "Stuttgart", "Union Berlin", "Werder Bremen"
      ]
    },
    {
      // Subieron: Troyes, Le Mans · Bajaron: Metz, Nantes
      liga: "Ligue 1", detalle: "Francia",
      equipos: [
        "Angers", "Auxerre", "Brest", "Le Havre", "Le Mans", "Lens", "Lille", "Lorient", "Lyon", "Marseille", "Monaco",
        "Nice", "Paris FC", "Paris Saint-Germain", "Rennes", "Strasbourg", "Toulouse", "Troyes"
      ]
    },
    {
      // Los 36 equipos de la fase de liga 2026-27
      liga: "Champions League", detalle: "Europa",
      equipos: [
        "AEK Athens", "Arsenal", "Aston Villa", "Atlético Madrid", "Barcelona", "Bayern Munich", "Bodø/Glimt",
        "Borussia Dortmund", "Club Brugge", "Como", "Fenerbahçe", "Feyenoord", "Galatasaray", "Inter Milan", "LASK",
        "Lens", "Lille", "Liverpool", "Manchester City", "Manchester United", "Napoli", "Paris Saint-Germain", "Porto",
        "PSV Eindhoven", "RB Leipzig", "Real Betis", "Real Madrid", "Roma", "Sabah", "Shakhtar Donetsk",
        "Slavia Praha", "Slovan Bratislava", "Sporting CP", "Stuttgart", "Viking", "Villarreal"
      ]
    },
    {
      // Subieron: Bolton Wanderers, Cardiff City, Lincoln City · Bajaron de la Premier: West Ham, Burnley, Wolverhampton
      liga: "Championship", detalle: "Inglaterra",
      equipos: [
        "Birmingham City", "Blackburn Rovers", "Bolton Wanderers", "Bristol City", "Burnley", "Cardiff City",
        "Charlton Athletic", "Derby County", "Lincoln City", "Middlesbrough", "Millwall", "Norwich City", "Portsmouth",
        "Preston North End", "Queens Park Rangers", "Sheffield United", "Southampton", "Stoke City", "Swansea City",
        "Watford", "West Bromwich Albion", "West Ham United", "Wolverhampton Wanderers", "Wrexham"
      ]
    },
    {
      // Subieron: ADO Den Haag, Cambuur, Willem II · Bajaron: Volendam, NAC Breda, Heracles
      liga: "Eredivisie", detalle: "Países Bajos",
      equipos: [
        "ADO Den Haag", "Ajax", "AZ Alkmaar", "Cambuur", "Excelsior", "Feyenoord", "Fortuna Sittard", "Go Ahead Eagles",
        "Groningen", "Heerenveen", "NEC", "PEC Zwolle", "PSV Eindhoven", "Sparta Rotterdam", "Telstar", "Twente",
        "Utrecht", "Willem II"
      ]
    },
    {
      // Subieron: Marítimo, Académico de Viseu · Bajaron: AVS, Tondela
      liga: "Primeira Liga", detalle: "Portugal",
      equipos: [
        "Académico de Viseu", "Alverca", "Arouca", "Benfica", "Braga", "Casa Pia", "Estoril", "Estrela Amadora",
        "Famalicão", "Gil Vicente", "Marítimo", "Moreirense", "Nacional", "Porto", "Rio Ave", "Santa Clara",
        "Sporting CP", "Vitória SC"
      ]
    },
    // football-data.co.uk (sin plan gratis de football-data.org): sin token ni cuotas. Nombres de sus CSV (temporada 2026-27).,
    {
      liga: "League One", detalle: "Inglaterra",
      equipos: [
        "AFC Wimbledon", "Barnsley", "Blackpool", "Bradford", "Bromley", "Burton", "Cambridge", "Doncaster",
        "Huddersfield", "Leicester", "Leyton Orient", "Luton", "Mansfield", "Milton Keynes Dons", "Notts County",
        "Oxford", "Peterboro", "Plymouth", "Reading", "Sheffield Weds", "Stevenage", "Stockport", "Wigan", "Wycombe"
      ]
    },
    {
      liga: "League Two", detalle: "Inglaterra",
      equipos: [
        "Accrington", "Barnet", "Bristol Rvs", "Cheltenham", "Chesterfield", "Colchester", "Crawley Town", "Crewe",
        "Exeter", "Fleetwood Town", "Gillingham", "Grimsby", "Newport County", "Northampton", "Oldham", "Port Vale",
        "Rochdale", "Rotherham", "Salford", "Shrewsbury", "Swindon", "Tranmere", "Walsall", "York"
      ]
    },
    {
      liga: "National League", detalle: "Inglaterra",
      equipos: [
        "Aldershot", "Altrincham", "Barrow", "Boreham Wood", "Boston Utd", "Carlisle", "Eastleigh", "Forest Green",
        "Fylde", "Gateshead", "Halifax", "Harrogate", "Hartlepool", "Hornchurch", "Kidderminster", "Scunthorpe",
        "Solihull", "Southend", "Sutton", "Tamworth", "Wealdstone", "Woking", "Worthing", "Yeovil"
      ]
    },
    {
      liga: "Scottish Premiership", detalle: "Escocia",
      equipos: [
        "Aberdeen", "Celtic", "Dundee", "Dundee United", "Falkirk", "Hearts", "Hibernian", "Kilmarnock",
        "Motherwell", "Rangers", "St Johnstone", "St Mirren"
      ]
    },
    {
      liga: "Scottish Championship", detalle: "Escocia",
      equipos: [
        "Arbroath", "Ayr", "Dunfermline", "Inverness C", "Livingston", "Morton", "Partick", "Queens Park",
        "Raith Rvs", "Stenhousemuir"
      ]
    },
    {
      liga: "Scottish League One", detalle: "Escocia",
      equipos: [
        "Airdrie Utd", "Alloa", "Cove Rangers", "East Fife", "East Kilbride", "Hamilton", "Montrose", "Peterhead",
        "Queen of Sth", "Ross County"
      ]
    },
    {
      liga: "Scottish League Two", detalle: "Escocia",
      equipos: [
        "Annan Athletic", "Clyde", "Dumbarton", "Edinburgh City", "Elgin", "Forfar", "Kelty Hearts", "Spartans",
        "Stirling", "Stranraer"
      ]
    },
    {
      liga: "2. Bundesliga", detalle: "Alemania",
      equipos: [
        "Bielefeld", "Bochum", "Braunschweig", "Cottbus", "Darmstadt", "Dresden", "Greuther Furth", "Hannover",
        "Heidenheim", "Hertha", "Holstein Kiel", "Kaiserslautern", "Karlsruhe", "Magdeburg", "Nurnberg",
        "Osnabruck", "St Pauli", "Wolfsburg"
      ]
    },
    {
      liga: "Serie B", detalle: "Italia",
      equipos: [
        "Arezzo", "Ascoli", "Avellino", "Benevento", "Carrarese", "Catanzaro", "Cesena", "Cremonese", "Empoli",
        "Juve Stabia", "Mantova", "Modena", "Padova", "Palermo", "Pisa", "Sampdoria", "Sudtirol", "Verona",
        "Vicenza", "Virtus Entella"
      ]
    },
    {
      liga: "Segunda División", detalle: "España",
      equipos: [
        "Albacete", "Almeria", "Andorra", "Burgos", "Cadiz", "Castellon", "Celta B", "Ceuta", "Cordoba", "Eibar",
        "Eldense", "Girona", "Granada", "Las Palmas", "Leganes", "Mallorca", "Oviedo", "Sabadell", "Sociedad B",
        "Sp Gijon", "Tenerife", "Valladolid"
      ]
    },
    {
      liga: "Ligue 2", detalle: "Francia",
      equipos: [
        "Annecy", "Boulogne", "Clermont", "Dijon", "Dunkerque", "Grenoble", "Guingamp", "Laval", "Metz",
        "Montpellier", "Nancy", "Nantes", "Pau FC", "Red Star", "Reims", "Rodez", "Sochaux", "St Etienne"
      ]
    },
    {
      liga: "Jupiler Pro League", detalle: "Bélgica",
      equipos: [
        "Anderlecht", "Antwerp", "Beveren", "Cercle Brugge", "Charleroi", "Club Brugge", "Genk", "Gent", "Kortrijk",
        "Lommel SK", "Mechelen", "Oud-Heverlee Leuven", "RAAL La Louviere", "St Truiden", "St. Gilloise",
        "Standard", "Waregem", "Westerlo"
      ]
    },
    {
      liga: "Süper Lig", detalle: "Turquía",
      equipos: [
        "Alanyaspor", "Amedspor", "Besiktas", "Buyuksehyr", "Corum", "Erzurumspor", "Eyupspor", "Fenerbahce",
        "Galatasaray", "Gaziantep", "Genclerbirligi", "Goztep", "Kasimpasa", "Kocaelispor", "Konyaspor", "Rizespor",
        "Samsunspor", "Trabzonspor"
      ]
    },
    {
      liga: "Super League 1", detalle: "Grecia",
      equipos: [
        "AEK", "Aris", "Asteras Tripolis", "Atromitos", "Iraklis", "Kalamata", "Kifisia", "Levadeiakos",
        "OFI Crete", "Olympiakos", "Panathinaikos", "Panetolikos", "PAOK", "Volos NFC"
      ]
    },
    {
      liga: "Liga Profesional", detalle: "Argentina",
      equipos: [
        "Aldosivi", "Argentinos Jrs", "Atl. Tucuman", "Banfield", "Barracas Central", "Belgrano", "Boca Juniors",
        "Central Cordoba", "Defensa y Justicia", "Dep. Riestra", "Estudiantes L.P.", "Estudiantes Rio Cuarto",
        "Gimnasia L.P.", "Gimnasia Mendoza", "Huracan", "Ind. Rivadavia", "Independiente", "Instituto", "Lanus",
        "Newells Old Boys", "Platense", "Racing Club", "River Plate", "Rosario Central", "San Lorenzo",
        "Sarmiento Junin", "Talleres Cordoba", "Tigre", "Union de Santa Fe", "Velez Sarsfield"
      ]
    },
    {
      liga: "Bundesliga Austria", detalle: "Austria",
      equipos: [
        "A. Lustenau", "Altach", "Austria Vienna", "Grazer AK", "Hartberg", "LASK", "Ried", "Salzburg", "SK Rapid",
        "Sturm Graz", "Tirol", "Wolfsberger AC"
      ]
    },
    {
      liga: "Chinese Super League", detalle: "China",
      equipos: [
        "Beijing Guoan", "Chengdu Rongcheng", "Chongqing Tonglianglong", "Dalian Yingbo", "Henan Songshan Longmen",
        "Liaoning Tieren", "Qingdao Hainiu", "Qingdao West Coast", "Shandong Taishan", "Shanghai Port",
        "Shanghai Shenhua", "Shenzhen Xinpengcheng", "Tianjin Jinmen Tiger", "Wuhan Three Towns", "Yunnan Yukun",
        "Zhejiang Professional"
      ]
    },
    {
      liga: "Premier Division", detalle: "Irlanda",
      equipos: [
        "Bohemians", "Derry City", "Drogheda", "Dundalk", "Galway", "Shamrock Rovers", "Shelbourne", "Sligo Rovers",
        "St. Patricks", "UC Dublin", "Waterford"
      ]
    },
    {
      liga: "J1 League", detalle: "Japón",
      equipos: [
        "Avispa Fukuoka", "Cerezo Osaka", "Chiba", "FC Tokyo", "Gamba Osaka", "Kashima Antlers", "Kashiwa Reysol",
        "Kawasaki Frontale", "Kyoto", "Machida", "Mito", "Nagoya Grampus", "Okayama", "Sanfrecce Hiroshima",
        "Shimizu S-Pulse", "Urawa Reds", "V-Varen Nagasaki", "Verdy", "Vissel Kobe", "Yokohama F. Marinos"
      ]
    },
    {
      liga: "Liga MX", detalle: "México",
      equipos: [
        "Atl. San Luis", "Atlante", "Atlas", "Club America", "Club Leon", "Club Tijuana", "Cruz Azul",
        "Guadalajara Chivas", "Juarez", "Monterrey", "Necaxa", "Pachuca", "Puebla", "Queretaro", "Santos Laguna",
        "Tigres UANL", "Toluca", "UNAM Pumas"
      ]
    },
    {
      liga: "Eliteserien", detalle: "Noruega",
      equipos: [
        "Aalesund", "Bodo/Glimt", "Brann", "Fredrikstad", "HamKam", "KFUM Oslo", "Kristiansund", "Lillestrom",
        "Molde", "Rosenborg", "Sandefjord", "Sarpsborg 08", "Start", "Tromso", "Valerenga", "Viking"
      ]
    },
    {
      liga: "Allsvenskan", detalle: "Suecia",
      equipos: [
        "AIK", "Brommapojkarna", "Degerfors", "Djurgarden", "Elfsborg", "GAIS", "Goteborg", "Hacken", "Halmstad",
        "Hammarby", "Kalmar", "Malmo FF", "Mjallby", "Orgryte", "Sirius", "Vasteras SK"
      ]
    },
    {
      liga: "MLS", detalle: "Estados Unidos",
      equipos: [
        "Atlanta Utd", "Austin FC", "CF Montreal", "Charlotte", "Chicago Fire", "Colorado Rapids", "Columbus Crew",
        "DC United", "FC Cincinnati", "FC Dallas", "Houston Dynamo", "Inter Miami", "Los Angeles FC",
        "Los Angeles Galaxy", "Minnesota United", "Nashville SC", "New England Revolution", "New York City",
        "New York Red Bulls", "Orlando City", "Philadelphia Union", "Portland Timbers", "Real Salt Lake",
        "San Diego FC", "San Jose Earthquakes", "Seattle Sounders", "Sporting Kansas City", "St. Louis City",
        "Toronto FC", "Vancouver Whitecaps"
      ]
    },
    // Brasileirão: football-data.org (necesita FOOTBALL_DATA_TOKEN). Nombres comunes, no los del CSV.,
    {
      liga: "Brasileirão", detalle: "Brasil",
      equipos: [
        "Athletico Paranaense", "Atlético Mineiro", "Bahia", "Botafogo", "Bragantino", "Chapecoense", "Corinthians",
        "Coritiba", "Cruzeiro", "Flamengo", "Fluminense", "Grêmio", "Internacional", "Mirassol", "Palmeiras",
        "Remo", "Santos", "São Paulo", "Vasco da Gama", "Vitória"
      ]
    }
  ],

  Baloncesto: [
    {
      liga: "NBA",
      equipos: [
        "Atlanta Hawks", "Boston Celtics", "Brooklyn Nets", "Charlotte Hornets", "Chicago Bulls", "Cleveland Cavaliers",
        "Dallas Mavericks", "Denver Nuggets", "Detroit Pistons", "Golden State Warriors", "Houston Rockets",
        "Indiana Pacers", "LA Clippers", "Los Angeles Lakers", "Memphis Grizzlies", "Miami Heat", "Milwaukee Bucks",
        "Minnesota Timberwolves", "New Orleans Pelicans", "New York Knicks", "Oklahoma City Thunder", "Orlando Magic",
        "Philadelphia 76ers", "Phoenix Suns", "Portland Trail Blazers", "Sacramento Kings", "San Antonio Spurs",
        "Toronto Raptors", "Utah Jazz", "Washington Wizards"
      ]
    }
  ],

  Beisbol: [
    {
      liga: "MLB",
      equipos: [
        "Arizona Diamondbacks", "Athletics", "Atlanta Braves", "Baltimore Orioles", "Boston Red Sox", "Chicago Cubs",
        "Chicago White Sox", "Cincinnati Reds", "Cleveland Guardians", "Colorado Rockies", "Detroit Tigers",
        "Houston Astros", "Kansas City Royals", "Los Angeles Angels", "Los Angeles Dodgers", "Miami Marlins",
        "Milwaukee Brewers", "Minnesota Twins", "New York Mets", "New York Yankees", "Philadelphia Phillies",
        "Pittsburgh Pirates", "San Diego Padres", "San Francisco Giants", "Seattle Mariners", "St. Louis Cardinals",
        "Tampa Bay Rays", "Texas Rangers", "Toronto Blue Jays", "Washington Nationals"
      ]
    }
  ],

  Hockey: [
    {
      liga: "NHL",
      equipos: [
        "Anaheim Ducks", "Boston Bruins", "Buffalo Sabres", "Calgary Flames", "Carolina Hurricanes", "Chicago Blackhawks",
        "Colorado Avalanche", "Columbus Blue Jackets", "Dallas Stars", "Detroit Red Wings", "Edmonton Oilers",
        "Florida Panthers", "Los Angeles Kings", "Minnesota Wild", "Montréal Canadiens", "Nashville Predators",
        "New Jersey Devils", "New York Islanders", "New York Rangers", "Ottawa Senators", "Philadelphia Flyers",
        "Pittsburgh Penguins", "San Jose Sharks", "Seattle Kraken", "St. Louis Blues", "Tampa Bay Lightning",
        "Toronto Maple Leafs", "Utah Mammoth", "Vancouver Canucks", "Vegas Golden Knights", "Washington Capitals",
        "Winnipeg Jets"
      ]
    }
  ],

  Americano: [
    {
      // Los nombres son los oficiales de BALLDONTLIE (ciudad + apodo). Los 32 equipos, de la A a la Z.
      liga: "NFL",
      equipos: [
        "Arizona Cardinals", "Atlanta Falcons", "Baltimore Ravens", "Buffalo Bills", "Carolina Panthers", "Chicago Bears",
        "Cincinnati Bengals", "Cleveland Browns", "Dallas Cowboys", "Denver Broncos", "Detroit Lions", "Green Bay Packers",
        "Houston Texans", "Indianapolis Colts", "Jacksonville Jaguars", "Kansas City Chiefs", "Las Vegas Raiders",
        "Los Angeles Chargers", "Los Angeles Rams", "Miami Dolphins", "Minnesota Vikings", "New England Patriots",
        "New Orleans Saints", "New York Giants", "New York Jets", "Philadelphia Eagles", "Pittsburgh Steelers",
        "San Francisco 49ers", "Seattle Seahawks", "Tampa Bay Buccaneers", "Tennessee Titans", "Washington Commanders"
      ]
    }
  ]
};

/* Ligas de un deporte (lista vacía si el deporte todavía no tiene). */
export const ligasDe = deporte => LIGAS[deporte] || [];

/* Equipos de una liga de un deporte (ya ordenados). */
export const equiposDe = (deporte, liga) => {
  const l = ligasDe(deporte).find(x => x.liga === liga);
  return l ? l.equipos : [];
};

/* Si el deporte tiene una sola liga (NBA, MLB, NHL, NFL) se elige sola; si tiene varias, hay que elegirla. */
export const ligaUnica = deporte => {
  const todas = ligasDe(deporte);
  return todas.length === 1 ? todas[0].liga : "";
};

/* Cómo se ve la liga en el menú: «Premier League (Inglaterra)». */
export const etiquetaLiga = l => (l.detalle ? l.liga + " (" + l.detalle + ")" : l.liga);
