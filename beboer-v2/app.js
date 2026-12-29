// Beboerapp (beboer-v2) — fase 3: login og hjem.
// Al tekst sættes med textContent / DOM-metoder. Ingen HTML-strenge med data.
// Tid sammenlignes altid med browserens lokale tid. Opdatering via polling (60 sek.).

(function(){
'use strict';

var SUPABASE_URL = 'https://lumxvqhlmokspqnazhso.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bXh2cWhsbW9rc3BxbmF6aHNvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQwMzc3NTMsImV4cCI6MjA5OTYxMzc1M30.WvVrbqZWaY1V-6sC4XwoYDOciBULeCxcnxvB7TlAMno';

var NOEGLE_TOKEN = 'bv2_token';
var NOEGLE_CACHE = 'bv2_cache';
var NOEGLE_KOE = 'bv2_koe';
var NOEGLE_KOSTKOE = 'bv2_kostkoe';
var UGEDAGE = ['Søndag','Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag'];
var UGEDAGE_ORDEN = ['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag'];
var DAGE_KORT = { Mandag:'Man', Tirsdag:'Tir', Onsdag:'Ons', Torsdag:'Tor', Fredag:'Fre', Lørdag:'Lør', Søndag:'Søn' };
var MAANEDER = ['januar','februar','marts','april','maj','juni','juli','august','september','oktober','november','december'];

var sb = null;
try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch(e){ console.error(e); }

var S = {
  token: null, navn: '', tema: 'standard',
  fane: 'hjem',
  modulerFra: {},   // moduler personalet har slået fra for denne beboer ({ noegle: true }). Tom = alt synligt.
  programmer: [], dagsplan: [], vagter: [], skjulte: [], traeninger: [],
  madplan: {}, visMad: false,
  kostRegler: [], kostAfkryds: {},   // kostplan: regler og afkrydsninger ("regelId|YYYY-MM-DD" -> true)
  kostUrls: {}, kostUrlTid: 0,       // signerede billed-URL'er (privat bucket)
  maalData: null, maalSvar: null, maalValgt: null,   // dagens mål, point og præmier (null = findes ikke i databasen endnu)
  kalendere: [], kalValg: 'denne',
  plakater: [], appAkt: [],         // fælles aktiviteter: Canva-plakater og aktiviteter fra personaleappen
  offline: false, indlaest: false, flow: null,
  fejl: '', loginBusy: false
};
var pollTimer = null;

// Moduler personalet kan slå til/fra (nøglerne står i mollebakken-app-v2, BEBOERAPP_MODULER):
// dagsplan, maal, traening, mad, paaarbejde, kalender, statistik, tema. Intet gemt = synligt.
function modulSynlig(noegle){
  return !S.modulerFra[noegle];
}
var rod = document.getElementById('rod');

// ---------- Hjælpere ----------

function lav(tag, klasse, tekst){
  var e = document.createElement(tag);
  if(klasse) e.className = klasse;
  if(tekst != null) e.textContent = tekst;
  return e;
}

// Prøvetilstand: personalets app viser denne app i en ramme (?proeve=1) og sender selv indholdet.
// Her læses og skrives intet på enheden, og ingen beboerfunktion kaldes i databasen.
var erProeve = /[?&]proeve=1(&|$)/.test(window.location.search);
var proeveLager = {};
var proeveData = null;

function lagLaes(noegle){
  if(erProeve) return noegle in proeveLager ? proeveLager[noegle] : null;
  try { return localStorage.getItem(noegle); } catch(e){ return null; }
}
function lagSkriv(noegle, v){
  if(erProeve){ proeveLager[noegle] = v == null ? null : String(v); return; }
  try { if(v == null) localStorage.removeItem(noegle); else localStorage.setItem(noegle, v); } catch(e){ /* ignorer */ }
}

function datoISO(d){
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function datoTekst(d){
  return UGEDAGE[d.getDay()].toLowerCase() + ' den ' + d.getDate() + '. ' + MAANEDER[d.getMonth()];
}

function hilsen(d){
  var t = d.getHours();
  if(t >= 5 && t < 10) return 'God morgen';
  if(t >= 10 && t < 12) return 'God formiddag';
  if(t >= 12 && t < 17) return 'God eftermiddag';
  if(t >= 17 && t < 22) return 'God aften';
  return 'God nat';
}

// "9:30" eller "09:30" -> minutter efter midnat (null hvis ukendt format)
function tidTilMinutter(tid){
  var m = /^(\d{1,2})[:.](\d{2})/.exec(String(tid || '').trim());
  if(!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function tidVisning(tid){
  var min = tidTilMinutter(tid);
  if(min == null) return String(tid || '');
  return String(Math.floor(min / 60)).padStart(2, '0') + ':' + String(min % 60).padStart(2, '0');
}

function svgIkon(stier, bredde, viewBox){
  var ns = 'http://www.w3.org/2000/svg';
  var svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', viewBox || '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', String(bredde || 2));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  stier.forEach(function(d){
    var p = document.createElementNS(ns, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  });
  return svg;
}

var IKONER = {
  hjem: ['M3 11l9-8 9 8', 'M5 10v10h5v-6h4v6h5V10'],
  traening: ['M6 7v10', 'M18 7v10', 'M3 10v4', 'M21 10v4', 'M6 12h12'],
  statistik: ['M5 20V10', 'M12 20V4', 'M19 20v-7'],
  mere: ['M5 12h.01', 'M12 12h.01', 'M19 12h.01'],
  bestik: ['M5 3v5a2 2 0 0 0 4 0V3', 'M7 10v11', 'M17 21V3c-2 1.5-3 4-3 7s1 4 3 4'],
  tilbage: ['M15 5l-7 7 7 7'],
  frem: ['M9 5l7 7-7 7'],
  kalender: ['M4 6h16v14H4z', 'M4 10h16', 'M8 3v4', 'M16 3v4'],
  aktiviteter: ['M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.6 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z'],
  kostplan: ['M12 12m-5 0a5 5 0 1 0 10 0a5 5 0 1 0-10 0', 'M2.5 4v5a1.5 1.5 0 0 0 3 0V4', 'M4 10v10', 'M21 20V4c-1.5 1-2.5 3-2.5 6H21'],
  laas: ['M6 11h12v9H6z', 'M8.5 11V8a3.5 3.5 0 0 1 7 0v3']
};

// ---------- Temaer ----------
// Et tema skifter kun farver (CSS-variabler i app.css), fonte, ikoner og tekster.
// Indholdet er det samme. Alle ikoner er egne simple SVG'er.

var NOEGLE_TEMA_AFVENTER = 'bv2_tema_afventer';

var TEMAER = {
  standard: {
    navn: 'Standard', beskrivelse: 'Lyst og roligt',
    farver: ['#F4F2EE', '#1B1B1F', '#C9F27B'], statuslinje: '#1B1B1F',
    t: {
      dagensTraening: 'Dagens træning',
      start: 'Start træning',
      taeller: function(i, n){ return 'Øvelse ' + i + ' af ' + n; },
      saetFaerdig: 'Sæt færdig',
      pause: 'Hvil',
      faerdig: function(navn){ return 'Flot klaret, ' + navn + '!'; },
      medaljer: 'Medaljer',
      uger: 'Træninger pr. uge'
    },
    medaljer: {
      m10: { ikon: 'medalje' }, m25: { ikon: 'medalje' }, m50: { ikon: 'pokal' }, u3: { ikon: 'flamme' }
    }
  },
  zombie: {
    navn: 'Zombie', beskrivelse: 'Mørkt og spændende',
    farver: ['#0E0F0C', '#8BE04E', '#E5383B'], statuslinje: '#0E0F0C',
    t: {
      dagensTraening: 'Overlev træningen!',
      start: 'Start træning',
      taeller: function(i, n){ return 'Zombiebølge ' + i + '/' + n; },
      saetFaerdig: 'Zombie besejret!',
      pause: 'Gem dig!',
      faerdig: function(navn){ return 'Du overlevede, ' + navn + '!'; },
      medaljer: 'Medaljer',
      uger: 'Træninger pr. uge'
    },
    medaljer: {
      m10: { navn: 'Katana', ikon: 'katana' },
      m25: { navn: 'Kirsebærblomst', ikon: 'blomst' },
      m50: { navn: 'Samurai-hjelm', ikon: 'hjelm' },
      u3:  { navn: 'Torii', ikon: 'torii' }
    }
  },
  bowling: {
    navn: 'Bowling', beskrivelse: 'Kegler og kugler',
    farver: ['#F7EBD3', '#1C2541', '#2EC4B6'], statuslinje: '#1C2541',
    t: {
      dagensTraening: 'Dagens bane',
      start: 'Start træning',
      taeller: function(i, n){ return 'Frame ' + i + ' af ' + n; },
      saetFaerdig: 'Vælt keglerne!',
      pause: 'Hent kuglen',
      faerdig: function(navn){ return 'Perfekt spil, ' + navn + '!'; },
      medaljer: 'Pokaler',
      uger: 'Scorekort',
      strike: 'STRIKE!'
    },
    medaljer: {
      m10: { navn: 'Guldkugle', ikon: 'kugle' },
      m25: { navn: 'Turkey', ikon: 'turkey' },
      m50: { navn: 'Perfect game', ikon: 'stjerne' },
      u3:  { navn: 'Strike-stime', ikon: 'flamme' }
    }
  },
  gamer: {
    navn: 'Gamer', beskrivelse: 'Neon og levels',
    farver: ['#0B0D17', '#39FF88', '#FF3EA5'], statuslinje: '#0B0D17',
    t: {
      dagensTraening: 'Dagens quest',
      start: 'Start træning',
      taeller: function(i, n){ return 'Level ' + i + ' af ' + n; },
      saetFaerdig: 'Level klaret!',
      pause: 'Respawn …',
      faerdig: function(navn){ return 'GG, ' + navn + '!'; },
      medaljer: 'Achievements',
      uger: 'XP pr. uge'
    },
    medaljer: {
      m10: { navn: 'Controller', ikon: 'controller' },
      m25: { navn: 'Power-up', ikon: 'lyn' },
      m50: { navn: 'Legend', ikon: 'krone' },
      u3:  { navn: 'Streak', ikon: 'flamme' }
    }
  },
  natur: {
    navn: 'Natur', beskrivelse: 'Roligt og grønt',
    farver: ['#EEF3EA', '#1F3326', '#5E9E4F'], statuslinje: '#1F3326',
    t: {
      dagensTraening: 'Dagens tur',
      start: 'Start træning',
      taeller: function(i, n){ return 'Trin ' + i + ' af ' + n; },
      saetFaerdig: 'Videre!',
      pause: 'Træk vejret',
      faerdig: function(navn){ return 'Godt gået, ' + navn + '!'; },
      medaljer: 'Fund',
      uger: 'Ture pr. uge'
    },
    medaljer: {
      m10: { navn: 'Blad', ikon: 'blad' },
      m25: { navn: 'Træ', ikon: 'trae' },
      m50: { navn: 'Bjergtop', ikon: 'bjerg' },
      u3:  { navn: 'Solskin', ikon: 'sol' }
    }
  },
  dyr: {
    navn: 'Hunde & katte', beskrivelse: 'Poter og knurhår',
    farver: ['#FFF4E6', '#F2A541', '#E07A8F'], statuslinje: '#3B2A20',
    t: {
      dagensTraening: 'Dagens gåtur',
      start: 'Start træning',
      taeller: function(i, n){ return 'Pote ' + i + ' af ' + n; },
      saetFaerdig: 'Godt klaret!',
      pause: 'Lille lur',
      faerdig: function(navn){ return 'Pote-high-five, ' + navn + '!'; },
      medaljer: 'Godbidder',
      uger: 'Gåture pr. uge'
    },
    medaljer: {
      m10: { navn: 'Pote', ikon: 'pote' },
      m25: { navn: 'Knogle', ikon: 'knogle' },
      m50: { navn: 'Guld-halsbånd', ikon: 'halsbaand' },
      u3:  { navn: 'Garnnøgle', ikon: 'garn' }
    }
  },
  // Hemmeligt tema: åbnes først efter 30 dage i træk på kostplanen
  legende: {
    navn: 'Legende', beskrivelse: 'Mørkt med guld',
    farver: ['#0D0C0A', '#E9C46A', '#F4ECD8'], statuslinje: '#0D0C0A',
    t: {
      dagensTraening: 'Dagens træning',
      start: 'Start træning',
      taeller: function(i, n){ return 'Øvelse ' + i + ' af ' + n; },
      saetFaerdig: 'Sæt færdig',
      pause: 'Hvil',
      faerdig: function(navn){ return 'Flot klaret, ' + navn + '!'; },
      medaljer: 'Medaljer',
      uger: 'Træninger pr. uge'
    },
    medaljer: {
      m10: { ikon: 'medalje' }, m25: { ikon: 'medalje' }, m50: { ikon: 'pokal' }, u3: { ikon: 'flamme' }
    }
  }
};

function tema(){
  return TEMAER[S.tema] || TEMAER.standard;
}

function anvendTema(){
  var navn = TEMAER[S.tema] ? S.tema : 'standard';
  document.documentElement.setAttribute('data-tema', navn);
  var meta = document.querySelector('meta[name="theme-color"]');
  if(meta) meta.setAttribute('content', TEMAER[navn].statuslinje);
}

// ---------- Rolle- og navnehjælp (kopieret fra personaleskaerm-v2, ændres ikke dér) ----------

var ROLLE_TABEL = {
  'Daglig leder': 'Leder', 'Køkkenpersonale': 'Køkken', 'Pedel': 'Pedel',
  'Vågen nattevagt': 'Nattevagt', 'Socialfaglig medarbejder': 'Medarbejder',
  'SSA': 'Medicinvagt', 'Rådighedsvagt': 'Døgnvagt'
};

function visningsRolle(raa, tag){
  if(tag === 'Admin') return 'Kontor';
  return ROLLE_TABEL[raa] || raa;
}

function renspNavn(navn){
  return (navn || '').replace(/^(?:(?:Pedel|Vikar|Nat)[:\s]+)+/i, '').trim();
}

function fornavn(navn){
  var renset = renspNavn(navn);
  return renset.split(' ')[0] || renset;
}

function initial(navn){
  var r = renspNavn(navn);
  return r ? r.charAt(0).toUpperCase() : '?';
}

function skStartAfDag(iso){
  var d = iso.split('-');
  return new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2]));
}

// Samme regel som findSkjulning() i personaleskaerm-v2.
function findSkjulning(skjulte, navn, visteDagISO, nu){
  var visteStart = skStartAfDag(visteDagISO);
  var foer = new Date(visteStart);
  foer.setDate(foer.getDate() - 1);
  var foerISO = datoISO(foer);
  for(var i = 0; i < skjulte.length; i++){
    var s = skjulte[i];
    if(s.navn !== navn) continue;
    if(new Date(s.udloeber) <= nu) continue;
    if(s.dag === visteDagISO) return s;
    if(s.dag === foerISO && nu >= visteStart) return s;
  }
  return null;
}

// Hvem er på arbejde LIGE NU: flet rå rækker (Workfeeds midnatssplit), behold
// vagter hvor start <= nu < slut, fjern skjulte, én post pr. person.
function paaArbejdeNu(raekker, skjulte, nu){
  var grupper = {};
  raekker.forEach(function(r){
    var k = r.navn + '|' + r.rolle;
    if(!grupper[k]) grupper[k] = [];
    grupper[k].push(r);
  });
  var vagter = [];
  Object.keys(grupper).forEach(function(k){
    var liste = grupper[k].slice().sort(function(a, b){ return new Date(a.start) - new Date(b.start); });
    var flettet = [];
    liste.forEach(function(r){
      var sidste = flettet[flettet.length - 1];
      if(sidste && Math.abs(new Date(r.start) - new Date(sidste.slut)) <= 60000){
        if(new Date(r.slut) > new Date(sidste.slut)) sidste.slut = r.slut;
        if(r.tag === 'Admin' || (!sidste.tag && r.tag)) sidste.tag = r.tag;
      } else {
        flettet.push({ navn: r.navn, rolle: r.rolle, start: r.start, slut: r.slut, billede: r.billede, tag: r.tag, dag: r.dag });
      }
    });
    flettet.forEach(function(v){ vagter.push(v); });
  });

  var idag = datoISO(nu);
  var set = {};
  var ud = [];
  vagter.forEach(function(v){
    if(!(new Date(v.start) <= nu && nu < new Date(v.slut))) return;
    if(findSkjulning(skjulte, v.navn, idag, nu)) return;
    var s = new Date(v.start), e = new Date(v.slut);
    var rolle = visningsRolle(v.rolle, v.tag);
    if(rolle === 'Medarbejder' && s.getHours() >= 20 && e.getDate() !== s.getDate()) rolle = 'Nattevagt';
    var noegle = renspNavn(v.navn);
    if(set[noegle]) return;
    set[noegle] = true;
    ud.push({ navn: fornavn(v.navn), fuldNavn: noegle, rolle: rolle, billede: v.billede });
  });
  var prio = { 'Medarbejder': 0, 'Døgnvagt': 0, 'Nattevagt': 1 };
  ud.sort(function(a, b){
    var pa = prio[a.rolle] != null ? prio[a.rolle] : 2;
    var pb = prio[b.rolle] != null ? prio[b.rolle] : 2;
    return pa - pb || a.navn.localeCompare(b.navn, 'da');
  });
  return ud;
}

// ---------- Netværk ----------

async function proeveSvar(navn, args){
  if(!proeveData) return { fejl: 'ingen_forbindelse' };
  if(navn === 'beboer_hent_programmer') return { data: proeveData.programmer };
  if(navn === 'beboer_min_dag') return { data: proeveData.dagsplan };
  if(navn === 'beboer_synlighed') return { data: proeveData.fra };
  if(navn === 'beboer_kost_hent') return { data: { regler: proeveData.kostRegler, afkrydsning: [] } };
  if(navn === 'beboer_maal_hent') return proeveData.maalData ? { data: JSON.parse(JSON.stringify(proeveData.maalData)) } : { fejl: 'fejl' };
  if(navn === 'beboer_madplan' && sb){
    var res = await sb.from('madplan').select('dag,ret').eq('uge_start', args.p_uge_start);
    return res.error ? { fejl: 'fejl' } : { data: res.data };
  }
  return { data: [] };   // alt andet (fx gem) gør ingenting
}

function startProeve(){
  if(window.parent === window) return;
  window.addEventListener('message', function(e){
    if(e.origin !== window.location.origin || e.source !== window.parent) return;
    if(!e.data || e.data.type !== 'beboer-proeve') return;
    var d = e.data.data;
    var nyBeboer = !proeveData || proeveData.navn !== d.navn;
    var nytMaal = nyBeboer || JSON.stringify(proeveData.maalData) !== JSON.stringify(d.maalData);
    var nyVis = !!d.vis && (!proeveData || proeveData.vis !== d.vis);
    if(nyBeboer || proeveData.tema !== d.tema) S.tema = TEMAER[d.tema] ? d.tema : 'standard';
    proeveData = d;
    S.token = 'proeve';
    S.navn = d.navn;
    S.programmer = d.programmer;
    S.dagsplan = d.dagsplan;
    S.kostRegler = d.kostRegler;
    S.kostUrls = d.kostUrls;
    S.modulerFra = {};
    d.fra.forEach(function(k){ S.modulerFra[k] = true; });
    if(nyBeboer){
      proeveLager = {};
      S.fane = 'hjem';
      S.visMad = false;
      S.kostAfkryds = {};
      S.maalSvar = null;
      S.maalValgt = null;
      if(S.flow) stopFlow();
    }
    if(nytMaal){
      skrivMaalKoe([]);
      maalVersion++;
      S.maalData = null;
      if(d.maalData) maalModtaget(JSON.parse(JSON.stringify(d.maalData)));
    }
    // Personalet skiftede fane: vis den side, de retter i
    if(nyVis && !S.flow){ S.fane = d.vis === 'maal' ? 'hjem' : d.vis; S.visMad = false; S.belValg = 'praemier'; S.forrigeFane = 'hjem'; }
    if(nyBeboer) hentAlt();
    if(!S.flow) tegn();
    if(nyVis && !S.flow) window.scrollTo(0, 0);
    if((nyVis || (nytMaal && S.maalSvar)) && d.vis === 'maal' && !S.flow) maalVisKort();
  });
  window.parent.postMessage({ type: 'beboer-proeve-klar' }, window.location.origin);
}

async function rpc(navn, args){
  if(erProeve) return proeveSvar(navn, args);
  if(!sb) return { fejl: 'ingen_forbindelse' };
  try {
    var res = await sb.rpc(navn, args || {});
    if(res.error){
      var msg = res.error.message || '';
      if(res.error.code === '28000' || msg.indexOf('ikke logget ind') >= 0) return { fejl: 'ikke_logget_ind' };
      // supabase-js returnerer netværksfejl som {error} uden kode (ikke som exception)
      if(!res.error.code || res.status === 0 || /fetch|network|load failed/i.test(msg)) return { fejl: 'ingen_forbindelse' };
      return { fejl: 'fejl' };
    }
    return { data: res.data };
  } catch(e){
    return { fejl: 'ingen_forbindelse' };
  }
}

function logUdLokalt(besked){
  lukKalenderStor();
  S.token = null;
  S.navn = '';
  S.programmer = [];
  S.dagsplan = [];
  S.vagter = [];
  S.traeninger = [];
  S.madplan = {};
  S.kalendere = [];
  S.modulerFra = {};
  S.kostRegler = [];
  S.kostAfkryds = {};
  S.kostUrls = {};
  S.kostUrlTid = 0;
  S.maalData = null;
  S.maalSvar = null;
  S.maalValgt = null;
  S.kalValg = 'denne';
  S.visMad = false;
  S.fejl = besked || '';
  lagSkriv(NOEGLE_TOKEN, null);
  lagSkriv(NOEGLE_CACHE, null);
  lagSkriv(NOEGLE_KOE, null);
  lagSkriv(NOEGLE_KOSTKOE, null);
  lagSkriv(NOEGLE_MAALKOE, null);
  lagSkriv(NOEGLE_POINTSET, null);
  lagSkriv(NOEGLE_UDFOERT, null);
  lagSkriv(NOEGLE_TEMA_AFVENTER, null);
  stopFlow();
  stopPoll();
  tegn();
}

async function logind(navn, kode){
  if(S.loginBusy) return;
  S.loginBusy = true;
  S.fejl = '';
  tegn();
  var res = await rpc('beboer_login', { p_navn: navn, p_kode: kode });
  S.loginBusy = false;
  if(res.fejl || !res.data){
    S.fejl = 'Der er ikke forbindelse. Prøv igen om lidt.';
    tegn();
    return;
  }
  var d = res.data;
  if(!d.ok){
    S.fejl = d.fejl === 'laast'
      ? 'Du har prøvet for mange gange. Vent 15 minutter.'
      : 'Navn eller kode er forkert. Prøv igen.';
    tegn();
    return;
  }
  S.token = d.token;
  S.navn = d.navn;
  S.tema = d.tema || 'standard';
  lagSkriv(NOEGLE_TEMA_AFVENTER, null);
  lagSkriv(NOEGLE_TOKEN, d.token);
  S.fane = 'hjem';
  S.indlaest = false;
  tegn();
  hentAlt();
  startPoll();
}

async function logud(){
  if(erProeve) return;
  if(S.token) await rpc('beboer_logud', { p_token: S.token });
  logUdLokalt('');
}

async function hentAlt(){
  if(!S.token) return;
  var nu = new Date();
  var iGaar = new Date(nu); iGaar.setDate(iGaar.getDate() - 1);
  var iMorgen = new Date(nu); iMorgen.setDate(iMorgen.getDate() + 1);

  var madUgeNoegler = madUgerAtHente(nu);
  var maalFoer = maalVersion;

  var svar;
  try {
    svar = await Promise.all([
      rpc('beboer_hent_programmer', { p_token: S.token }),
      rpc('beboer_min_dag', { p_token: S.token }),
      sb.from('personaleskaerm_vagter').select('navn,rolle,start,slut,billede,tag,dag')
        .in('dag', [datoISO(iGaar), datoISO(nu), datoISO(iMorgen)]).order('start'),
      sb.from('skjult_personale').select('navn,dag,udloeber').gt('udloeber', nu.toISOString()),
      rpc('beboer_traeninger', { p_token: S.token }),
      Promise.all(madUgeNoegler.map(function(iso){
        return rpc('beboer_madplan', { p_token: S.token, p_uge_start: iso });
      })),
      sb.from('aktivitet_kalendere').select('maaned,titel,storage_path,hentet_at')
        .in('maaned', kalenderMaaneder(kalNu())).eq('aktiv', true),
      rpc('beboer_synlighed', { p_token: S.token }),
      rpc('beboer_kost_hent', { p_token: S.token }),
      sb.from('aktivitet_plakater').select('titel,dato,storage_path,hentet_at')
        .gte('dato', aktHentPeriode(nu).fra).lte('dato', aktHentPeriode(nu).til).eq('aktiv', true)
        .order('dato').order('titel'),
      sb.from('aktiviteter').select('dag,aktivitet,uge_start,sted,tid')
        .in('uge_start', aktUgeStarter(nu)),
      rpc('beboer_maal_hent', { p_token: S.token })
    ]);
  } catch(e){
    S.offline = true;
    S.indlaest = true;
    if(!S.flow) tegn();
    return;
  }
  if(!S.token) return;

  var prog = svar[0], dag = svar[1];
  if(prog.fejl === 'ikke_logget_ind' || dag.fejl === 'ikke_logget_ind'){
    logUdLokalt('Du er logget ud. Log ind igen.');
    return;
  }
  if(prog.fejl || dag.fejl){
    S.offline = true;
  } else {
    S.offline = false;
    S.programmer = prog.data || [];
    S.dagsplan = dag.data || [];
    // Personale: fejler hentningen, beholdes det senest kendte. Skjulte: fejl => ingen skjules (som skærmen).
    if(!svar[2].error) S.vagter = svar[2].data || [];
    S.skjulte = svar[3].error ? [] : (svar[3].data || []);
    // Statistik: fejler hentningen, beholdes de senest kendte træninger.
    if(!svar[4].fejl) S.traeninger = svar[4].data || [];
    // Madplan: kun de uger vi har brug for. Fejler en uge, beholdes den senest kendte.
    var nyMad = {};
    madUgeNoegler.forEach(function(iso, i){
      var r = svar[5][i];
      if(r && !r.fejl){
        var perDag = {};
        (r.data || []).forEach(function(p){
          if(p && typeof p.dag === 'string' && typeof p.ret === 'string' && p.ret.trim()) perDag[p.dag] = p.ret.trim();
        });
        nyMad[iso] = perDag;
      } else if(S.madplan[iso]){
        nyMad[iso] = S.madplan[iso];
      }
    });
    S.madplan = nyMad;
    // Kalendere: fejler hentningen, beholdes de senest kendte.
    if(!svar[6].error) S.kalendere = svar[6].data || [];
    // Fælles aktiviteter: fejler hentningen, beholdes de senest kendte.
    if(!svar[9].error) S.plakater = svar[9].data || [];
    if(!svar[10].error) S.appAkt = svar[10].data || [];
    // Synlighed: fejler hentningen, beholdes det senest kendte (er intet kendt, vises alt)
    if(!svar[7].fejl && Array.isArray(svar[7].data)){
      var fra = {};
      svar[7].data.forEach(function(k){ if(typeof k === 'string') fra[k] = true; });
      S.modulerFra = fra;
    }
    // Kostplan: fejler hentningen, beholdes det senest kendte
    var kostSvar = svar[8];
    if(kostSvar && !kostSvar.fejl && kostSvar.data && Array.isArray(kostSvar.data.regler)){
      S.kostRegler = kostSvar.data.regler;
      // Mens en afkrydsning er undervejs, beholdes den lokale tilstand (ellers ville den blinke tilbage)
      if(kostIgang === 0) S.kostAfkryds = kostAfkrydsFraServer(kostSvar.data.afkrydsning || []);
    }
    // Mål: fejler hentningen, beholdes det senest kendte. Er der trykket imens, er svaret for gammelt.
    var maalSvar = svar[11];
    if(!maalSvar.fejl && maalSvar.data && Array.isArray(maalSvar.data.maal) && maalFoer === maalVersion) maalModtaget(maalSvar.data);
    gemCache();
  }
  S.indlaest = true;
  // Under en træning tegnes skærmen ikke om (billede og nedtælling må ikke nulstilles)
  if(!S.flow) tegn();
  if(!S.offline){ flushKoe(); sendAfventendeTema(); kostFlushKoe(); maalFlushKoe(); kostHentUrler(); }
}

function gemCache(){
  lagSkriv(NOEGLE_CACHE, JSON.stringify({
    navn: S.navn, tema: S.tema, programmer: S.programmer, dagsplan: S.dagsplan, traeninger: S.traeninger,
    madplan: S.madplan, kalendere: S.kalendere, plakater: S.plakater, appAkt: S.appAkt, modulerFra: S.modulerFra,
    kostRegler: S.kostRegler, kostAfkryds: S.kostAfkryds, maalData: S.maalData
  }));
}

function startPoll(){
  stopPoll();
  pollTimer = setInterval(function(){
    if(document.hidden) return;
    hentAlt();
  }, 60000);
}
function stopPoll(){
  if(pollTimer){ clearInterval(pollTimer); pollTimer = null; }
}

document.addEventListener('visibilitychange', function(){
  if(!document.hidden && S.token) hentAlt();
});

// ---------- Tegning ----------

function tegn(){
  // Bevar fokus og tekst i login-felterne, hvis de findes
  rod.textContent = '';
  if(!S.token){ S.tema = 'standard'; anvendTema(); tegnLogin(); return; }
  anvendTema();
  if(S.flow){ tegnFlow(); return; }
  // En fane eller visning der er slået fra, kan ikke åbnes (heller ikke fra gammel tilstand)
  if(S.fane !== 'hjem' && S.fane !== 'mere' && !faneSynlig(S.fane)) S.fane = 'hjem';
  if(S.visMad && !modulSynlig('mad')) S.visMad = false;
  var side = lav('div', 'side');
  if(S.offline){
    side.appendChild(lav('div', 'offline', 'Ingen forbindelse. Du ser det, der sidst blev hentet.'));
  }
  if(S.visMad) tegnMadUge(side);
  else if(S.fane === 'hjem') tegnHjem(side);
  else if(S.fane === 'dag') tegnDag(side);
  else if(S.fane === 'folk') tegnFolk(side);
  else if(S.fane === 'kalender') tegnKalender(side);
  else if(S.fane === 'aktiviteter'){ S.fane = 'kalender'; tegnKalender(side); }
  else if(S.fane === 'traening') tegnTraening(side);
  else if(S.fane === 'statistik') tegnStatistik(side);
  else if(S.fane === 'kostplan') tegnKostplan(side);
  else if(S.fane === 'belonninger') tegnBelonninger(side);
  else tegnMere(side);
  // Pillen med point øverst til højre (åbner Mine belønninger)
  var topHoved = side.querySelector('.hoved');
  if(topHoved && S.fane !== 'belonninger' && visPille()){
    topHoved.classList.add('medPille');
    topHoved.appendChild(pointPille());
  }
  rod.appendChild(side);
  rod.appendChild(bundmenu());
}

function tegnLogin(){
  var boks = lav('div', 'login');
  boks.appendChild(lav('h1', null, 'Hej!'));
  boks.appendChild(lav('p', null, 'Skriv dit fornavn og din kode på 4 tal.'));

  var form = lav('form');
  form.setAttribute('autocomplete', 'off');

  var navnFelt = lav('label', 'felt');
  navnFelt.appendChild(lav('span', null, 'Fornavn'));
  var navnInput = document.createElement('input');
  navnInput.type = 'text';
  navnInput.id = 'loginNavn';
  navnInput.autocomplete = 'given-name';
  navnInput.autocapitalize = 'words';
  navnInput.required = true;
  navnFelt.appendChild(navnInput);
  form.appendChild(navnFelt);

  var kodeFelt = lav('label', 'felt');
  kodeFelt.appendChild(lav('span', null, 'Kode (4 tal)'));
  var kodeInput = document.createElement('input');
  kodeInput.type = 'password';
  kodeInput.id = 'loginKode';
  kodeInput.className = 'kode';
  kodeInput.inputMode = 'numeric';
  kodeInput.pattern = '[0-9]{4}';
  kodeInput.maxLength = 4;
  kodeInput.autocomplete = 'off';
  kodeInput.required = true;
  kodeFelt.appendChild(kodeInput);
  form.appendChild(kodeFelt);

  if(S.fejl){
    var f = lav('p', 'fejl', S.fejl);
    f.setAttribute('role', 'alert');
    form.appendChild(f);
  }

  var knap = lav('button', 'knap accent', S.loginBusy ? 'Vent lidt …' : 'Gå ind');
  knap.type = 'submit';
  knap.disabled = S.loginBusy;
  form.appendChild(knap);

  form.addEventListener('submit', function(e){
    e.preventDefault();
    logind(navnInput.value.trim(), kodeInput.value.trim());
  });

  boks.appendChild(form);
  rod.appendChild(boks);
  if(!S.loginBusy) navnInput.focus();
}

function bundmenu(){
  var nav = lav('nav', 'bund');
  nav.setAttribute('aria-label', 'Hovedmenu');
  var inder = lav('div', 'inder');
  var antal = 0;
  // Højst 4 faner: Hjem og Mere altid, Træning og Kostplan kun hvis borgeren har dem.
  // Kalender og Statistik ligger under Mere (og fremhæver Mere).
  var aktiv = S.fane;
  if(aktiv === 'aktiviteter') aktiv = S.forrigeFane === 'hjem' ? 'hjem' : 'mere';
  if(aktiv === 'kalender') aktiv = S.kalFra === 'hjem' ? 'hjem' : 'mere';
  if(aktiv === 'statistik') aktiv = 'mere';
  if(aktiv === 'belonninger') aktiv = (S.forrigeFane === 'kalender' || S.forrigeFane === 'aktiviteter' || S.forrigeFane === 'statistik') ? 'mere' : (S.forrigeFane || 'hjem');
  if(aktiv === 'dag' || aktiv === 'folk') aktiv = 'hjem';
  [['hjem', 'Hjem'], ['traening', 'Træning'], ['kostplan', 'Kostplan'], ['mere', 'Mere']].forEach(function(p){
    if(p[0] !== 'hjem' && p[0] !== 'mere' && !faneSynlig(p[0])) return;
    antal++;
    var k = lav('button', aktiv === p[0] ? 'aktiv' : '');
    k.type = 'button';
    if(aktiv === p[0]) k.setAttribute('aria-current', 'page');
    k.appendChild(svgIkon(IKONER[p[0]], p[0] === 'mere' ? 3 : 2));
    k.appendChild(lav('span', null, p[1]));
    k.addEventListener('click', function(){ S.fane = p[0]; S.visMad = false; tegn(); window.scrollTo(0, 0); });
    inder.appendChild(k);
  });
  inder.style.gridTemplateColumns = 'repeat(' + antal + ', 1fr)';
  nav.appendChild(inder);
  return nav;
}

function idagsProgrammer(nu){
  var dag = UGEDAGE[nu.getDay()];
  return S.programmer.filter(function(p){ return (p.dage || []).indexOf(dag) >= 0; });
}

function tegnHjem(side){
  var nu = new Date();

  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Hej ' + S.navn));
  hoved.appendChild(lav('div', 'dato', datoTekst(nu)));
  side.appendChild(hoved);

  if(!S.indlaest){
    side.appendChild(lav('p', 'tom', 'Henter …'));
    return;
  }

  // Ét ad gangen: det beboeren skal nu, står stort øverst. Resten er store knapper.
  var gitter = lav('div', 'hjemGitter');
  var venstre = lav('div', 'hjemStak');
  var hoejre = lav('div', 'hjemStak');
  gitter.appendChild(venstre);
  gitter.appendChild(hoejre);
  side.appendChild(gitter);

  var idagProg = harTraening() ? idagsProgrammer(nu) : [];
  var iDagsplan = tegnNuKort(venstre, hoejre, nu, idagProg);
  // På tablet er der plads til målet ved siden af, så det kan ses uden at rulle
  tegnMaalKort(window.matchMedia('(min-width:700px)').matches ? hoejre : venstre, nu);

  // Dagens træning får sit eget kort, når den ikke allerede kan startes fra det store kort
  if(idagProg.length > 0 && !iDagsplan){
    var tr = lav('section', 'kort traeningKort');
    tr.appendChild(lav('h2', null, tema().t.dagensTraening));
    startKnapper(tr, idagProg);
    venstre.appendChild(tr);
  }

  var genveje = [];
  if(modulSynlig('dagsplan')) genveje.push(['dag', 'ur', 'Min dag', 'Se hele dagen']);
  if(modulSynlig('mad')){
    var dagensRet = (S.madplan[madUger(nu).kal] || {})[UGEDAGE[nu.getDay()]] || '';
    genveje.push(['mad', 'bestik', 'Dagens mad', dagensRet || 'Ikke klar endnu']);
  }
  if(modulSynlig('paaarbejde')){
    var folk = paaArbejdeNu(S.vagter, S.skjulte, nu);
    genveje.push(['folk', 'folk', 'På arbejde', folk.length ? folk.slice(0, 3).map(function(p){ return p.navn; }).join(', ') +
      (folk.length > 3 ? ' + ' + (folk.length - 3) : '') : 'Se hvem']);
  }
  if(modulSynlig('kalender')) genveje.push(['kalender', 'kalender', '104', 'Aktiviteter']);
  if(genveje.length > 0){
    var gv = lav('div', 'genveje');
    genveje.forEach(function(g){
      var k = lav('button', 'genvej');
      k.type = 'button';
      k.appendChild(ikonFelt(g[1]));
      k.appendChild(lav('span', 'genvejNavn', g[2]));
      k.appendChild(lav('span', 'genvejInfo', g[3]));
      k.addEventListener('click', function(){
        if(g[0] === 'mad') S.visMad = true;
        else { S.kalFra = 'hjem'; S.fane = g[0]; }
        tegn();
        window.scrollTo(0, 0);
      });
      gv.appendChild(k);
    });
    hoejre.appendChild(gv);
  }
  if(!hoejre.firstChild) gitter.classList.add('enSpalte');
}

function ikonFelt(ikon, klasse){
  var f = lav('span', 'ikonFelt' + (klasse ? ' ' + klasse : ''));
  f.appendChild(svgIkon(AKT_IKONER[ikon] || IKONER[ikon], 2));
  return f;
}

function startKnapper(boks, programmer){
  programmer.forEach(function(p){
    var antal = (p.ovelser || []).length;
    boks.appendChild(lav('div', 'meta startMeta', p.navn + ' · ' + antal + (antal === 1 ? ' øvelse' : ' øvelser')));
    var start = lav('button', 'knap accent nuKnap', tema().t.start);
    start.type = 'button';
    start.addEventListener('click', function(){ startFlow(p); });
    boks.appendChild(start);
  });
}

// ---------- Min dag: rækker, billeder og "Færdig" ----------

// Billedet vælges ud fra ordene i dagsplanen. Første linje der passer, bruges.
var AKT_ORD = [
  [/træn|styrke|fitness|gymnastik|motion/i, 'traening'],
  [/medicin|pille/i, 'medicin'],
  [/morgenmad|kaffe|\bte\b|formiddagsmad/i, 'kop'],
  [/frokost|madpakke/i, 'sandwich'],
  [/bage|kage|bolle/i, 'kage'],
  [/aftensmad|middag|spis|madlavning|lave mad/i, 'bestik'],
  [/bad\b|brus|vask dig|tandbørst|børste tænder/i, 'bad'],
  [/gå ?tur|gå en tur|spadsere/i, 'gaa'],
  [/bus|kør|tur til|udflugt|arbejde|værksted|dagtilbud/i, 'bus'],
  [/køb|handle|indkøb/i, 'kurv'],
  [/gøre rent|rengøring|støvsug|vasketøj|rydde|tøj/i, 'rent'],
  [/musik|sang|spille/i, 'musik'],
  [/film|tv|fjernsyn|computer/i, 'film'],
  [/sove|seng|hvile|slap af|afslapning|god ?nat/i, 'seng']
];
var AKT_IKONER = {
  kop: ['M5 9h11v6a4 4 0 0 1-4 4H9a4 4 0 0 1-4-4z', 'M16 10h1.5a2.5 2.5 0 0 1 0 5H16', 'M8 3v3', 'M12 3v3'],
  gaa: ['M11.2 4.5a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0-3.6 0', 'M12 8l-1 6 4 3v4', 'M11 14l-3 7', 'M12 8.5l4 3 2.5-.5', 'M12 8.5L8 11v3'],
  sandwich: ['M4 11a8 5 0 0 1 16 0z', 'M3 14h18', 'M5 17h14c0 2-2 3-4 3H9c-2 0-4-1-4-3z'],
  kage: ['M4 20h16', 'M5 20v-7h14v7', 'M5 16c2 2 4-1 7 0s5 1 7 0', 'M12 13V8', 'M12 4.5v.5'],
  film: ['M3 5h18v12H3z', 'M8 21h8', 'M10.5 8.5l4 2.5-4 2.5z'],
  bus: ['M5 4h14v13H5z', 'M5 11h14', 'M8 17v3', 'M16 17v3', 'M8 14h.01', 'M16 14h.01'],
  musik: ['M9 18V5l10-2v13', 'M4 18a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0', 'M14 16a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0'],
  bad: ['M4 12h16v3a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4z', 'M6 12V6a2 2 0 0 1 4 0', 'M7 19v2', 'M17 19v2'],
  kurv: ['M3 9h18l-2 11H5z', 'M8 9l3-6', 'M16 9l-3-6'],
  seng: ['M3 18V6', 'M3 15h18v3', 'M21 15v-2a3 3 0 0 0-3-3h-8v5', 'M5 11.5a1.5 1.5 0 1 0 3 0a1.5 1.5 0 1 0-3 0'],
  rent: ['M19 3l-7 9', 'M8 11l6 5-3 5H4c2-3 2-7 4-10z', 'M8 21l2-4'],
  medicin: ['M10.5 20.5a4.95 4.95 0 0 1-7-7l10-10a4.95 4.95 0 0 1 7 7z', 'M8.5 8.5l7 7'],
  ur: ['M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0', 'M12 7v5l3.5 2'],
  folk: ['M6 8a3 3 0 1 0 6 0a3 3 0 1 0-6 0', 'M3 20c0-4 2.5-6 6-6s6 2 6 6', 'M16 5.5a3 3 0 0 1 0 5.5', 'M18 14.5c2 1 3 3 3 5.5'],
  lyd: ['M4 9v6h4l5 4V5L8 9z', 'M16.5 9a4 4 0 0 1 0 6', 'M19 6.5a8 8 0 0 1 0 11'],
  ja: ['M4 12.5l5.5 5.5L20 7']
};
function aktIkon(tekst){
  for(var i = 0; i < AKT_ORD.length; i++) if(AKT_ORD[i][0].test(tekst || '')) return AKT_ORD[i][1];
  return 'ur';
}

function dagensRaekker(nu){
  var dagNavn = UGEDAGE[nu.getDay()];
  return S.dagsplan
    .filter(function(r){ return r.ugedag === dagNavn; })
    .map(function(r){ return { tid: r.tid, min: tidTilMinutter(r.tid), aktivitet: r.aktivitet || '' }; })
    .sort(function(a, b){
      if(a.min == null) return b.min == null ? 0 : 1;
      if(b.min == null) return -1;
      return a.min - b.min;
    });
}

function nuPlads(raekker, nu){
  var nuMin = nu.getHours() * 60 + nu.getMinutes();
  var plads = -1;
  raekker.forEach(function(r, i){ if(r.min != null && r.min <= nuMin) plads = i; });
  return plads;
}

// "Færdig" huskes kun på denne enhed og kun for i dag. Det sendes ikke til personalet.
var NOEGLE_UDFOERT = 'bv2_udfoert';
function laesUdfoert(nu){
  try {
    var u = JSON.parse(lagLaes(NOEGLE_UDFOERT) || 'null');
    if(u && u.dato === datoISO(nu) && Array.isArray(u.liste)) return u.liste;
  } catch(e){ /* ignorer */ }
  return [];
}
function raekkeNoegle(r){ return (r.tid || '') + '|' + r.aktivitet; }
function saetUdfoert(r, til){
  var nu = new Date();
  var noegle = raekkeNoegle(r);
  var liste = laesUdfoert(nu).filter(function(k){ return k !== noegle; });
  if(til) liste.push(noegle);
  lagSkriv(NOEGLE_UDFOERT, JSON.stringify({ dato: datoISO(nu), liste: liste }));
  tegn();
}

// Det store kort. Returnerer true, hvis træningen kan startes fra kortet.
function tegnNuKort(venstre, hoejre, nu, idagProg){
  var viser = modulSynlig('dagsplan');
  var raekker = viser ? dagensRaekker(nu) : [];
  var nuI = nuPlads(raekker, nu);
  var udfoert = laesUdfoert(nu);
  var i = Math.max(0, nuI);
  while(i < raekker.length && udfoert.indexOf(raekkeNoegle(raekker[i])) >= 0) i++;
  var r = raekker[i] || null;
  var erNu = !!r && i === nuI;
  var harStart = false;

  var kort = lav('section', 'nuKort');
  kort.appendChild(temaSceneMedTing());
  var ind = lav('div', 'nuInd');
  ind.appendChild(ikonFelt(r ? aktIkon(r.aktivitet) : 'hjem', 'stor'));
  if(!r){
    ind.appendChild(lav('h2', 'nuTitel', raekker.length ? 'Du er færdig i dag' : 'Hav en god dag'));
    ind.appendChild(lav('p', 'nuTid', raekker.length ? 'Slap af. Der er ikke mere på planen.' : (viser ? 'Der er ingen planer for i dag.' : '')));
  } else {
    ind.appendChild(lav('p', 'nuTid', (erNu ? 'Nu' : 'Næste') + (r.min != null ? ' · kl. ' + tidVisning(r.tid) : '')));
    ind.appendChild(lav('h2', 'nuTitel', r.aktivitet));
    if(idagProg.length > 0 && aktIkon(r.aktivitet) === 'traening'){
      harStart = true;
      startKnapper(ind, idagProg);
    }
    var rk = lav('div', 'nuKnapper');
    if(erNu){
      var f = lav('button', 'knap ' + (harStart ? 'lys' : 'accent') + ' nuKnap');
      f.type = 'button';
      f.appendChild(svgIkon(AKT_IKONER.ja, 3));
      f.appendChild(lav('span', null, 'Færdig'));
      f.addEventListener('click', function(){ saetUdfoert(r, true); });
      rk.appendChild(f);
    }
    if(window.speechSynthesis) rk.appendChild(lydKnap((erNu ? 'Nu: ' : 'Næste: ') + r.aktivitet + (r.min != null ? '. Klokken ' + tidVisning(r.tid) : '') + '.'));
    if(rk.firstChild) ind.appendChild(rk);
  }
  // Trykkede man forkert, kan det seneste "Færdig" fortrydes
  if(i > 0 && nuI >= 0 && udfoert.indexOf(raekkeNoegle(raekker[i - 1])) >= 0){
    var fo = lav('button', 'kostFortryd', 'Fortryd: ' + raekker[i - 1].aktivitet);
    fo.type = 'button';
    fo.addEventListener('click', function(){ saetUdfoert(raekker[i - 1], false); });
    ind.appendChild(fo);
  }
  kort.appendChild(ind);
  venstre.appendChild(kort);

  var efter = r && raekker[i + 1];
  if(efter){
    var sek = lav('section', 'bagefter');
    sek.appendChild(lav('h2', null, 'Bagefter'));
    sek.appendChild(dagKort(efter, ''));
    hoejre.appendChild(sek);
  }
  return harStart;
}

function dagKort(r, tilstand){
  var k = lav('div', 'kort dagKort' + (tilstand ? ' ' + tilstand : ''));
  k.appendChild(ikonFelt(aktIkon(r.aktivitet)));
  var t = lav('div', 'dagTekst');
  t.appendChild(lav('div', 'dagNavn', r.aktivitet));
  t.appendChild(lav('div', 'dagTid', r.min != null ? 'kl. ' + tidVisning(r.tid) : (r.tid || '')));
  k.appendChild(t);
  if(tilstand === 'nu'){ k.appendChild(lav('span', 'nuMaerke', 'Nu')); k.setAttribute('aria-current', 'true'); }
  return k;
}

// Rund knap med højttaler. Tryk igen for at stoppe.
function lydKnap(tekst){
  var k = lav('button', 'lydKnap');
  k.type = 'button';
  k.setAttribute('aria-label', 'Læs højt');
  k.appendChild(svgIkon(AKT_IKONER.lyd, 2));
  k.addEventListener('click', function(){
    if(taler){ window.speechSynthesis.cancel(); taler = false; return; }
    sigHoejt(tekst, function(){ taler = false; });
  });
  return k;
}

function tegnDag(side){
  var nu = new Date();
  side.appendChild(tilbageKnap('hjem'));
  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Min dag'));
  hoved.appendChild(lav('div', 'dato', datoTekst(nu)));
  side.appendChild(hoved);
  var raekker = dagensRaekker(nu);
  if(raekker.length === 0){
    var tom = lav('div', 'kort');
    tom.appendChild(lav('p', 'tom', 'Der er ingen planer for i dag.'));
    side.appendChild(tom);
    return;
  }
  var nuI = nuPlads(raekker, nu);
  var udfoert = laesUdfoert(nu);
  var liste = lav('div', 'dagKortListe');
  raekker.forEach(function(r, i){
    var faerdig = udfoert.indexOf(raekkeNoegle(r)) >= 0;
    var k = dagKort(r, i === nuI && !faerdig ? 'nu' : (i < nuI || faerdig ? 'forbi' : ''));
    if(faerdig){
      var m = lav('span', 'dagFaerdig');
      m.setAttribute('role', 'img');
      m.setAttribute('aria-label', 'Færdig');
      m.appendChild(svgIkon(AKT_IKONER.ja, 3));
      k.appendChild(m);
    }
    liste.appendChild(k);
  });
  side.appendChild(liste);
}

function tegnFolk(side){
  side.appendChild(tilbageKnap('hjem'));
  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'På arbejde nu'));
  side.appendChild(hoved);
  var folk = paaArbejdeNu(S.vagter, S.skjulte, new Date());
  var paKort = lav('div', 'kort');
  if(folk.length === 0) paKort.appendChild(lav('p', 'tom', 'Ingen oplysninger lige nu.'));
  else {
    var gitter = lav('div', 'personer');
    folk.forEach(function(p){
      var c = lav('div', 'person');
      var foto = lav('div', 'foto');
      if(p.billede){
        var img = document.createElement('img');
        img.alt = '';
        img.referrerPolicy = 'no-referrer';
        img.addEventListener('error', function(){ foto.textContent = initial(p.navn); });
        img.src = p.billede;
        foto.appendChild(img);
      } else {
        foto.textContent = initial(p.navn);
      }
      c.appendChild(foto);
      c.appendChild(lav('div', 'navn', p.navn));
      c.appendChild(lav('div', 'rolle', p.rolle));
      gitter.appendChild(c);
    });
    paKort.appendChild(gitter);
  }
  side.appendChild(paKort);
}

// ---------- Madplan ----------
// Ugen går mandag til søndag i enhedens lokale tid. "kal" er den kalenderuge vi er i
// (dagens ret). "vis" er den uge personalet arbejder i: efter søndag kl. 20 regnes
// næste uge som "denne uge" (samme regel som personaleskærmen og personaleappen).

function madUger(nu){
  var kal = new Date(nu.getFullYear(), nu.getMonth(), nu.getDate());
  kal.setDate(kal.getDate() - ((kal.getDay() + 6) % 7));
  var vis = new Date(kal);
  if(nu.getDay() === 0 && nu.getHours() >= 20) vis.setDate(vis.getDate() + 7);
  return { kal: datoISO(kal), vis: datoISO(vis) };
}

function madUgerAtHente(nu){
  var u = madUger(nu);
  return u.kal === u.vis ? [u.kal] : [u.kal, u.vis];
}

function tegnMadUge(side){
  var nu = new Date();
  var uger = madUger(nu);
  var perDag = S.madplan[uger.vis] || {};

  var tilbage = lav('button', 'knap lys madTilbage');
  tilbage.type = 'button';
  tilbage.appendChild(svgIkon(IKONER.tilbage, 3));
  tilbage.appendChild(lav('span', null, 'Tilbage'));
  tilbage.addEventListener('click', function(){ S.visMad = false; tegn(); window.scrollTo(0, 0); });
  side.appendChild(tilbage);

  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Ugens mad'));
  hoved.appendChild(lav('div', 'dato', 'Uge fra mandag den ' + lokalDato(uger.vis).getDate() + '. ' +
    MAANEDER[lokalDato(uger.vis).getMonth()]));
  side.appendChild(hoved);

  var liste = lav('ul', 'dagsliste');
  UGEDAGE_ORDEN.forEach(function(dag){
    var erIdag = uger.vis === uger.kal && dag === UGEDAGE[nu.getDay()];
    var ret = perDag[dag] || '';
    var li = lav('li', 'dagsrække madRække' + (erIdag ? ' nu' : ''));
    li.appendChild(lav('span', 'tid madDag', dag));
    var tekst = lav('span', 'madRetTekst' + (ret ? '' : ' madTom'), ret || 'Ikke klar endnu');
    if(erIdag){
      tekst.appendChild(lav('span', 'nuMaerke', 'I dag'));
      li.setAttribute('aria-current', 'date');
    }
    li.appendChild(tekst);
    liste.appendChild(li);
  });
  side.appendChild(liste);
}

// ---------- Fælles aktiviteter ----------
// To kilder, samme regel som gangskærmen: har en dag en Canva-plakat, vises
// plakaten. Ellers vises aktiviteten fra personaleappen (tabellen aktiviteter).
// "Ingen fælles aktivitet" er kun et internt navn og vises aldrig.

var AKT_DAGE_FREM = 28;
var AKTIVITET_INGEN = 'Ingen fælles aktivitet';

function lokalDag(nu){ return new Date(nu.getFullYear(), nu.getMonth(), nu.getDate()); }

function aktPeriode(nu){
  var fra = lokalDag(nu);
  var til = new Date(fra); til.setDate(til.getDate() + AKT_DAGE_FREM - 1);
  return { fra: datoISO(fra), til: datoISO(til) };
}

// Plakater hentes for hele den viste kalender (denne og næste måned, inkl. ugerne
// rundt om) og mindst 4 uger frem, så både kalenderen og listen har dem.
function aktHentPeriode(nu){
  var fra = kalUgeStart(nu.getFullYear(), nu.getMonth());
  var naeste = new Date(nu.getFullYear(), nu.getMonth() + 1, 1);
  var slut = kalUgeStart(naeste.getFullYear(), naeste.getMonth());
  slut.setDate(slut.getDate() + 7 * kalAntalUger(naeste.getFullYear(), naeste.getMonth()) - 1);
  var til = aktPeriode(nu).til;
  return { fra: datoISO(fra), til: datoISO(slut) > til ? datoISO(slut) : til };
}

// Mandage (YYYY-MM-DD) for alle uger, perioden rører
function aktUgeStarter(nu){
  var d = lokalDag(nu);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  var til = aktPeriode(nu).til;
  var ud = [];
  while(datoISO(d) <= til){
    ud.push(datoISO(d));
    d.setDate(d.getDate() + 7);
  }
  return ud;
}

function plakatUrl(r){
  return sb.storage.from('aktivitet-billeder').getPublicUrl(r.storage_path).data.publicUrl +
    '?v=' + new Date(r.hentet_at).getTime();
}

// [{ iso, poster: [{titel,url}], tekst: [{titel,tid,sted}] }] sorteret efter dato, kun dage med noget
function aktivitetsDage(nu){
  var per = aktPeriode(nu);
  var dage = {};
  function dag(iso){
    if(!dage[iso]) dage[iso] = { iso: iso, poster: [], tekst: [] };
    return dage[iso];
  }
  S.plakater.forEach(function(r){
    if(!r || typeof r.dato !== 'string' || !r.storage_path) return;
    if(r.dato < per.fra || r.dato > per.til) return;
    dag(r.dato).poster.push({ titel: r.titel || 'Aktivitet', url: plakatUrl(r) });
  });
  S.appAkt.forEach(function(r){
    if(!r || typeof r.uge_start !== 'string' || typeof r.aktivitet !== 'string') return;
    var navn = r.aktivitet.trim();
    if(!navn || navn === AKTIVITET_INGEN) return;
    var idx = UGEDAGE_ORDEN.indexOf(r.dag);
    if(idx < 0) return;
    var d = lokalDato(r.uge_start);
    d.setDate(d.getDate() + idx);
    var iso = datoISO(d);
    if(iso < per.fra || iso > per.til) return;
    dag(iso).tekst.push({ titel: navn, tid: r.tid || '', sted: r.sted || '' });
  });
  return Object.keys(dage).sort().map(function(k){
    var x = dage[k];
    // Plakaten vinder over appens tekst samme dag (som på gangskærmen)
    if(x.poster.length) x.tekst = [];
    return x;
  });
}

function aktDagTekst(iso, nu){
  var idag = datoISO(lokalDag(nu));
  var imorgenD = lokalDag(nu); imorgenD.setDate(imorgenD.getDate() + 1);
  if(iso === idag) return 'I dag';
  if(iso === datoISO(imorgenD)) return 'I morgen';
  var d = lokalDato(iso);
  return UGEDAGE[d.getDay()] + ' den ' + d.getDate() + '. ' + MAANEDER[d.getMonth()];
}

function aktTidSted(t){
  var dele = [];
  if(t.tid) dele.push('Kl. ' + tidVisning(t.tid));
  if(t.sted) dele.push(t.sted);
  return dele.join(' · ');
}

// Liste over kommende aktiviteter (vises under kalenderen)
function tegnAktivitetsListe(side){
  var nu = new Date();
  var sek0 = lav('section', 'sektion aktListe');
  sek0.appendChild(lav('h2', 'aktListeTitel', 'Kommende aktiviteter'));
  side.appendChild(sek0);

  var dage = aktivitetsDage(nu);
  if(!dage.length){
    var tom = lav('div', 'kort kalTom');
    tom.appendChild(lav('p', null, 'Der er ingen aktiviteter de næste 4 uger'));
    side.appendChild(tom);
    return;
  }

  var idag = datoISO(lokalDag(nu));
  dage.forEach(function(d){
    var sek = lav('section', 'sektion aktDag');
    sek.appendChild(lav('h3', d.iso === idag ? 'aktIdag' : null, aktDagTekst(d.iso, nu)));
    d.poster.forEach(function(p){
      var knap = lav('button', 'kalBillede aktPlakat');
      knap.type = 'button';
      knap.setAttribute('aria-label', p.titel + '. Tryk for at se plakaten større.');
      var img = document.createElement('img');
      img.crossOrigin = 'anonymous';
      img.alt = p.titel;
      img.addEventListener('error', function(){
        knap.textContent = '';
        knap.classList.add('aktPlakatFejl');
        knap.appendChild(lav('span', 'aktNavn', p.titel));
      });
      img.src = p.url;
      knap.appendChild(img);
      knap.addEventListener('click', function(){ aabnPlakater([p]); });
      sek.appendChild(knap);
    });
    d.tekst.forEach(function(t){
      var k = lav('div', 'kort aktTekst');
      k.appendChild(lav('div', 'aktNavn', t.titel));
      var ts = aktTidSted(t);
      if(ts) k.appendChild(lav('div', 'meta aktMeta', ts));
      sek.appendChild(k);
    });
    side.appendChild(sek);
  });
}

// ---------- Kalender ----------

// Dags dato i browserens lokale tid.
function kalNu(){
  return new Date();
}

function maanedNoegle(aar, maaned){
  return aar + '-' + String(maaned + 1).padStart(2, '0') + '-01';
}

// [den 1. i denne måned, den 1. i næste måned] som YYYY-MM-DD
function kalenderMaaneder(nu){
  var naeste = new Date(nu.getFullYear(), nu.getMonth() + 1, 1);
  return [maanedNoegle(nu.getFullYear(), nu.getMonth()), maanedNoegle(naeste.getFullYear(), naeste.getMonth())];
}

function stortM(navn){ return navn.charAt(0).toUpperCase() + navn.slice(1); }

function kalenderUrl(r){
  return sb.storage.from('aktivitet-billeder').getPublicUrl(r.storage_path).data.publicUrl +
    '?v=' + new Date(r.hentet_at).getTime();
}

function kalenderRaekke(noegle){
  for(var i = 0; i < S.kalendere.length; i++){
    if(S.kalendere[i] && S.kalendere[i].maaned === noegle) return S.kalendere[i];
  }
  return null;
}

function tegnKalender(side){
  var nu = kalNu();
  var noegler = kalenderMaaneder(nu);
  var naesteDato = new Date(nu.getFullYear(), nu.getMonth() + 1, 1);
  var rDenne = kalenderRaekke(noegler[0]);
  var rNaeste = kalenderRaekke(noegler[1]);
  var valgNaeste = !!(rNaeste && S.kalValg === 'naeste');
  var aar = valgNaeste ? naesteDato.getFullYear() : nu.getFullYear();
  var md = valgNaeste ? naesteDato.getMonth() : nu.getMonth();
  var r = valgNaeste ? rNaeste : rDenne;

  var hoved = lav('header', 'hoved');
  side.appendChild(tilbageKnap(S.kalFra === 'hjem' ? 'hjem' : 'mere'));
  hoved.appendChild(lav('h1', null, stortM(MAANEDER[md]) + ' ' + aar));
  side.appendChild(hoved);

  if(!S.indlaest){
    side.appendChild(lav('p', 'tom', 'Henter …'));
    return;
  }

  if(rNaeste){
    var valg = lav('div', 'kalValg');
    [['denne', nu.getMonth()], ['naeste', naesteDato.getMonth()]].forEach(function(v){
      var aktiv = (v[0] === 'naeste') === valgNaeste;
      var k = lav('button', 'knap ' + (aktiv ? 'accent' : 'lys'), stortM(MAANEDER[v[1]]));
      k.type = 'button';
      k.setAttribute('aria-pressed', aktiv ? 'true' : 'false');
      k.addEventListener('click', function(){ S.kalValg = v[0]; tegn(); });
      valg.appendChild(k);
    });
    side.appendChild(valg);
  }

  if(!r){
    var tom = lav('div', 'kort kalTom');
    tom.appendChild(lav('p', null, 'Kalenderen for ' + MAANEDER[md] + ' kommer snart'));
    side.appendChild(tom);
    tegnAktivitetsListe(side);
    return;
  }

  var url = kalenderUrl(r);
  var titel = r.titel || ('Kalender ' + stortM(MAANEDER[md]) + ' ' + aar);
  var knap = lav('button', 'kalBillede');
  knap.type = 'button';
  knap.setAttribute('aria-label', 'Kalender. Tryk på en dag for at se plakaten, eller et andet sted for at se kalenderen større.');
  var img = document.createElement('img');
  img.crossOrigin = 'anonymous';
  img.alt = titel;
  knap.appendChild(img);
  // Små prikker på de dage, der har en plakat (kun når tabellen kan findes i billedet)
  img.addEventListener('load', function(){
    var gitter = kalGitter(img, url, aar, md);
    if(gitter) kalTegnPrikker(knap, gitter, aar, md);
  });
  img.src = url;
  knap.addEventListener('click', function(e){
    var plakater = kalPlakaterVedTryk(img, url, aar, md, e);
    if(plakater.length) aabnPlakater(plakater);
    else aabnKalenderStor(url, titel, aar, md);
  });
  side.appendChild(knap);
  side.appendChild(lav('p', 'kalHint', 'Tryk på en dag for at se plakaten. Dage med plakat har en prik.'));
  tegnAktivitetsListe(side);
}

// ---------- Tryk på en dag i kalenderen ----------
// Kalenderen er et billede fra Canva. Tabellens linjer findes i billedet (lyse celler,
// tynde mørke streger). Første række er ugedagene, og hver række derefter er en uge,
// der starter mandagen i ugen med den 1. Findes tabellen ikke, virker trykket som før
// (kalenderen åbner større).

var kalGitterCache = {};

function kalUgeStart(aar, md){
  var d = new Date(aar, md, 1);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d;
}

function kalAntalUger(aar, md){
  var start = kalUgeStart(aar, md);
  var sidste = new Date(aar, md + 1, 0);
  return Math.round((lokalDag(sidste) - start) / 86400000 / 7 + 0.5) || 1;
}

function kalGitter(img, url, aar, md){
  var noegle = url + '|' + aar + '-' + md;
  if(kalGitterCache.hasOwnProperty(noegle)) return kalGitterCache[noegle];
  var g = null;
  try { g = kalFindGitter(img, kalAntalUger(aar, md)); } catch(e){ g = null; }
  kalGitterCache[noegle] = g;
  return g;
}

// Finder tabellens linjer. Returnerer { kol: 8 x-værdier, top: uger+1 y-værdier, w, h }
// i billedets egne pixels, eller null.
function kalFindGitter(img, uger){
  var W0 = img.naturalWidth, H0 = img.naturalHeight;
  if(!W0 || !H0) return null;
  // Fuld opløsning (op til 2600 px): tynde, lyse streger forsvinder, hvis billedet skaleres ned
  var sk = Math.min(1, 2600 / W0);
  var w = Math.round(W0 * sk), h = Math.round(H0 * sk);
  var cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  var cx = cv.getContext('2d', { willReadFrequently: true });
  var px;
  try { cx.drawImage(img, 0, 0, w, h); px = cx.getImageData(0, 0, w, h).data; } catch(e){ return null; }
  var lum = new Float32Array(w * h);
  for(var i = 0; i < w * h; i++) lum[i] = 0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2];
  var d = Math.max(2, Math.round(w / 600));
  function L(x, y){ return lum[y * w + x]; }
  // Et pixel er en del af en tynd linje, hvis det er mørkere end begge naboer på tværs, og naboerne er lyse
  function linjeH(x, y){
    if(y - d < 0 || y + d >= h) return false;
    var a = L(x, y - d), b = L(x, y + d), c = L(x, y);
    return a > 140 && b > 140 && c < Math.min(a, b) - 10;
  }
  function linjeV(x, y){
    if(x - d < 0 || x + d >= w) return false;
    var a = L(x - d, y), b = L(x + d, y), c = L(x, y);
    return a > 140 && b > 140 && c < Math.min(a, b) - 10;
  }
  function laengsteLoeb(n, test){
    var bedst = 0, loeb = 0, hul = 0;
    for(var k = 0; k < n; k++){
      if(test(k)){ loeb += 1 + hul; hul = 0; if(loeb > bedst) bedst = loeb; }
      else if(loeb > 0 && hul < 3){ hul++; }
      else { loeb = 0; hul = 0; }
    }
    return bedst;
  }
  function kandidater(antal, laengde, test, minAndel){
    var ud = [];
    for(var q = 0; q < antal; q++){
      if(laengsteLoeb(laengde, function(k){ return test(q, k); }) >= minAndel * laengde) ud.push(q);
    }
    var samlet = [], start = null, forrige = null;
    ud.forEach(function(v){
      if(start === null){ start = v; forrige = v; return; }
      if(v - forrige <= d + 1){ forrige = v; return; }
      samlet.push((start + forrige) / 2); start = v; forrige = v;
    });
    if(start !== null) samlet.push((start + forrige) / 2);
    return samlet;
  }
  var vs = kandidater(w, h, function(x, y){ return linjeV(x, y); }, 0.25);
  var hs = kandidater(h, w, function(y, x){ return linjeH(x, y); }, 0.08);

  // Kolonner: længste kæde af lodrette linjer med samme afstand
  var bedstK = null;
  for(var i0 = 0; i0 < vs.length; i0++){
    for(var i1 = i0 + 1; i1 < vs.length; i1++){
      var s = vs[i1] - vs[i0];
      if(s < w / 14 || s > w / 5) continue;
      var kaede = [vs[i0], vs[i1]], sidst = vs[i1];
      for(var j = i1 + 1; j < vs.length; j++){
        if(Math.abs(vs[j] - sidst - s) <= s * 0.08){ kaede.push(vs[j]); sidst = vs[j]; }
        else if(vs[j] - sidst > s * 1.1) break;
      }
      if(!bedstK || kaede.length > bedstK.length) bedstK = kaede;
    }
  }
  if(!bedstK || bedstK.length < 6) return null;
  var s2 = (bedstK[bedstK.length - 1] - bedstK[0]) / (bedstK.length - 1);
  var kol;
  if(bedstK.length >= 8) kol = bedstK.slice(0, 8);
  else if(bedstK.length === 7) kol = (bedstK[0] - s2 < -s2 * 0.1) ? bedstK.concat([bedstK[6] + s2]) : [bedstK[0] - s2].concat(bedstK);
  else kol = [bedstK[0] - s2].concat(bedstK, [bedstK[5] + s2]);

  // Rækker: ugedags-rækken er lav, uge-rækkerne er høje
  if(hs.length < 2) return null;
  var stor = 0;
  for(var g = 1; g < hs.length; g++) stor = Math.max(stor, hs[g] - hs[g - 1]);
  var hovedSlut = -1;
  for(var k = 0; k < hs.length - 1; k++){
    var foer = k > 0 ? hs[k] - hs[k - 1] : null;
    if(hs[k + 1] - hs[k] >= stor * 0.6 && (foer === null || foer < stor * 0.6)){ hovedSlut = k; break; }
  }
  if(hovedSlut < 0) return null;
  var rh = hs[hovedSlut + 1] - hs[hovedSlut];
  var top = [];
  for(var r = 0; r <= uger; r++){
    var y = hs[hovedSlut + r];
    if(y == null) y = top[r - 1] + rh;
    top.push(y);
  }
  // Sidste uge kan være højere end gættet: lad den gå til billedets bund
  if(hs[hovedSlut + uger] == null) top[uger] = Math.min(h, top[uger - 1] + rh * 1.6);
  return {
    kol: kol.map(function(x){ return x / sk; }),
    top: top.map(function(y){ return y / sk; }),
    w: W0, h: H0
  };
}

// Dato (YYYY-MM-DD) for et punkt i billedets pixels, eller null udenfor tabellen
function kalDatoVed(g, x, y, aar, md){
  if(x < g.kol[0] || x > g.kol[7]) return null;
  if(y < g.top[0] || y > g.top[g.top.length - 1]) return null;
  var kolonne = 6;
  for(var c = 1; c < 8; c++){ if(x < g.kol[c]){ kolonne = c - 1; break; } }
  var raekke = g.top.length - 2;
  for(var r = 1; r < g.top.length; r++){ if(y < g.top[r]){ raekke = r - 1; break; } }
  var d = kalUgeStart(aar, md);
  d.setDate(d.getDate() + raekke * 7 + kolonne);
  return datoISO(d);
}

function plakaterPaa(iso){
  return S.plakater
    .filter(function(r){ return r && r.dato === iso && r.storage_path; })
    .map(function(r){ return { titel: r.titel || 'Aktivitet', url: plakatUrl(r) }; });
}

function kalPlakaterVedTryk(img, url, aar, md, e){
  if(!img.naturalWidth) return [];
  var g = kalGitter(img, url, aar, md);
  if(!g) return [];
  var rekt = img.getBoundingClientRect();
  if(!rekt.width || !rekt.height) return [];
  var x = (e.clientX - rekt.left) / rekt.width * img.naturalWidth;
  var y = (e.clientY - rekt.top) / rekt.height * img.naturalHeight;
  var iso = kalDatoVed(g, x, y, aar, md);
  return iso ? plakaterPaa(iso) : [];
}

function kalTegnPrikker(boks, g, aar, md){
  var gamle = boks.querySelectorAll('.kalPrik');
  for(var i = 0; i < gamle.length; i++) gamle[i].parentNode.removeChild(gamle[i]);
  var start = kalUgeStart(aar, md);
  var uger = g.top.length - 1;
  for(var r = 0; r < uger; r++){
    for(var c = 0; c < 7; c++){
      var d = new Date(start); d.setDate(d.getDate() + r * 7 + c);
      if(d.getMonth() !== md || !plakaterPaa(datoISO(d)).length) continue;
      var prik = lav('span', 'kalPrik');
      prik.setAttribute('aria-hidden', 'true');
      prik.style.left = ((g.kol[c + 1] / g.w) * 100) + '%';
      prik.style.top = ((g.top[r] / g.h) * 100) + '%';
      boks.appendChild(prik);
    }
  }
}

// Plakat-visning: plakaterne vises hele på skærmen (stående), én under den anden
function lukPlakat(){
  var e = document.getElementById('plakatPop');
  if(e) e.parentNode.removeChild(e);
  if(!document.getElementById('kalStor')) document.body.classList.remove('kalAaben');
  document.removeEventListener('keydown', plakatEscape);
}
function plakatEscape(e){ if(e.key === 'Escape') lukPlakat(); }

function aabnPlakater(plakater){
  lukPlakat();
  var lag = lav('div', 'kalStor plakatPop');
  lag.id = 'plakatPop';
  lag.setAttribute('role', 'dialog');
  lag.setAttribute('aria-modal', 'true');
  lag.setAttribute('aria-label', plakater.map(function(p){ return p.titel; }).join(', '));

  var top = lav('div', 'kalStorTop');
  top.appendChild(lav('span', 'kalStorTip', plakater.length === 1 ? plakater[0].titel : plakater.length + ' plakater'));
  var luk = lav('button', 'knap accent kalLuk', 'Luk');
  luk.type = 'button';
  luk.addEventListener('click', lukPlakat);
  top.appendChild(luk);
  lag.appendChild(top);

  var rul = lav('div', 'kalStorRul plakatRul');
  plakater.forEach(function(p){
    var img = document.createElement('img');
    img.crossOrigin = 'anonymous';
    img.alt = p.titel;
    img.src = p.url;
    rul.appendChild(img);
  });
  lag.appendChild(rul);

  document.body.appendChild(lag);
  document.body.classList.add('kalAaben');
  document.addEventListener('keydown', plakatEscape);
  luk.focus();
}

// Fuld skærm ligger uden for #rod, så den ikke forsvinder, når siden tegnes
// om af pollingen. Billedet er dobbelt så bredt som skærmen og kan scrolles
// i begge retninger (virker på iPhone og Android uden særlige gestus).
function lukKalenderStor(){
  lukPlakat();
  var e = document.getElementById('kalStor');
  if(e) e.parentNode.removeChild(e);
  document.body.classList.remove('kalAaben');
  document.removeEventListener('keydown', kalEscape);
}
function kalEscape(e){ if(e.key === 'Escape') lukKalenderStor(); }

function aabnKalenderStor(url, titel, aar, md){
  lukKalenderStor();
  var lag = lav('div', 'kalStor');
  lag.id = 'kalStor';
  lag.setAttribute('role', 'dialog');
  lag.setAttribute('aria-modal', 'true');
  lag.setAttribute('aria-label', titel);

  var top = lav('div', 'kalStorTop');
  top.appendChild(lav('span', 'kalStorTip', 'Drej telefonen for at se den større'));
  var luk = lav('button', 'knap accent kalLuk', 'Luk');
  luk.type = 'button';
  luk.addEventListener('click', lukKalenderStor);
  top.appendChild(luk);
  lag.appendChild(top);

  var rul = lav('div', 'kalStorRul');
  var img = document.createElement('img');
  img.crossOrigin = 'anonymous';
  img.alt = titel;
  // Billedet ligger i en boks, så prikkerne kan placeres oven på det
  var boks = lav('div', 'kalStorBoks');
  boks.appendChild(img);
  if(aar != null){
    img.addEventListener('load', function(){
      var gitter = kalGitter(img, url, aar, md);
      if(gitter) kalTegnPrikker(boks, gitter, aar, md);
    });
    img.addEventListener('click', function(e){
      var plakater = kalPlakaterVedTryk(img, url, aar, md, e);
      if(plakater.length) aabnPlakater(plakater);
    });
  }
  img.src = url;
  rul.appendChild(boks);
  lag.appendChild(rul);

  document.body.appendChild(lag);
  document.body.classList.add('kalAaben');
  document.addEventListener('keydown', kalEscape);
  luk.focus();
}

function tegnTraening(side){
  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Træning'));
  side.appendChild(hoved);

  if(S.programmer.length === 0){
    var tom = lav('div', 'kort');
    tom.appendChild(lav('p', 'tom', 'Du har ikke noget program endnu.'));
    side.appendChild(tom);
    return;
  }
  var idagNavn = UGEDAGE[new Date().getDay()];
  S.programmer.forEach(function(p){
    var k = lav('div', 'kort traeningKort');
    k.appendChild(lav('h3', null, p.navn));
    var chips = lav('div', 'dagechips');
    UGEDAGE_ORDEN.forEach(function(d){
      if((p.dage || []).indexOf(d) < 0) return;
      chips.appendChild(lav('span', 'dagechip' + (d === idagNavn ? ' idag' : ''), DAGE_KORT[d]));
    });
    k.appendChild(chips);
    var ul = lav('ul', 'ovelsesliste');
    (p.ovelser || []).forEach(function(o){
      var li = lav('li');
      li.appendChild(lav('span', null, o.navn));
      li.appendChild(lav('span', null, o.saet + ' × ' + o.gentagelser));
      ul.appendChild(li);
    });
    k.appendChild(ul);
    var go = lav('button', 'knap accent', tema().t.start);
    go.type = 'button';
    go.addEventListener('click', function(){ startFlow(p); });
    k.appendChild(go);
    side.appendChild(k);
  });
}

// ---------- Statistik og medaljer ----------
// En "træning" = en dag + et program med mindst ét færdigt sæt (én række i
// S.traeninger). Uger går fra mandag til søndag i enhedens lokale tid.

var MEDALJER = [
  { id: 'm10',  type: 'total',  graense: 10, titel: '10 træninger', ikon: 'medalje' },
  { id: 'm25',  type: 'total',  graense: 25, titel: '25 træninger', ikon: 'medalje' },
  { id: 'm50',  type: 'total',  graense: 50, titel: '50 træninger', ikon: 'pokal' },
  { id: 'u3',   type: 'streak', graense: 3,  titel: '3 uger i træk', ikon: 'flamme' }
];

function cirkelSti(cx, cy, r){
  return 'M' + (cx - r) + ' ' + cy + 'a' + r + ' ' + r + ' 0 1 0 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0';
}

// En bowling-kegle i et 24 × 24 felt, centreret om cx
function kegleSti(cx){
  return [
    'M' + (cx - 1.4) + ' 8C' + (cx - 3) + ' 12 ' + (cx - 3.2) + ' 15 ' + (cx - 2.4) + ' 19H' + (cx + 2.4) +
      'C' + (cx + 3.2) + ' 15 ' + (cx + 3) + ' 12 ' + (cx + 1.4) + ' 8z',
    cirkelSti(cx, 5, 1.6)
  ];
}

var MEDALJE_STIER = {
  medalje: ['M12 14a5 5 0 1 0 0-10 5 5 0 0 0 0 10z', 'M8.5 13.5L7 21l5-3 5 3-1.5-7.5'],
  pokal:   ['M8 4h8v5a4 4 0 0 1-8 0z', 'M8 6H5v1a3 3 0 0 0 3 3', 'M16 6h3v1a3 3 0 0 1-3 3', 'M12 13v4', 'M8 20h8'],
  flamme:  ['M12 3c1 4 5 5 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 0 2 1 3 2 3 0-3-1-5 1-9z'],
  // Zombie/Japan
  katana:  ['M21 3L9.5 14.5', 'M7.5 12.5l4 4', 'M9.5 14.5L4 20', 'M3 21l1.5-1.5'],
  blomst:  [cirkelSti(12, 7, 2.6), cirkelSti(16.76, 10.45, 2.6), cirkelSti(14.94, 16.05, 2.6),
            cirkelSti(9.06, 16.05, 2.6), cirkelSti(7.24, 10.45, 2.6), cirkelSti(12, 12, 1)],
  hjelm:   ['M5 14a7 7 0 0 1 14 0', 'M3 14h18', 'M4 14l-1 5h18l-1-5', 'M12 7V3', 'M9 5L7 3', 'M15 5l2-2'],
  torii:   ['M3 6h18', 'M5 9.5h14', 'M7 6v14', 'M17 6v14', 'M12 9.5V13'],
  // Bowling
  kugle:   [cirkelSti(12, 12, 8), 'M9 9h.01', 'M13 8h.01', 'M12 12h.01'],
  turkey:  kegleSti(5).concat(kegleSti(12), kegleSti(19)),
  stjerne: ['M12 3l2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7z'],
  diamant: ['M6 4h12l3 5-9 11L3 9z', 'M3 9h18', 'M9 4L7 9l5 11', 'M15 4l2 5-5 11'],
  // Gamer
  controller: ['M7 8h10a4 4 0 0 1 4 4v1a3 3 0 0 1-5.2 2L14.5 14h-5l-1.3 1A3 3 0 0 1 3 13v-1a4 4 0 0 1 4-4z',
               'M8 10.5v3', 'M6.5 12h3', 'M16 11h.01', 'M18 12.5h.01'],
  lyn:     ['M13 3L5 14h6l-1 7 8-11h-6z'],
  krone:   ['M4 18h16', 'M4 18L3 8l5 4 4-7 4 7 5-4-1 10'],
  // Natur
  blad:    ['M5 19C5 10 11 4 20 4c0 9-6 15-15 15z', 'M5 19L14 10'],
  trae:    ['M12 3l5 7h-3l4 6H6l4-6H7z', 'M12 16v5'],
  bjerg:   ['M3 20L9 9l4 7 2.5-3.5L21 20z', 'M7.5 12l1.5 1.5 1.5-1.5'],
  sol:     [cirkelSti(12, 12, 4), 'M12 3v2', 'M12 19v2', 'M3 12h2', 'M19 12h2', 'M5.6 5.6L7 7', 'M17 17l1.4 1.4',
            'M5.6 18.4L7 17', 'M17 7l1.4-1.4'],
  // Hunde & katte
  pote:    [cirkelSti(6, 11, 1.7), cirkelSti(9.5, 6.5, 1.7), cirkelSti(14.5, 6.5, 1.7), cirkelSti(18, 11, 1.7),
            'M12 12.5c-3 0-5.5 3-5.5 5.2 0 1.6 1.4 2.3 3 2.3 1 0 1.6-.4 2.5-.4s1.5.4 2.5.4c1.6 0 3-.7 3-2.3 0-2.2-2.5-5.2-5.5-5.2z'],
  knogle:  [cirkelSti(6.5, 9.5, 2.3), cirkelSti(6.5, 14.5, 2.3), cirkelSti(17.5, 9.5, 2.3), cirkelSti(17.5, 14.5, 2.3),
            'M8.5 10.8h7', 'M8.5 13.2h7'],
  halsbaand: ['M4 8c0 6 3.5 9 8 9s8-3 8-9', 'M4 8c2 1.5 5 2.5 8 2.5S18 9.5 20 8', cirkelSti(12, 19, 2)],
  garn:    [cirkelSti(11, 12, 7), 'M5 9c3 2 8 2 12 0', 'M4.5 13c4 2 9 2 13-1', 'M8 18c1-4 4-10 8-12', 'M17 17c2 0 3 1 4 3']
};

// "2026-10-13" -> lokal dato kl. 12 (undgår sommertids-fejl)
function lokalDato(iso){
  var d = iso.split('-');
  return new Date(Number(d[0]), Number(d[1]) - 1, Number(d[2]), 12, 0, 0);
}

function ugeStart(d){
  var x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));   // mandag
  return x;
}

function plusDage(d, n){
  var x = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 12, 0, 0);
  x.setDate(x.getDate() + n);
  return x;
}

function isoUgenr(d){
  var t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  var dag = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - dag);
  var aarStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t - aarStart) / 86400000 + 1) / 7);
}

function beregnStatistik(nu){
  var dageMedTraening = {};
  var ugeAntal = {};
  var total = 0;
  var maaned = 0;
  (S.traeninger || []).forEach(function(r){
    var d = lokalDato(r.lokal_dato);
    total++;
    dageMedTraening[r.lokal_dato] = true;
    var uge = datoISO(ugeStart(d));
    ugeAntal[uge] = (ugeAntal[uge] || 0) + 1;
    if(d.getFullYear() === nu.getFullYear() && d.getMonth() === nu.getMonth()) maaned++;
  });

  var dennUge = ugeStart(nu);

  // Længste og nuværende stime af uger med mindst én træning
  var ugenoegler = Object.keys(ugeAntal).sort();
  var laengste = 0, run = 0, forrige = null;
  ugenoegler.forEach(function(k){
    var d = lokalDato(k);
    if(forrige && datoISO(plusDage(forrige, 7)) === k) run++; else run = 1;
    if(run > laengste) laengste = run;
    forrige = d;
  });
  // Nuværende stime: tæl bagud fra denne uge (eller sidste uge, hvis denne uge endnu er tom).
  var nuvaerende = 0;
  var tjek = dennUge;
  if(!ugeAntal[datoISO(tjek)]) tjek = plusDage(tjek, -7);
  while(ugeAntal[datoISO(tjek)]){
    nuvaerende++;
    tjek = plusDage(tjek, -7);
  }

  var uger = [];
  for(var i = 4; i >= 0; i--){
    var ws = plusDage(dennUge, -7 * i);
    uger.push({ start: ws, antal: ugeAntal[datoISO(ws)] || 0, nr: isoUgenr(ws), denne: i === 0 });
  }

  var dage = [];
  for(var j = 0; j < 7; j++){
    var dd = plusDage(dennUge, j);
    dage.push({ dato: dd, med: !!dageMedTraening[datoISO(dd)], idag: datoISO(dd) === datoISO(nu) });
  }

  return { total: total, maaned: maaned, nuvaerende: nuvaerende, laengste: laengste, uger: uger, dage: dage };
}

function medaljeVaerdi(m, st){
  return m.type === 'total' ? st.total : st.laengste;
}

function tegnStatistik(side){
  var nu = new Date();
  var st = beregnStatistik(nu);

  var hoved = lav('header', 'hoved');
  side.appendChild(tilbageKnap('mere'));
  hoved.appendChild(lav('h1', null, 'Statistik'));
  side.appendChild(hoved);

  // --- To store tal ---
  var tal = lav('div', 'statTal');
  [[st.maaned, st.maaned === 1 ? 'træning denne måned' : 'træninger denne måned'],
   [st.nuvaerende, st.nuvaerende === 1 ? 'uge i træk' : 'uger i træk']].forEach(function(p){
    var k = lav('div', 'kort statKort');
    k.appendChild(lav('div', 'statStor', String(p[0])));
    k.appendChild(lav('div', 'statLabel', p[1]));
    tal.appendChild(k);
  });
  side.appendChild(tal);

  // --- Denne uge ---
  var uge = lav('section', 'sektion');
  uge.appendChild(lav('h2', null, 'Denne uge'));
  var raekke = lav('div', 'ugeDage');
  st.dage.forEach(function(d){
    var navn = UGEDAGE[d.dato.getDay()];
    var c = lav('div', 'ugeDag' + (d.med ? ' med' : '') + (d.idag ? ' idag' : ''));
    c.setAttribute('aria-label', navn + (d.med ? ': du har trænet' : ': ingen træning'));
    c.appendChild(lav('div', 'ugeDagNavn', DAGE_KORT[navn]));
    c.appendChild(lav('div', 'ugeDagMaerke', d.med ? '✓' : ''));
    raekke.appendChild(c);
  });
  uge.appendChild(raekke);
  side.appendChild(uge);

  // --- Søjlegraf: seneste 5 uger ---
  var graf = lav('section', 'sektion');
  graf.appendChild(lav('h2', null, tema().t.uger));
  var maks = 1;
  st.uger.forEach(function(u){ if(u.antal > maks) maks = u.antal; });
  var gKort = lav('div', 'kort');
  var beskrivelse = 'Træninger pr. uge: ' + st.uger.map(function(u){ return 'uge ' + u.nr + ': ' + u.antal; }).join(', ');
  if(S.tema === 'bowling'){
    // Scorekort: én ramme pr. uge — øverst ugen, i midten træninger, nederst samlet
    var kort = lav('div', 'scorekort');
    kort.setAttribute('role', 'img');
    kort.setAttribute('aria-label', beskrivelse);
    var sum = 0;
    st.uger.forEach(function(u){
      sum += u.antal;
      var ramme = lav('div', 'skRamme' + (u.denne ? ' denne' : ''));
      ramme.appendChild(lav('div', 'skUge', u.denne ? 'Nu' : 'Uge ' + u.nr));
      ramme.appendChild(lav('div', 'skKast', String(u.antal)));
      ramme.appendChild(lav('div', 'skSum', String(sum)));
      kort.appendChild(ramme);
    });
    gKort.appendChild(kort);
    gKort.appendChild(lav('div', 'meta skForklaring', 'Stort tal: træninger i ugen. Lille tal: samlet score.'));
  } else {
    var soejler = lav('div', 'soejler');
    soejler.setAttribute('role', 'img');
    soejler.setAttribute('aria-label', beskrivelse);
    st.uger.forEach(function(u){
      var kol = lav('div', 'soejle' + (u.denne ? ' denne' : ''));
      kol.appendChild(lav('div', 'soejleTal', String(u.antal)));
      var plads = lav('div', 'soejlePlads');
      var bar = lav('div', 'soejleBar');
      bar.style.height = (u.antal === 0 ? 4 : Math.max(8, Math.round(u.antal / maks * 100))) + '%';
      plads.appendChild(bar);
      kol.appendChild(plads);
      kol.appendChild(lav('div', 'soejleLabel', u.denne ? 'Nu' : 'Uge ' + u.nr));
      soejler.appendChild(kol);
    });
    gKort.appendChild(soejler);
  }
  graf.appendChild(gKort);
  side.appendChild(graf);

  // Medaljerne for træning ligger nu samlet på siden Mine belønninger
}

// Træning-delen af Mine belønninger: de eksisterende medaljer (flyttet hertil fra Statistik).
// Træning giver endnu ingen point.
function tegnTraeningBelonning(side){
  var st = beregnStatistik(new Date());
  var rk = lav('div', 'kort kostRaekke');
  rk.appendChild(lav('div', 'statStor', String(st.nuvaerende)));
  rk.appendChild(lav('div', 'statLabel', st.nuvaerende === 1 ? 'uge i træk' : 'uger i træk'));
  if(st.nuvaerende === 0) rk.appendChild(lav('p', 'kostNyStart', st.total > 0 ? 'Ny start i denne uge' : 'Start i denne uge'));
  var naeste = null;
  MEDALJER.forEach(function(m){ if(!naeste && medaljeVaerdi(m, st) < m.graense) naeste = m; });
  var maal = naeste ? naeste.graense : 1;
  var nu = naeste ? Math.min(medaljeVaerdi(naeste, st), maal) : maal;
  var bj = lav('div', 'bjaelke kostBjaelke');
  bj.setAttribute('role', 'progressbar');
  bj.setAttribute('aria-valuemin', '0');
  bj.setAttribute('aria-valuemax', '100');
  bj.setAttribute('aria-valuenow', String(Math.round(nu / maal * 100)));
  bj.setAttribute('aria-label', 'Vej til næste medalje');
  var fyld = lav('div', 'bjaelkeFyld');
  fyld.style.width = Math.round(nu / maal * 100) + '%';
  bj.appendChild(fyld);
  rk.appendChild(bj);
  if(naeste){
    var tm0 = tema().medaljer[naeste.id] || {};
    rk.appendChild(lav('p', 'kostNaeste', 'Næste medalje: ' + (tm0.navn ? tm0.navn + ' (' + naeste.titel + ')' : naeste.titel)));
  } else {
    rk.appendChild(lav('p', 'kostNaeste', 'Alle medaljer er hentet. Godt gået!'));
  }
  side.appendChild(rk);

  var med = lav('section', 'sektion');
  med.appendChild(lav('h2', null, tema().t.medaljer));
  var gitter = lav('div', 'medaljer');
  MEDALJER.forEach(function(m){
    var v = medaljeVaerdi(m, st);
    var optjent = v >= m.graense;
    var tm = tema().medaljer[m.id] || {};
    var k = lav('div', 'medalje' + (optjent ? ' optjent' : ' ikkeOptjent'));
    var ikon = lav('div', 'medaljeIkon');
    ikon.appendChild(svgIkon(MEDALJE_STIER[tm.ikon || m.ikon], 1.8));
    k.appendChild(ikon);
    k.appendChild(lav('div', 'medaljeTitel', tm.navn || m.titel));
    if(tm.navn) k.appendChild(lav('div', 'medaljeKrit', m.titel));
    k.appendChild(lav('div', 'medaljeStatus', optjent ? 'Optjent!' : Math.min(v, m.graense) + ' af ' + m.graense));
    gitter.appendChild(k);
  });
  med.appendChild(gitter);
  side.appendChild(med);
}

function tilbageKnap(fane){
  var t = lav('button', 'knap lys madTilbage');
  t.type = 'button';
  t.appendChild(svgIkon(IKONER.tilbage, 3));
  t.appendChild(lav('span', null, 'Tilbage'));
  t.addEventListener('click', function(){ S.fane = fane; tegn(); window.scrollTo(0, 0); });
  return t;
}

function tegnMere(side){
  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Mere'));
  side.appendChild(hoved);

  // --- Kalender og Statistik (ligger under Mere, så bundmenuen aldrig bliver for tæt) ---
  [['kalender', '104'], ['statistik', 'Statistik']].forEach(function(p){
    if(!faneSynlig(p[0])) return;
    var kn = lav('button', 'knap lys madMereKnap');
    kn.type = 'button';
    kn.appendChild(svgIkon(IKONER[p[0]], 2));
    kn.appendChild(lav('span', null, p[1]));
    kn.addEventListener('click', function(){ S.forrigeFane = 'mere'; S.kalFra = 'mere'; S.fane = p[0]; tegn(); window.scrollTo(0, 0); });
    side.appendChild(kn);
  });

  // --- Ugens mad ---
  if(modulSynlig('mad')){
  var madKnap = lav('button', 'knap lys madMereKnap');
  madKnap.type = 'button';
  madKnap.appendChild(svgIkon(IKONER.bestik, 2));
  madKnap.appendChild(lav('span', null, 'Ugens mad'));
  madKnap.addEventListener('click', function(){ S.visMad = true; tegn(); window.scrollTo(0, 0); });
  side.appendChild(madKnap);
  }

  // --- Tema ---
  if(modulSynlig('tema')){
  var tk = lav('div', 'kort');
  tk.appendChild(lav('h2', 'temaTitel', 'Vælg tema'));
  var gruppe = lav('div', 'temaGruppe');
  gruppe.setAttribute('role', 'radiogroup');
  gruppe.setAttribute('aria-label', 'Tema');
  var temaListe = ['standard', 'zombie', 'bowling', 'gamer', 'natur', 'dyr'];
  // Det hemmelige tema vises (låst) for dem, der har en kostplan
  if(harKostplan() || S.tema === 'legende') temaListe.push('legende');
  var legendeLaast = kostStatistik(new Date()).laengste < KOST_TEMA_DAGE && S.tema !== 'legende';
  temaListe.forEach(function(id){
    var t = TEMAER[id];
    var valgt = S.tema === id;
    var laast = id === 'legende' && legendeLaast;
    var kn = lav('button', 'temaKnap' + (valgt ? ' valgt' : '') + (laast ? ' laast' : ''));
    kn.type = 'button';
    kn.setAttribute('role', 'radio');
    kn.setAttribute('aria-checked', valgt ? 'true' : 'false');
    if(laast){
      kn.setAttribute('aria-disabled', 'true');
      kn.setAttribute('aria-label', 'Hemmeligt tema. Låst, åbnes efter ' + KOST_TEMA_DAGE + ' dage i træk.');
    }
    if(!laast) kn.appendChild(temaScene(id));
    var tekst = lav('span', 'temaTekst');
    tekst.appendChild(lav('span', 'temaNavn', laast ? 'Hemmeligt tema' : t.navn));
    tekst.appendChild(lav('span', 'temaBeskr', laast ? 'Åbnes efter ' + KOST_TEMA_DAGE + ' dage i træk' : t.beskrivelse));
    kn.appendChild(tekst);
    if(valgt) kn.appendChild(lav('span', 'temaValgt', 'Valgt'));
    if(laast) kn.appendChild(svgIkon(IKONER.laas, 2.4));
    kn.addEventListener('click', function(){ if(!laast) vaelgTema(id); });
    gruppe.appendChild(kn);
  });
  tk.appendChild(gruppe);
  side.appendChild(tk);
  }

  var k = lav('div', 'kort');
  k.appendChild(lav('p', null, 'Du er logget ind som ' + S.navn + '.'));
  var ud = lav('button', 'knap lys', 'Log ud');
  ud.type = 'button';
  ud.addEventListener('click', logud);
  k.appendChild(ud);
  side.appendChild(k);
}

function opdaterCacheTema(){
  try {
    var c = JSON.parse(lagLaes(NOEGLE_CACHE) || 'null');
    if(c){ c.tema = S.tema; lagSkriv(NOEGLE_CACHE, JSON.stringify(c)); }
  } catch(e){ /* ignorer */ }
}

// Gemmer valget lokalt med det samme og sender det til serveren. Kan det ikke
// sendes (offline), forsøges igen ved næste hentning.
async function vaelgTema(id){
  if(!TEMAER[id] || S.tema === id) return;
  S.tema = id;
  lagSkriv(NOEGLE_TEMA_AFVENTER, id);
  opdaterCacheTema();
  tegn();
  var res = await rpc('beboer_saet_tema', { p_token: S.token, p_tema: id });
  if(!res.fejl && lagLaes(NOEGLE_TEMA_AFVENTER) === id) lagSkriv(NOEGLE_TEMA_AFVENTER, null);
}

async function sendAfventendeTema(){
  var p = lagLaes(NOEGLE_TEMA_AFVENTER);
  if(!p || !TEMAER[p] || !S.token) return;
  var res = await rpc('beboer_saet_tema', { p_token: S.token, p_tema: p });
  if(!res.fejl && lagLaes(NOEGLE_TEMA_AFVENTER) === p) lagSkriv(NOEGLE_TEMA_AFVENTER, null);
}

// ---------- Træningsflow ----------
// Én øvelse ad gangen. Hvert færdigt sæt gemmes (beboer_log_saet). Kan det ikke
// sendes, ligger det i en lokal kø og forsøges igen, når der er forbindelse.

var flowTimer = null;     // nedtælling i pausen
var frameTimer = null;    // skifter mellem øvelsens to billeder
var wakeLock = null;
var taler = false;

function stopFlowTimere(){
  if(flowTimer){ clearInterval(flowTimer); flowTimer = null; }
  if(frameTimer){ clearInterval(frameTimer); frameTimer = null; }
  if(taler && window.speechSynthesis){
    try { window.speechSynthesis.cancel(); } catch(e){ /* ignorer */ }
  }
  taler = false;
}

function holdSkaermVaagen(){
  try {
    if(navigator.wakeLock && navigator.wakeLock.request){
      navigator.wakeLock.request('screen').then(function(l){ wakeLock = l; }).catch(function(){ /* ignorer */ });
    }
  } catch(e){ /* ignorer */ }
}

function slipSkaermLaas(){
  try { if(wakeLock){ wakeLock.release(); wakeLock = null; } } catch(e){ /* ignorer */ }
}

function stopFlow(){
  stopFlowTimere();
  slipSkaermLaas();
  S.flow = null;
}

function startFlow(program){
  if(!program || !program.ovelser || program.ovelser.length === 0) return;
  stopFlow();
  S.flow = { program: program, ex: 0, saet: 1, fase: 'oevelse', udfoert: 0, pauseSlut: 0, pauseTotal: 0, naeste: null, stopper: false, optaget: false };
  holdSkaermVaagen();
  tegn();
  window.scrollTo(0, 0);
}

// ---- Kø til sæt der ikke kunne sendes ----

var koeBusy = false;

function laesKoe(){
  try { return JSON.parse(lagLaes(NOEGLE_KOE) || '[]') || []; } catch(e){ return []; }
}
function skrivKoe(k){
  lagSkriv(NOEGLE_KOE, k.length > 0 ? JSON.stringify(k) : null);
}

// 'ok' | 'koe' (prøv igen senere) | 'fejl' (afvist af serveren)
async function sendSaet(post){
  var res = await rpc('beboer_log_saet', {
    p_token: S.token, p_program_id: post.program_id, p_ovelse_id: post.ovelse_id,
    p_saet_nr: post.saet_nr, p_lokal_dato: post.lokal_dato
  });
  if(res.fejl === 'ingen_forbindelse' || res.fejl === 'ikke_logget_ind') return 'koe';
  if(res.fejl) return 'fejl';
  return 'ok';
}

async function gemSaet(post){
  var r = await sendSaet(post);
  if(r === 'ok') return;
  post.forsog = (post.forsog || 0) + (r === 'fejl' ? 1 : 0);
  if(post.forsog >= 3) return;   // serveren afviser det gang på gang — opgiv
  var k = laesKoe();
  k.push(post);
  skrivKoe(k);
}

async function flushKoe(){
  if(koeBusy || !S.token) return;
  var k = laesKoe();
  if(k.length === 0) return;
  koeBusy = true;
  try {
    for(var i = 0; i < k.length; i++){
      var foer = JSON.stringify(k[i]);
      var r = await sendSaet(k[i]);
      if(r === 'koe') continue;
      // Ret kun denne ene post i den nyeste kø, så sæt der er kommet til imens ikke overskrives
      var nu = laesKoe();
      var plads = nu.findIndex(function(p){ return JSON.stringify(p) === foer; });
      if(plads < 0) continue;
      if(r === 'fejl' && (nu[plads].forsog || 0) + 1 < 3) nu[plads].forsog = (nu[plads].forsog || 0) + 1;
      else nu.splice(plads, 1);
      skrivKoe(nu);
    }
  } finally {
    koeBusy = false;
  }
}

// ---- Tegning ----

function samletSaet(program){
  return (program.ovelser || []).reduce(function(sum, o){ return sum + o.saet; }, 0);
}

function flowTop(side){
  var F = S.flow;
  var n = F.program.ovelser.length;
  var top = lav('div', 'flowTop');
  var rk = lav('div', 'flowRække');
  rk.appendChild(lav('div', 'flowTaeller', tema().t.taeller(F.ex + 1, n)));
  var stop = lav('button', 'stopKnap', 'Stop');
  stop.type = 'button';
  stop.addEventListener('click', function(){ F.stopper = true; tegn(); });
  rk.appendChild(stop);
  top.appendChild(rk);

  var total = samletSaet(F.program);
  var pct = total > 0 ? Math.round(F.udfoert / total * 100) : 0;
  var bj = lav('div', 'bjaelke');
  bj.setAttribute('role', 'progressbar');
  bj.setAttribute('aria-valuemin', '0');
  bj.setAttribute('aria-valuemax', '100');
  bj.setAttribute('aria-valuenow', String(pct));
  bj.setAttribute('aria-label', 'Fremskridt');
  var fyld = lav('div', 'bjaelkeFyld');
  fyld.style.width = pct + '%';
  bj.appendChild(fyld);
  top.appendChild(bj);
  side.appendChild(top);
}

// Fuld URL (billede uploadet af personalet) bruges direkte. En relativ sti
// (de oprindelige øvelsesbilleder i repoet) får ../ foran.
function ovelseBilledeUrl(sti){
  if(!sti) return null;
  return /^https?:\/\//i.test(sti) ? sti : '../' + sti;
}

function visPladsholder(boks){
  boks.textContent = '';
  boks.classList.add('udenBillede');
  boks.appendChild(svgIkon(IKONER.traening, 1.6));
}

function oevelseBillede(ov){
  var boks = lav('div', 'flowBillede');
  var kilder = [];
  if(ov.gif_sti) kilder.push(ovelseBilledeUrl(ov.gif_sti));
  else {
    if(ov.billede_sti) kilder.push(ovelseBilledeUrl(ov.billede_sti));
    if(ov.billede2_sti) kilder.push(ovelseBilledeUrl(ov.billede2_sti));
  }
  if(kilder.length === 0){
    visPladsholder(boks);
    return boks;
  }
  var img = document.createElement('img');
  img.alt = ov.navn;
  // Billeder fra et andet domæne hentes med CORS, så service workeren kan gemme dem til offline brug
  if(/^https?:\/\//i.test(kilder[0])) img.crossOrigin = 'anonymous';
  // Kan billedet ikke hentes (offline første gang, slettet fil), vises pladsholderen i stedet
  img.addEventListener('error', function(){
    if(frameTimer){ clearInterval(frameTimer); frameTimer = null; }
    visPladsholder(boks);
  });
  img.src = kilder[0];
  boks.appendChild(img);
  var reduceret = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if(kilder.length > 1 && !reduceret){
    var i = 0;
    frameTimer = setInterval(function(){
      i = (i + 1) % kilder.length;
      img.src = kilder[i];
    }, 1200);
  }
  return boks;
}

function saetTekst(ov){
  return ov.saet + (ov.saet === 1 ? ' sæt' : ' sæt') + ' × ' + ov.gentagelser + (ov.gentagelser === 1 ? ' gentagelse' : ' gentagelser');
}

function laesHoejt(tekst, knap){
  if(!window.speechSynthesis) return;
  if(taler){
    window.speechSynthesis.cancel();
    taler = false;
    knap.textContent = 'Læs højt';
    return;
  }
  knap.textContent = 'Stop oplæsning';
  sigHoejt(tekst, function(){ taler = false; knap.textContent = 'Læs højt'; });
}

function sigHoejt(tekst, slut){
  var u = new SpeechSynthesisUtterance(tekst);
  u.lang = 'da-DK';
  u.rate = 0.9;
  var stemmer = window.speechSynthesis.getVoices() || [];
  for(var i = 0; i < stemmer.length; i++){
    if(stemmer[i].lang && stemmer[i].lang.toLowerCase().indexOf('da') === 0){ u.voice = stemmer[i]; break; }
  }
  u.onend = slut;
  u.onerror = slut;
  taler = true;
  window.speechSynthesis.speak(u);
}

function tegnFlow(){
  stopFlowTimere();
  var F = S.flow;
  var side = lav('div', 'flow side');
  if(F.stopper) tegnFlowStop(side);
  else if(F.fase === 'faerdig') tegnFlowFaerdig(side);
  else if(F.fase === 'pause') tegnFlowPause(side);
  else tegnFlowOevelse(side);
  rod.appendChild(side);
}

function tegnFlowOevelse(side){
  var F = S.flow;
  var ov = F.program.ovelser[F.ex];
  flowTop(side);
  side.appendChild(oevelseBillede(ov));
  side.appendChild(lav('h1', 'flowTitel', ov.navn));
  side.appendChild(lav('div', 'flowMaal', saetTekst(ov)));
  side.appendChild(lav('div', 'flowSaetTekst', 'Sæt ' + F.saet + ' af ' + ov.saet));

  var cirkler = lav('div', 'saetCirkler');
  cirkler.setAttribute('aria-hidden', 'true');
  for(var i = 1; i <= ov.saet; i++){
    var c = lav('span', 'saetCirkel' + (i < F.saet ? ' faerdig' : (i === F.saet ? ' nu' : '')));
    if(i < F.saet) c.textContent = '✓';
    cirkler.appendChild(c);
  }
  side.appendChild(cirkler);

  // Bowling: gentagelserne vises som kegler (højst 10), der vælter, når sættet er færdigt
  if(S.tema === 'bowling'){
    var antalKegler = Math.max(1, Math.min(ov.gentagelser, 10));
    var kegler = lav('div', 'kegler');
    kegler.setAttribute('aria-hidden', 'true');
    for(var k = 0; k < antalKegler; k++){
      var kegle = lav('span', 'kegle');
      kegle.style.setProperty('--i', String(k));
      kegle.appendChild(svgIkon(kegleSti(12), 1.2, '8 2.5 8 17.5'));
      kegler.appendChild(kegle);
    }
    side.appendChild(kegler);
    var strike = lav('div', 'strike', tema().t.strike);
    strike.hidden = true;
    strike.setAttribute('role', 'status');
    side.appendChild(strike);
  }

  if(ov.beskrivelse) side.appendChild(lav('p', 'flowBeskr', ov.beskrivelse));

  if(window.speechSynthesis){
    var hoej = lav('button', 'knap lys', 'Læs højt');
    hoej.type = 'button';
    var tekst = ov.navn + '. ' + saetTekst(ov) + '. ' + (ov.beskrivelse || '');
    hoej.addEventListener('click', function(){ laesHoejt(tekst, hoej); });
    side.appendChild(hoej);
  }

  var faerdig = lav('button', 'knap accent flowStor', tema().t.saetFaerdig);
  faerdig.type = 'button';
  faerdig.addEventListener('click', saetFaerdig);
  side.appendChild(faerdig);
}

function saetFaerdig(){
  var F = S.flow;
  if(!F || F.optaget) return;
  if(S.tema === 'bowling' && F.fase === 'oevelse'){
    // Keglerne vælter og "STRIKE!" vises et kort øjeblik, så registreres sættet
    F.optaget = true;
    var rk = document.querySelector('.kegler');
    if(rk) rk.classList.add('vaelt');
    var st = document.querySelector('.strike');
    if(st) st.hidden = false;
    var reduceret = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(registrerSaet, reduceret ? 400 : 1100);
    return;
  }
  registrerSaet();
}

function registrerSaet(){
  var F = S.flow;
  if(!F || F.fase !== 'oevelse') return;
  F.optaget = true;
  var ov = F.program.ovelser[F.ex];
  gemSaet({
    program_id: F.program.id, ovelse_id: ov.ovelse_id, saet_nr: F.saet,
    lokal_dato: datoISO(new Date())   // enhedens lokale dato
  });
  F.udfoert++;

  var sidsteSaet = F.saet >= ov.saet;
  var sidsteOevelse = F.ex >= F.program.ovelser.length - 1;
  if(sidsteSaet && sidsteOevelse){
    F.fase = 'faerdig';
  } else {
    F.naeste = sidsteSaet ? { ex: F.ex + 1, saet: 1 } : { ex: F.ex, saet: F.saet + 1 };
    var pause = ov.pause_sek || 0;
    if(pause > 0){
      F.fase = 'pause';
      F.pauseTotal = pause;
      F.pauseSlut = Date.now() + pause * 1000;
    } else {
      F.ex = F.naeste.ex;
      F.saet = F.naeste.saet;
      F.fase = 'oevelse';
    }
  }
  F.optaget = false;
  tegn();
  window.scrollTo(0, 0);
}

function afslutPause(){
  var F = S.flow;
  if(!F || F.fase !== 'pause') return;
  F.ex = F.naeste.ex;
  F.saet = F.naeste.saet;
  F.fase = 'oevelse';
  try { if(navigator.vibrate) navigator.vibrate(200); } catch(e){ /* ignorer */ }
  tegn();
  window.scrollTo(0, 0);
}

function tegnFlowPause(side){
  var F = S.flow;
  var nu = F.program.ovelser[F.naeste.ex];
  flowTop(side);
  side.appendChild(lav('h1', 'flowTitel', tema().t.pause));
  var tal = lav('div', 'pauseTal', String(Math.max(0, Math.ceil((F.pauseSlut - Date.now()) / 1000))));
  tal.setAttribute('role', 'timer');
  tal.setAttribute('aria-live', 'off');
  side.appendChild(tal);
  side.appendChild(lav('div', 'flowMaal', 'sekunder'));

  var naeste = lav('div', 'kort');
  naeste.appendChild(lav('div', 'meta', F.naeste.ex !== F.ex ? 'Næste øvelse' : 'Næste sæt'));
  naeste.appendChild(lav('div', 'flowNaeste', nu.navn + ' – sæt ' + F.naeste.saet + ' af ' + nu.saet));
  side.appendChild(naeste);

  var spring = lav('button', 'knap lys', 'Spring over');
  spring.type = 'button';
  spring.addEventListener('click', afslutPause);
  side.appendChild(spring);

  flowTimer = setInterval(function(){
    var rest = Math.ceil((F.pauseSlut - Date.now()) / 1000);
    if(rest <= 0){ afslutPause(); return; }
    tal.textContent = String(rest);
  }, 250);
}

function tegnFlowFaerdig(side){
  var F = S.flow;
  var ud = lav('div', 'flowFaerdig');
  ud.appendChild(temaScene(S.tema));
  ud.appendChild(lav('h1', 'flowTitel', tema().t.faerdig(S.navn)));
  ud.appendChild(lav('p', 'flowBeskr', 'Du er færdig med ' + F.program.navn + '.'));
  var n = F.program.ovelser.length;
  var kort = lav('div', 'kort');
  kort.appendChild(lav('div', 'flowMaal', n + (n === 1 ? ' øvelse' : ' øvelser') + ' · ' + F.udfoert + (F.udfoert === 1 ? ' sæt' : ' sæt')));
  ud.appendChild(kort);
  var hjem = lav('button', 'knap accent flowStor', 'Tilbage til forsiden');
  hjem.type = 'button';
  hjem.addEventListener('click', function(){
    stopFlow();
    S.fane = 'hjem';
    tegn();
    window.scrollTo(0, 0);
    hentAlt();
  });
  ud.appendChild(hjem);
  side.appendChild(ud);
}

function tegnFlowStop(side){
  var F = S.flow;
  side.appendChild(lav('h1', 'flowTitel', 'Vil du stoppe?'));
  side.appendChild(lav('p', 'flowBeskr', 'Det du har lavet, er gemt.'));
  var fortsaet = lav('button', 'knap accent flowStor', 'Fortsæt træningen');
  fortsaet.type = 'button';
  fortsaet.addEventListener('click', function(){ F.stopper = false; tegn(); });
  side.appendChild(fortsaet);
  var stop = lav('button', 'knap lys', 'Ja, stop');
  stop.type = 'button';
  stop.style.marginTop = '14px';
  stop.addEventListener('click', function(){
    stopFlow();
    S.fane = 'hjem';
    tegn();
    window.scrollTo(0, 0);
    hentAlt();
  });
  side.appendChild(stop);
}

// ---------- Kostplan og medaljer ----------
// Regler og afkrydsninger hentes med beboer_kost_hent (kun beboerens egne, udledt af token).
// Dage i træk og medaljer GEMMES ikke: de regnes ud her fra afkrydsningerne. Point kommer fra mål
// (se nedenfor); måltider giver kun flueben. Findes mål ikke i databasen endnu, regnes point som før.
// Dage regnes i enhedens lokale tid. Ingen straf: point og medaljer mistes aldrig.

var KOST_PUNKT_MAALTID = 10;     // point for hvert måltid, der er markeret som fulgt
var KOST_PUNKT_HELDAG = 5;       // ekstra point, når alle dagens måltider er markeret
var KOST_TEMA_DAGE = 30;         // dage i træk der åbner det hemmelige tema
var KOST_MEDALJER = [
  { id: 'bronze',  navn: 'Bronze',  dage: 3,  ikon: 'medalje' },
  { id: 'soelv',   navn: 'Sølv',    dage: 7,  ikon: 'medalje' },
  { id: 'guld',    navn: 'Guld',    dage: 14, ikon: 'pokal' },
  { id: 'diamant', navn: 'Diamant', dage: 30, ikon: 'diamant' }
];
var kostIgang = 0;      // antal afkrydsninger der er undervejs til serveren
var kostKoeBusy = false;

function harKostplan(){
  return modulSynlig('kostplan') && S.kostRegler.length > 0;
}

// Fanerne Kostplan og Medaljer vises kun, hvis beboeren har en kostplan (og modulet ikke er slået fra)
function faneSynlig(f){
  if(f === 'kostplan') return harKostplan();
  if(f === 'traening') return modulSynlig('traening') && S.programmer.length > 0;
  if(f === 'belonninger') return visPille();
  if(f === 'dag') return modulSynlig('dagsplan');
  if(f === 'folk') return modulSynlig('paaarbejde');
  // Aktiviteter hører til samme modul som Kalender (personalet slår dem til/fra sammen)
  if(f === 'aktiviteter') return modulSynlig('kalender');
  return modulSynlig(f);
}

function harTraening(){
  return modulSynlig('traening') && S.programmer.length > 0;
}

// Pillen vises, når borgeren har mål, kostplan eller træning
function visPille(){
  return harMaal() || harKostplan() || harTraening();
}

function pointPille(){
  var point = pointNu();
  var k = lav('button', 'pointPille');
  k.type = 'button';
  k.setAttribute('aria-label', 'Dine point: ' + point + '. Åbn Mine belønninger.');
  k.appendChild(svgIkon(MEDALJE_STIER.stjerne, 2));
  k.appendChild(lav('span', 'pointTal', String(point)));
  k.addEventListener('click', function(){
    S.forrigeFane = S.fane;
    S.visMad = false;
    S.fane = 'belonninger';
    tegn();
    window.scrollTo(0, 0);
  });
  return k;
}

function kostAfkrydsFraServer(liste){
  var m = {};
  liste.forEach(function(a){
    if(a && typeof a.regel_id === 'string' && typeof a.dato === 'string') m[a.regel_id + '|' + a.dato] = true;
  });
  // Afkrydsninger der endnu ikke nåede serveren (offline) lægges oven på
  laesKostKoe().forEach(function(p){
    var k = p.regel_id + '|' + p.dato;
    if(p.fulgt) m[k] = true; else delete m[k];
  });
  return m;
}

// Samme regel som _kost_gaelder i databasen (en regel har en liste af ugedage eller en dato)
function kostGaelder(r, iso){
  if(r.gyldig_fra > iso) return false;
  if(r.gyldig_til && iso >= r.gyldig_til) return false;
  if(r.hvornaar_type === 'dato') return r.dato === iso;
  return (r.ugedage || []).indexOf(UGEDAGE[lokalDato(iso).getDay()]) >= 0;
}

function kostDagRegler(iso){
  return S.kostRegler.filter(function(r){ return kostGaelder(r, iso); }).sort(function(a, b){
    return (a.maaltid.sortering || 0) - (b.maaltid.sortering || 0);
  });
}

function kostFulgt(regelId, iso){
  return !!S.kostAfkryds[regelId + '|' + iso];
}

// Point, dage i træk (nu og længste) ud fra afkrydsningerne.
// En dag uden regler tæller ikke og bryder ikke rækken. I dag brydes rækken aldrig,
// så længe dagen ikke er slut.
function kostStatistik(nu){
  var idag = datoISO(nu);
  var noegler = Object.keys(S.kostAfkryds);
  var foerste = null;
  noegler.forEach(function(k){
    var d = k.split('|')[1];
    if(!foerste || d < foerste) foerste = d;
  });
  var raekke = 0, laengste = 0, helDage = 0;
  if(foerste){
    var d = lokalDato(foerste);
    var slut = lokalDato(idag);
    while(d <= slut){
      var iso = datoISO(d);
      var regler = kostDagRegler(iso);
      if(regler.length > 0){
        var antal = 0;
        regler.forEach(function(r){ if(kostFulgt(r.id, iso)) antal++; });
        if(antal === regler.length){
          raekke++;
          helDage++;
          if(raekke > laengste) laengste = raekke;
        } else if(iso !== idag){
          raekke = 0;
        }
      }
      d = plusDage(d, 1);
    }
  }
  return {
    punkter: noegler.length * KOST_PUNKT_MAALTID + helDage * KOST_PUNKT_HELDAG,
    raekke: raekke, laengste: laengste, harHistorik: !!foerste && foerste < idag
  };
}

function laesKostKoe(){
  try { return JSON.parse(lagLaes(NOEGLE_KOSTKOE) || '[]') || []; } catch(e){ return []; }
}
function skrivKostKoe(k){
  lagSkriv(NOEGLE_KOSTKOE, k.length > 0 ? JSON.stringify(k) : null);
}

// 'ok' | 'koe' (prøv igen senere) | 'fejl' (afvist af serveren)
async function kostSendPost(p){
  var res = await rpc('beboer_kost_afkryds', {
    p_token: S.token, p_regel_id: p.regel_id, p_dato: p.dato, p_fulgt: p.fulgt
  });
  if(res.fejl === 'ingen_forbindelse' || res.fejl === 'ikke_logget_ind') return 'koe';
  if(res.fejl) return 'fejl';
  return 'ok';
}

async function kostFlushKoe(){
  if(kostKoeBusy || !S.token) return;
  var k = laesKostKoe();
  if(k.length === 0) return;
  kostKoeBusy = true;
  try {
    for(var i = 0; i < k.length; i++){
      var foer = JSON.stringify(k[i]);
      var erDenne = function(p){ return JSON.stringify(p) === foer; };
      if(!laesKostKoe().some(erDenne)) continue;   // afløst af en nyere afkrydsning
      var r = await kostSendPost(k[i]);
      // Fjern kun denne ene post, så afkrydsninger der er kommet til imens ikke overskrives
      if(r !== 'koe') skrivKostKoe(laesKostKoe().filter(function(p){ return !erDenne(p); }));
    }
  } finally {
    kostKoeBusy = false;
  }
}

async function kostMarker(r, iso, fulgt){
  var nok = r.id + '|' + iso;
  if(fulgt) S.kostAfkryds[nok] = true; else delete S.kostAfkryds[nok];
  gemCache();
  tegn();
  var post = { regel_id: r.id, dato: iso, fulgt: fulgt };
  kostIgang++;
  var res = await kostSendPost(post);
  kostIgang--;
  // En ældre afkrydsning i køen for samme regel og dag må ikke blive sendt bagefter
  if(res !== 'fejl'){
    var k = laesKostKoe().filter(function(p){ return !(p.regel_id === post.regel_id && p.dato === post.dato); });
    if(res === 'koe') k.push(post);
    skrivKostKoe(k);
  } else if(res === 'fejl'){
    hentAlt();   // serveren afviste det: hent det rigtige billede
  }
}

// ---- Billeder (privat bucket, signerede URL'er via edge-funktionen) ----

function kostAlleStier(){
  var s = {};
  S.kostRegler.forEach(function(r){
    if(r.gyldig_til) return;
    if(r.maaltid && r.maaltid.billede_sti) s[r.maaltid.billede_sti] = true;
    (r.punkter || []).forEach(function(p){ if(p.billede_sti) s[p.billede_sti] = true; });
  });
  if(S.maalData) S.maalData.maal.concat(S.maalData.praemier).forEach(function(x){ if(x.billede_sti) s[x.billede_sti] = true; });
  return Object.keys(s);
}

var kostUrlBusy = false;
async function kostHentUrler(){
  if(kostUrlBusy || !S.token || erProeve) return;
  var alle = kostAlleStier();
  var gammel = Date.now() - S.kostUrlTid > 50 * 60 * 1000;
  var mangler = gammel ? alle : alle.filter(function(s){ return !S.kostUrls[s]; });
  if(mangler.length === 0) return;
  kostUrlBusy = true;
  try {
    var svar = await sb.functions.invoke('kost-billede', {
      body: { action: 'hent', rolle: 'beboer', token: S.token, stier: mangler.slice(0, 80) }
    });
    if(!svar.error && svar.data && svar.data.urls){
      Object.keys(svar.data.urls).forEach(function(s){ S.kostUrls[s] = svar.data.urls[s]; });
      S.kostUrlTid = Date.now();
      if(!S.flow && (S.fane === 'kostplan' || harMaal())) tegn();
    }
  } catch(e){ /* offline: ikon vises i stedet */ }
  kostUrlBusy = false;
}

// Måltid/punkt: eget billede hvis der er et (og det kan hentes), ellers ikon
function kostSymbolEl(ikon, sti, str, klasse){
  var boks = lav('span', 'kostSymbol ' + (klasse || ''));
  boks.style.width = str + 'px';
  boks.style.height = str + 'px';
  var visIkon = function(){
    boks.textContent = '';
    boks.appendChild(kostIkon(ikon || 'aftensmad', Math.round(str * 0.62), 1.8));
  };
  if(sti && S.kostUrls[sti]){
    var img = document.createElement('img');
    img.alt = '';
    img.addEventListener('error', function(){ S.kostUrlTid = 0; visIkon(); });
    img.src = S.kostUrls[sti];
    boks.appendChild(img);
  } else {
    visIkon();
  }
  return boks;
}

// ---- Fanen Kostplan ----

function kostPunktTekst(r){
  return (r.punkter || []).map(function(p){ return p.navn + (p.maengde ? ' (' + p.maengde + ')' : ''); }).join(', ');
}

function kostMaaltidKort(r, iso){
  var fulgt = kostFulgt(r.id, iso);
  var k = lav('div', 'kort kostKort' + (fulgt ? ' fulgt' : ''));
  var b = tegningForMaaltid(r);
  k.appendChild(billedFelt(b.ikon, b.sti, '', r.maaltid.ikon || 'aftensmad'));
  k.appendChild(lav('p', 'kostType', r.maaltid.navn));
  k.appendChild(lav('h2', null, b.navn));

  // Er der kun én ting uden mængde, står den allerede i overskriften
  var ul = lav('ul', 'kostPunkter');
  var flere = r.punkter.length > 1 || (r.punkter[0] && r.punkter[0].maengde);
  (flere ? r.punkter : []).forEach(function(p){
    var li = lav('li', 'kostPunkt');
    var ikon = tegningFindes(p.ikon) ? p.ikon : (p.ikon || p.billede_sti ? p.ikon : tegningGaet(p.navn));
    if(ikon || p.billede_sti) li.appendChild(billedFelt(ikon, p.billede_sti, 'mini'));
    var tekst = lav('span', 'kostPunktTekst');
    tekst.appendChild(lav('span', 'kostPunktNavn', p.navn));
    if(p.maengde) tekst.appendChild(lav('span', 'kostMaengde', p.maengde));
    li.appendChild(tekst);
    ul.appendChild(li);
  });
  k.appendChild(ul);

  if(!fulgt){
    var knap = lav('button', 'knap accent kostFulgtKnap', 'Jeg har spist');
    knap.type = 'button';
    knap.addEventListener('click', function(){ kostMarker(r, iso, true); });
    k.appendChild(knap);
  } else {
    var maerke = lav('div', 'kostFulgtMaerke');
    maerke.appendChild(lav('span', 'kostFlueben', '✓'));
    maerke.appendChild(lav('span', null, 'Spist'));
    k.appendChild(maerke);
    var fortryd = lav('button', 'kostFortryd', 'Fortryd');
    fortryd.type = 'button';
    fortryd.addEventListener('click', function(){ kostMarker(r, iso, false); });
    k.appendChild(fortryd);
  }
  return k;
}

function kostDagNavn(iso, nu){
  var d = lokalDato(iso);
  var diff = Math.round((d - lokalDato(datoISO(nu))) / 86400000);
  if(diff === 1) return 'I morgen';
  return UGEDAGE[d.getDay()] + ' ' + d.getDate() + '. ' + MAANEDER[d.getMonth()].slice(0, 3) + '.';
}

// Resten af ugen: ugedagsregler til og med søndag. Regler med en bestemt dato vises også,
// når datoen ligger inden for de næste 7 dage. Regler for alle dage samles på én linje.
function kostRestenAfUgen(nu, sektion){
  var idag = lokalDato(datoISO(nu));
  var soendag = plusDage(ugeStart(nu), 6);
  var rader = [];
  var alleDage = S.kostRegler.filter(function(r){
    return !r.gyldig_til && r.hvornaar_type === 'ugedag' && (r.ugedage || []).length === 7;
  }).sort(function(a, b){ return (a.maaltid.sortering || 0) - (b.maaltid.sortering || 0); });
  for(var i = 1; i <= 7; i++){
    var d = plusDage(idag, i);
    var iso = datoISO(d);
    var iUgen = d <= soendag;
    var regler = kostDagRegler(iso).filter(function(r){
      if(r.hvornaar_type === 'dato') return true;
      return iUgen && (r.ugedage || []).length < 7;
    });
    if(regler.length > 0) rader.push({ iso: iso, regler: regler });
  }
  var kort = lav('div', 'kort kostUge');
  if(alleDage.length > 0){
    var hd = lav('div', 'kostUgeRække');
    hd.appendChild(lav('span', 'kostUgeDag', 'Alle dage'));
    hd.appendChild(lav('span', 'kostUgeTekst', alleDage.map(function(r){ return r.maaltid.navn; }).join(', ')));
    kort.appendChild(hd);
  }
  rader.forEach(function(rd){
    rd.regler.forEach(function(r, i){
      var rk = lav('div', 'kostUgeRække');
      rk.appendChild(lav('span', 'kostUgeDag', i === 0 ? kostDagNavn(rd.iso, nu) : ''));
      var t = lav('span', 'kostUgeTekst');
      t.appendChild(lav('strong', null, r.maaltid.navn));
      var pt = kostPunktTekst(r);
      if(pt) t.appendChild(lav('span', 'kostUgePunkter', pt));
      rk.appendChild(t);
      kort.appendChild(rk);
    });
  });
  if(alleDage.length === 0 && rader.length === 0){
    kort.appendChild(lav('p', 'tom', 'Der er ikke mere på planen denne uge.'));
  }
  sektion.appendChild(kort);
}

// Fanen Kostplan: kun dagens måltider. Point og medaljer ligger under Mine belønninger.
function tegnKostplan(side){
  var nu = new Date();
  var iso = datoISO(nu);

  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Kostplan'));
  hoved.appendChild(lav('div', 'dato', datoTekst(nu)));
  side.appendChild(hoved);

  if(!S.indlaest){
    side.appendChild(lav('p', 'tom', 'Henter …'));
    return;
  }

  var regler = kostDagRegler(iso);
  if(regler.length === 0){
    var tom = lav('div', 'kort');
    tom.appendChild(lav('p', 'tom kostIngen', 'Ingen kostplan i dag'));
    side.appendChild(tom);
  } else {
    regler.forEach(function(r){ side.appendChild(kostMaaltidKort(r, iso)); });
    var antalFulgt = regler.filter(function(r){ return kostFulgt(r.id, iso); }).length;
    if(antalFulgt === regler.length){
      // Måltider giver kun flueben. Uden mål i databasen regnes point stadig som før.
      var pt = S.maalData ? '' : ' +' + (regler.length * KOST_PUNKT_MAALTID + KOST_PUNKT_HELDAG) + ' point';
      var flot = lav('div', 'kostFlot');
      flot.setAttribute('role', 'status');
      flot.appendChild(lav('span', 'kostFlotStjerne', '★'));
      flot.appendChild(lav('span', null, 'Flot! Hele dagen fulgt.' + pt));
      side.appendChild(flot);
    }
  }

  // Resten af ugen: skjult bag en tekstknap
  var uge = lav('section', 'sektion kostUgeSektion');
  var knap = lav('button', 'kostUgeKnap', S.kostUgeAaben ? 'Skjul resten af ugen' : 'Se resten af ugen');
  knap.type = 'button';
  knap.setAttribute('aria-expanded', S.kostUgeAaben ? 'true' : 'false');
  knap.addEventListener('click', function(){ S.kostUgeAaben = !S.kostUgeAaben; tegn(); });
  uge.appendChild(knap);
  if(S.kostUgeAaben) kostRestenAfUgen(nu, uge);
  side.appendChild(uge);
}

// ---- Fanen Medaljer ----

// Siden Mine belønninger: vælger Præmier / Kostplan / Træning (skjules, hvis borgeren kun har én del)
function tegnBelonninger(side){
  side.appendChild(tilbageKnap(S.forrigeFane && S.forrigeFane !== 'belonninger' ? S.forrigeFane : 'hjem'));
  var hoved = lav('header', 'hoved');
  hoved.appendChild(lav('h1', null, 'Mine belønninger'));
  side.appendChild(hoved);

  var dele = [];
  if(harMaal()) dele.push(['praemier', 'Præmier']);
  if(harKostplan()) dele.push(['kost', 'Kostplan']);
  if(harTraening()) dele.push(['traening', 'Træning']);
  if(dele.length === 0) return;
  if(!dele.some(function(v){ return v[0] === S.belValg; })) S.belValg = dele[0][0];

  if(dele.length > 1){
    var valg = lav('div', 'kalValg' + (dele.length > 2 ? ' tre' : ''));
    valg.setAttribute('role', 'group');
    valg.setAttribute('aria-label', 'Vælg del');
    dele.forEach(function(v){
      var aktiv = S.belValg === v[0];
      var k = lav('button', 'knap ' + (aktiv ? 'accent' : 'lys'), v[1]);
      k.type = 'button';
      k.setAttribute('aria-pressed', aktiv ? 'true' : 'false');
      k.addEventListener('click', function(){ S.belValg = v[0]; tegn(); });
      valg.appendChild(k);
    });
    side.appendChild(valg);
  }
  if(!S.indlaest){ side.appendChild(lav('p', 'tom', 'Henter …')); return; }
  if(S.belValg === 'praemier') tegnPraemier(side);
  else if(S.belValg === 'traening') tegnTraeningBelonning(side); else tegnKostBelonning(side);
}

function tegnKostBelonning(side){
  var nu = new Date();
  var st = kostStatistik(nu);

  // Næste medalje: den første, der aldrig er hentet. Der tælles ned fra den nuværende række.
  var naeste = null;
  KOST_MEDALJER.forEach(function(m){ if(!naeste && st.laengste < m.dage) naeste = m; });

  var rk = lav('div', 'kort kostRaekke');
  rk.appendChild(lav('div', 'statStor', String(st.raekke)));
  rk.appendChild(lav('div', 'statLabel', st.raekke === 1 ? 'dag i træk' : 'dage i træk'));
  if(st.raekke === 0){
    rk.appendChild(lav('p', 'kostNyStart', st.harHistorik ? 'Ny start i dag' : 'Start i dag'));
  }
  var maal = naeste ? naeste.dage : KOST_MEDALJER[KOST_MEDALJER.length - 1].dage;
  var pct = Math.max(0, Math.min(100, Math.round(st.raekke / maal * 100)));
  var bj = lav('div', 'bjaelke kostBjaelke');
  bj.setAttribute('role', 'progressbar');
  bj.setAttribute('aria-valuemin', '0');
  bj.setAttribute('aria-valuemax', '100');
  bj.setAttribute('aria-valuenow', String(pct));
  bj.setAttribute('aria-label', 'Vej til næste medalje');
  var fyld = lav('div', 'bjaelkeFyld');
  fyld.style.width = pct + '%';
  bj.appendChild(fyld);
  rk.appendChild(bj);
  if(naeste){
    var rest = Math.max(0, naeste.dage - st.raekke);
    rk.appendChild(lav('p', 'kostNaeste', 'Næste medalje: ' + naeste.navn + ' om ' + rest + (rest === 1 ? ' dag' : ' dage')));
  } else {
    rk.appendChild(lav('p', 'kostNaeste', 'Alle medaljer er hentet. Godt gået!'));
  }
  side.appendChild(rk);

  var med = lav('section', 'sektion');
  med.appendChild(lav('h2', null, 'Dine medaljer'));
  var gitter = lav('div', 'medaljer');
  KOST_MEDALJER.forEach(function(m){
    var optjent = st.laengste >= m.dage;
    var k = lav('div', 'medalje kostMedalje ' + m.id + (optjent ? ' optjent' : ' ikkeOptjent'));
    var ikon = lav('div', 'medaljeIkon');
    ikon.appendChild(svgIkon(MEDALJE_STIER[m.ikon], 1.8));
    k.appendChild(ikon);
    k.appendChild(lav('div', 'medaljeTitel', m.navn));
    k.appendChild(lav('div', 'medaljeStatus', m.dage + ' dage'));
    if(optjent) k.appendChild(lav('div', 'medaljeKrit', 'Hentet'));
    gitter.appendChild(k);
  });
  med.appendChild(gitter);
  side.appendChild(med);

  // Hemmeligt tema
  var aaben = st.laengste >= KOST_TEMA_DAGE;
  var hk = lav('div', 'kort kostHemmelig' + (aaben ? ' aaben' : ''));
  var hh = lav('div', 'kostHemmeligHoved');
  hh.appendChild(svgIkon(aaben ? MEDALJE_STIER.stjerne : IKONER.laas, 2));
  hh.appendChild(lav('h2', null, 'Hemmeligt tema'));
  hk.appendChild(hh);
  var hpct = Math.max(0, Math.min(100, Math.round((aaben ? KOST_TEMA_DAGE : st.raekke) / KOST_TEMA_DAGE * 100)));
  var hbj = lav('div', 'bjaelke kostBjaelke');
  hbj.setAttribute('role', 'progressbar');
  hbj.setAttribute('aria-valuemin', '0');
  hbj.setAttribute('aria-valuemax', '100');
  hbj.setAttribute('aria-valuenow', String(hpct));
  hbj.setAttribute('aria-label', 'Vej til det hemmelige tema');
  var hf = lav('div', 'bjaelkeFyld');
  hf.style.width = hpct + '%';
  hbj.appendChild(hf);
  hk.appendChild(hbj);
  hk.appendChild(lav('p', 'meta', aaben
    ? 'Åbnet! Du finder temaet "Legende" under Mere, når du vælger tema.'
    : Math.min(st.raekke, KOST_TEMA_DAGE) + ' af ' + KOST_TEMA_DAGE + ' dage i træk. Så åbnes et hemmeligt tema.'));
  side.appendChild(hk);

  // Samlede point (står under Præmier, når beboeren har mål)
  if(harMaal()) return;
  var pk = lav('div', 'kort kostPoint');
  pk.appendChild(lav('div', 'kostPointTal', String(pointNu())));
  pk.appendChild(lav('div', 'statLabel', 'point i alt'));
  pk.appendChild(lav('p', 'meta', (S.maalData ? '' : KOST_PUNKT_MAALTID + ' point for hvert måltid + ' + KOST_PUNKT_HELDAG + ' ekstra for en hel dag. ') + 'Du beholder altid dine point.'));
  side.appendChild(pk);
}

// ---------- Dagens mål, point og præmier ----------
// Hentes med beboer_maal_hent. S.maalData er serverens svar (null = databasen kender ikke mål endnu,
// så regnes point som før). Flueben lægges i en kø og sendes derfra; maalNu() er svaret + køen, så
// skærmen passer med det samme, også uden net. Der trækkes aldrig point fra.

var NOEGLE_MAALKOE = 'bv2_maalkoe';
var NOEGLE_POINTSET = 'bv2_point_set';   // de point beboeren sidst har set, så nye point kan fejres
var maalVersion = 0;                     // stiger ved hvert flueben, så et ældre svar ikke vinder
var maalKoeBusy = false;

function harMaal(){
  return !!S.maalData && modulSynlig('maal') && (S.maalData.maal.length > 0 || S.maalData.praemier.length > 0);
}

function laesMaalKoe(){
  try { return JSON.parse(lagLaes(NOEGLE_MAALKOE) || '[]') || []; } catch(e){ return []; }
}
function skrivMaalKoe(k){
  lagSkriv(NOEGLE_MAALKOE, k.length > 0 ? JSON.stringify(k) : null);
}

// Samme regler som beboer_maal_saet og beboer_maal_fortryd i databasen
function maalAnvend(d, post){
  var m = d.maal.find(function(x){ return x.id === post.maal_id; });
  if(!m) return;
  var i = d.flueben.findIndex(function(f){ return f.maal_id === post.maal_id && f.dato === post.dato && f.nr === post.nr; });
  if(post.til){
    if(i >= 0) return;
    var straks = m.hvem === 'beboer';
    d.flueben.push({ maal_id: m.id, dato: post.dato, nr: post.nr, point: m.point, sat_af: 'beboer', godkendt: straks });
    if(straks){ d.point += m.point; d.optjent += m.point; }
    d.praemier.forEach(function(p){ if(p.point <= d.point) p.vundet = true; });
  } else if(i >= 0){
    var f = d.flueben[i];
    if(f.sat_af !== 'beboer' || (f.godkendt && m.hvem !== 'beboer')) return;
    d.flueben.splice(i, 1);
    if(f.godkendt){ d.point -= f.point; d.optjent -= f.point; }
  }
}

function maalNu(){
  var d = JSON.parse(JSON.stringify(S.maalData));
  laesMaalKoe().forEach(function(p){ maalAnvend(d, p); });
  return d;
}

function pointNu(){
  return S.maalData ? maalNu().point : kostStatistik(new Date()).punkter;
}

function maalTing(d){
  return Math.min(TEGN_TING.length, Math.floor(d.optjent / TEGN_TING_POINT));
}

function temaSceneMedTing(){
  var svg = temaScene(S.tema);
  return harMaal() ? tegningTing(svg, maalTing(maalNu())) : svg;
}

// Hvad gav de nye point? foer og efter er { point, optjent }
function maalLavSvar(foer, efter, praemier){
  var p = praemier.filter(function(x){ return x.point > foer.point && x.point <= efter.point && !x.givet; })
    .sort(function(a, b){ return b.point - a.point; })[0];
  var tf = maalTing(foer), te = maalTing(efter);
  return { plus: efter.point - foer.point, praemie: p ? p.navn : '', ting: te > tf ? TEGN_TING[te - 1][0] : '' };
}

function maalHuskSet(d){
  lagSkriv(NOEGLE_POINTSET, JSON.stringify({ point: d.point, optjent: d.optjent }));
}

// Nyt svar fra serveren. Har personalet givet point siden sidst, vises det på forsiden.
function maalModtaget(d){
  if(typeof d.optjent !== 'number') d.optjent = 0;
  S.maalData = d;
  if(laesMaalKoe().length > 0) return;
  var set = null;
  try { set = JSON.parse(lagLaes(NOEGLE_POINTSET) || 'null'); } catch(e){ /* ignorer */ }
  // Kun point fra mål fejres. Første gang (og når gamle point gemmes) sker der ikke noget.
  if(set && d.optjent > set.optjent && modulSynlig('maal')){
    S.maalSvar = maalLavSvar({ point: d.point - (d.optjent - set.optjent), optjent: set.optjent }, d, d.praemier);
  }
  maalHuskSet(d);
}

function maalGaelder(m, iso){
  return m.gyldig_fra <= iso && (m.ugedage || []).indexOf(UGEDAGE[lokalDato(iso).getDay()]) >= 0;
}

function maalTal(d, m, iso){
  var l = d.flueben.filter(function(f){ return f.maal_id === m.id && f.dato === iso; });
  var klar = l.filter(function(f){ return f.godkendt; }).length;
  return { klar: klar, venter: l.length - klar, ialt: l.length, slut: l.length >= m.antal };
}

function maalLaeg(post){
  var k = laesMaalKoe();
  k.push(post);
  skrivMaalKoe(k);
  maalVersion++;
}

function maalFaerdig(m){
  var iso = datoISO(new Date());
  var foer = maalNu();
  var brugt = foer.flueben.filter(function(f){ return f.maal_id === m.id && f.dato === iso; }).map(function(f){ return f.nr; });
  var nr = 1;
  while(brugt.indexOf(nr) >= 0) nr++;
  if(nr > m.antal || m.hvem === 'personale') return;
  maalLaeg({ maal_id: m.id, dato: iso, nr: nr, til: true });
  var efter = maalNu();
  S.maalSvar = m.hvem === 'godkendes' ? { venter: true } : maalLavSvar(foer, efter, efter.praemier);
  S.maalSvar.fortryd = { maal_id: m.id, dato: iso, nr: nr, til: false };
  maalEfterTryk(efter);
}

function maalFortryd(post){
  maalLaeg(post);
  S.maalSvar = null;
  maalEfterTryk(maalNu());
}

function maalEfterTryk(d){
  maalHuskSet(d);
  gemCache();
  tegn();
  maalVisKort();
  maalFlushKoe();
}

function maalVisKort(){
  var k = document.getElementById('maalKort');
  if(k) k.scrollIntoView({ block: 'nearest' });
}

// Sendes i den rækkefølge, der blev trykket. nr gør, at et gentaget forsøg ikke giver dobbelt point.
async function maalFlushKoe(){
  if(maalKoeBusy || !S.token) return;
  maalKoeBusy = true;
  var afvist = false;
  try {
    while(S.token && laesMaalKoe().length > 0){
      var p = laesMaalKoe()[0];
      var res = await rpc(p.til ? 'beboer_maal_saet' : 'beboer_maal_fortryd', {
        p_token: S.token, p_maal_id: p.maal_id, p_dato: p.dato, p_nr: p.nr
      });
      if(res.fejl === 'ingen_forbindelse' || res.fejl === 'ikke_logget_ind') break;
      skrivMaalKoe(laesMaalKoe().slice(1));
      if(res.fejl) afvist = true;
      else if(S.maalData) maalAnvend(S.maalData, p);
      maalVersion++;
    }
  } finally {
    maalKoeBusy = false;
  }
  if(!S.token) return;
  if(afvist){ S.maalSvar = null; hentAlt(); }   // fx slettet af personalet imens: hent det rigtige
  else gemCache();
}

// ---- Tegning ----

// Eget billede (signeret URL), tegning eller ikon. ikon2 bruges, når der ikke er andet.
function billedFelt(ikon, sti, klasse, ikon2){
  var boks = lav('div', 'billedFelt' + (klasse ? ' ' + klasse : ''));
  var tegn2 = function(){
    boks.textContent = '';
    boks.appendChild(tegning(ikon) || kostIkon(kostIkonFind(ikon) ? ikon : (ikon2 || 'stjerne'), 56, 1.6));
  };
  if(sti && S.kostUrls[sti]){
    var img = document.createElement('img');
    img.alt = '';
    img.addEventListener('error', function(){ S.kostUrlTid = 0; tegn2(); });
    img.src = S.kostUrls[sti];
    boks.appendChild(img);
  } else tegn2();
  return boks;
}

function maalKnap(tekst, klasse, ved, ikon){
  var k = lav('button', klasse);
  k.type = 'button';
  if(ikon) k.appendChild(svgIkon(ikon, 3));
  k.appendChild(lav('span', null, tekst));
  k.addEventListener('click', ved);
  return k;
}

function maalTilPraemier(){
  S.maalSvar = null;
  S.forrigeFane = 'hjem';
  S.belValg = 'praemier';
  S.fane = 'belonninger';
  tegn();
  window.scrollTo(0, 0);
}

function maalNaestePraemie(d){
  return d.praemier.filter(function(p){ return !p.vundet; }).sort(function(a, b){ return a.point - b.point; })[0] || null;
}

function maalVej(boks, d){
  var n = maalNaestePraemie(d);
  if(!n) return;
  var fra = 0;
  d.praemier.forEach(function(p){ if(p.vundet && p.point < n.point) fra = Math.max(fra, p.point); });
  var pct = Math.max(4, Math.min(100, Math.round((d.point - fra) / (n.point - fra) * 100)));
  var bj = lav('div', 'bjaelke maalBjaelke');
  bj.setAttribute('role', 'progressbar');
  bj.setAttribute('aria-valuemin', '0');
  bj.setAttribute('aria-valuemax', '100');
  bj.setAttribute('aria-valuenow', String(pct));
  bj.setAttribute('aria-label', 'Vej til næste præmie');
  var fyld = lav('div', 'bjaelkeFyld');
  fyld.style.width = pct + '%';
  bj.appendChild(fyld);
  boks.appendChild(bj);
  boks.appendChild(lav('p', 'maalLille', Math.max(0, n.point - d.point) + ' point til: ' + n.navn));
}

function maalFestKort(ikon, titel){
  var k = lav('section', 'maalKort maalFest');
  k.id = 'maalKort';
  k.setAttribute('role', 'status');
  var c = lav('div', 'maalFestIkon');
  c.appendChild(svgIkon(ikon, 2.5));
  k.appendChild(c);
  k.appendChild(lav('h2', null, titel));
  return k;
}

function tegnMaalSvar(d){
  var s = S.maalSvar, k;
  if(s.venter){
    k = maalFestKort(AKT_IKONER.ja, 'Godt, ' + S.navn + '!');
    k.appendChild(lav('p', 'maalLille', 'Du får dine point, når personalet har godkendt.'));
  } else {
    k = maalFestKort(MEDALJE_STIER.stjerne, tema().t.faerdig(S.navn));
    k.appendChild(lav('p', 'maalPlus', '+' + s.plus + ' point'));
    if(s.praemie) k.appendChild(lav('p', 'maalVandt', 'Du har vundet: ' + s.praemie + '!'));
    else if(s.ting) k.appendChild(lav('p', 'maalVandt', 'Ny ting i dit billede: ' + s.ting.toLowerCase() + '!'));
    maalVej(k, d);
  }
  k.appendChild(maalKnap('Videre', 'knap accent nuKnap', function(){ S.maalSvar = null; tegn(); maalVisKort(); }));
  if(s.fortryd) k.appendChild(maalKnap('Fortryd', 'kostFortryd', function(){ maalFortryd(s.fortryd); }));
  return k;
}

// Forsiden: ét mål ad gangen. Mål der ikke nås, forsvinder stille, når dagen er slut.
function tegnMaalKort(rodEl, nu){
  if(!harMaal()) return;
  var d = maalNu(), iso = datoISO(nu);
  if(S.maalSvar){ rodEl.appendChild(tegnMaalSvar(d)); return; }
  var alle = d.maal.filter(function(m){ return maalGaelder(m, iso); });
  if(alle.length === 0) return;
  var mangler = alle.filter(function(m){ return !maalTal(d, m, iso).slut; });
  if(mangler.length === 0){
    var venter = alle.some(function(m){ return maalTal(d, m, iso).venter > 0; });
    var fk = maalFestKort(MEDALJE_STIER.pokal, 'Alle mål er klaret');
    fk.appendChild(lav('p', 'maalLille', venter ? 'Personalet skal godkende. Så får du dine sidste point.' : 'Du har ' + d.point + ' point'));
    fk.appendChild(maalKnap(d.praemier.length > 0 ? 'Se dine præmier' : 'Se dine point', 'knap nuKnap', maalTilPraemier));
    rodEl.appendChild(fk);
    return;
  }
  var m = mangler.find(function(x){ return x.id === S.maalValgt; }) || mangler[0];
  var t = maalTal(d, m, iso);
  var kort = lav('section', 'maalKort');
  kort.id = 'maalKort';
  var top = lav('div', 'maalTop');
  top.appendChild(billedFelt(m.ikon, m.billede_sti));
  top.appendChild(lav('span', 'maalMaerke', 'Dagens mål'));
  kort.appendChild(top);
  var ind = lav('div', 'maalInd');
  ind.appendChild(lav('h2', null, m.navn));
  var info = m.antal > 1 ? t.ialt + ' af ' + m.antal + ' gange. +' + m.point + ' point hver gang' : '+' + m.point + ' point';
  ind.appendChild(lav('p', 'maalLille', info));
  if(m.antal > 1){
    var cirkler = lav('div', 'maalCirkler');
    cirkler.setAttribute('aria-hidden', 'true');
    for(var i = 0; i < m.antal; i++){
      var c = lav('span', 'maalCirkel' + (i < t.klar ? ' klar' : (i < t.ialt ? ' venter' : '')));
      if(i < t.ialt) c.appendChild(svgIkon(AKT_IKONER.ja, 3.5));
      cirkler.appendChild(c);
    }
    ind.appendChild(cirkler);
  }
  var rk = lav('div', 'nuKnapper');
  if(m.hvem === 'personale') rk.appendChild(lav('p', 'maalSig', 'Sig det til personalet, når du er færdig'));
  else rk.appendChild(maalKnap(t.ialt > 0 ? 'Én mere' : 'Færdig', 'knap accent nuKnap', function(){ maalFaerdig(m); }, AKT_IKONER.ja));
  if(window.speechSynthesis) rk.appendChild(lydKnap('Dagens mål: ' + m.navn + '. ' + info.replace('+', '') + '.' + (m.hvem === 'personale' ? ' Sig det til personalet, når du er færdig.' : '')));
  ind.appendChild(rk);
  if(mangler.length > 1){
    ind.appendChild(maalKnap('Vis et andet mål', 'kostFortryd', function(){
      S.maalValgt = mangler[(mangler.indexOf(m) + 1) % mangler.length].id;
      tegn();
      maalVisKort();
    }));
  }
  kort.appendChild(ind);
  rodEl.appendChild(kort);
}

// Mine belønninger: point, præmier og billedet
function tegnPraemier(side){
  var d = maalNu();
  var pk = lav('div', 'kort maalPoint');
  pk.appendChild(lav('div', 'kostPointTal', String(d.point)));
  pk.appendChild(lav('div', 'statLabel', 'point'));
  maalVej(pk, d);
  pk.appendChild(lav('p', 'maalLille', 'Du beholder altid dine point.'));
  side.appendChild(pk);

  if(d.praemier.length > 0){
    var sek = lav('section', 'sektion maalPraemier');
    sek.appendChild(lav('h2', null, 'Præmier'));
    var liste = lav('div', 'maalPrListe');
    d.praemier.slice().sort(function(a, b){ return a.point - b.point; }).forEach(function(p){
      var rk = lav('div', 'kort maalPr' + (p.vundet ? ' vundet' : ''));
      rk.appendChild(billedFelt(p.ikon, p.billede_sti, 'lille', 'gave'));
      var t = lav('div', 'maalPrTekst');
      t.appendChild(lav('div', 'maalPrNavn', p.navn));
      t.appendChild(lav('div', 'maalLille', p.givet ? 'Den har du fået' : (p.vundet ? 'Vundet! Sig det til personalet' : 'Ved ' + p.point + ' point')));
      rk.appendChild(t);
      liste.appendChild(rk);
    });
    sek.appendChild(liste);
    side.appendChild(sek);
  }

  var ting = maalTing(d);
  var bs = lav('section', 'sektion');
  bs.appendChild(lav('h2', null, 'Dit billede'));
  var bk = lav('div', 'kort maalScene');
  bk.appendChild(temaSceneMedTing());
  var bt = lav('div', 'maalSceneTekst');
  bt.appendChild(lav('div', 'maalPrNavn', ting + ' af ' + TEGN_TING.length + ' ting'));
  bt.appendChild(lav('div', 'maalLille', ting < TEGN_TING.length
    ? 'Næste ting om ' + (TEGN_TING_POINT - d.optjent % TEGN_TING_POINT) + ' point fra dine mål'
    : 'Dit billede er færdigt'));
  bk.appendChild(bt);
  bs.appendChild(bk);
  side.appendChild(bs);
}

// ---------- Start ----------

function start(){
  S.token = lagLaes(NOEGLE_TOKEN);
  if(!S.token){ tegn(); return; }

  // Vis straks det sidst kendte (offline-visning), tjek derefter sessionen.
  var cache = null;
  try { cache = JSON.parse(lagLaes(NOEGLE_CACHE) || 'null'); } catch(e){ cache = null; }
  if(cache){
    S.navn = cache.navn || '';
    S.tema = cache.tema || 'standard';
    S.programmer = cache.programmer || [];
    S.dagsplan = cache.dagsplan || [];
    S.traeninger = cache.traeninger || [];
    S.madplan = cache.madplan || {};
    S.kalendere = cache.kalendere || [];
    S.plakater = cache.plakater || [];
    S.appAkt = cache.appAkt || [];
    S.modulerFra = cache.modulerFra || {};
    S.kostRegler = cache.kostRegler || [];
    S.kostAfkryds = cache.kostAfkryds || {};
    S.maalData = cache.maalData || null;
  }

  rpc('beboer_session_tjek', { p_token: S.token }).then(function(res){
    if(res.fejl === 'ingen_forbindelse' || res.fejl === 'fejl'){
      if(cache){ S.offline = true; S.indlaest = true; tegn(); }
      else { S.token = null; S.fejl = 'Der er ikke forbindelse. Prøv igen om lidt.'; tegn(); }
      startPoll();
      return;
    }
    if(res.fejl || !res.data || !res.data.ok){
      logUdLokalt('Du er logget ud. Log ind igen.');
      return;
    }
    S.navn = res.data.navn;
    // Et valg der endnu ikke nåede serveren, vinder over serverens gamle værdi
    var afventer = lagLaes(NOEGLE_TEMA_AFVENTER);
    S.tema = (afventer && TEMAER[afventer]) ? afventer : (res.data.tema || 'standard');
    tegn();
    hentAlt();
    flushKoe();
    startPoll();
  });
  if(cache){ S.indlaest = true; tegn(); }
}

// Ligger der en ny udgave af appen, hentes den af sig selv. Uden det kan en app, der aldrig
// lukkes, blive ved med at vise den gamle. Der ventes, til beboeren ikke træner eller logger ind.
if('serviceWorker' in navigator && !erProeve){
  var nyUdgave = false;
  var havdeUdgave = !!navigator.serviceWorker.controller;
  var hentNyUdgave = function(){
    if(nyUdgave && !S.flow && S.token) window.location.reload();
  };
  navigator.serviceWorker.addEventListener('controllerchange', function(){
    if(!havdeUdgave){ havdeUdgave = true; return; }   // første gang appen åbnes
    nyUdgave = true;
    hentNyUdgave();
  });
  window.addEventListener('load', function(){
    navigator.serviceWorker.register('service-worker.js').then(function(reg){
      var tjek = function(){
        if(document.hidden) return;
        hentNyUdgave();
        reg.update().catch(function(){ /* offline */ });
      };
      document.addEventListener('visibilitychange', tjek);
      setInterval(tjek, 15 * 60000);
    }).catch(function(e){ console.error('SW:', e); });
  });
}

if(erProeve) startProeve(); else start();

})();
