// Leylas visning (leyla-v2) — Del 1: kun at se og trykke.
// Al tekst sættes med textContent / DOM-metoder. Ingen HTML-strenge med data.
// Tid sammenlignes altid med iPad'ens lokale tid.
//
// Sådan hænger det sammen:
//   1. Personalet logger ind én gang (navn + 4-cifret kode, som i træningsappen).
//      Tokenen gemmes på iPad'en. Leyla ser aldrig login.
//   2. Appen henter ALT i ét kald (beboer_pik_forside) hvert minut og gemmer det sidst hentede.
//   3. Hvis nettet er væk, vises det sidst hentede, og der hentes igen når nettet er tilbage.
//   4. Tryk på Ja/Nej/Mere gemmes med tidspunkt (lægges i kø, hvis nettet er væk).
//   Skærmen er enkel: Ja/Nej/Mere i en smal kolonne til venstre og billedgitteret til højre.
//   Ingen dagsplan, ingen "Nu/Bagefter" og ingen "Med dig": appen er et sprog, ikke en kalender.

(function(){
'use strict';

var SUPABASE_URL = 'https://lumxvqhlmokspqnazhso.supabase.co';
var SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bXh2cWhsbW9rc3BxbmF6aHNvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQwMzc3NTMsImV4cCI6MjA5OTYxMzc1M30.WvVrbqZWaY1V-6sC4XwoYDOciBULeCxcnxvB7TlAMno';
var BILLEDE_URL = SUPABASE_URL + '/storage/v1/object/public/piktogram-billeder/';

var NOEGLE_TOKEN = 'leyla_token';
var NOEGLE_CACHE = 'leyla_cache';
var NOEGLE_KOE = 'leyla_koe';
var KOLONNER = 8;
var DOBBELTTRYK_MS = 700;   // samme tryk tæller kun én gang inden for så lang tid

var sb = null;
try { sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY); } catch(e){ console.error(e); }

var S = { token: null, data: null, offline: false, fuld: null, aktiv: null };
var rod = document.getElementById('rod');

// ---------- Hjælpere ----------

function lav(tag, klasse, tekst){
  var e = document.createElement(tag);
  if(klasse) e.className = klasse;
  if(tekst != null) e.textContent = tekst;
  return e;
}
function lagLaes(n){ try { return localStorage.getItem(n); } catch(e){ return null; } }
function lagSkriv(n, v){
  try { if(v == null) localStorage.removeItem(n); else localStorage.setItem(n, v); } catch(e){ /* ignorer */ }
}
// Et tryk tæller kun én gang inden for DOBBELTTRYK_MS (pr. nøgle). Returnerer false for et dobbelt tryk.
var sidsteTryk = {};
function engang(noegle){
  var nu = Date.now();
  if(sidsteTryk[noegle] && nu - sidsteTryk[noegle] < DOBBELTTRYK_MS) return false;
  sidsteTryk[noegle] = nu;
  return true;
}
function billedeUrl(sti){ return sti ? BILLEDE_URL + sti : ''; }

async function rpc(navn, args){
  if(!sb) return { fejl: 'ingen_forbindelse' };
  try {
    var res = await sb.rpc(navn, args || {});
    if(res.error){
      var msg = res.error.message || '';
      if(res.error.code === '28000' || msg.indexOf('ikke logget ind') >= 0) return { fejl: 'ikke_logget_ind' };
      if(!res.error.code || res.status === 0 || /fetch|network|load failed/i.test(msg)) return { fejl: 'ingen_forbindelse' };
      return { fejl: 'fejl' };
    }
    return { data: res.data };
  } catch(e){
    return { fejl: 'ingen_forbindelse' };
  }
}

// ---------- Tale (dansk) ----------

// Vælger den bedste danske stemme: "Premium" først, så "Enhanced"/"Forbedret", ellers den første danske.
// getVoices() er ofte tom første gang; derfor gemmes stemmen igen, når onvoiceschanged kommer.
var danskStemme = null;
function vaelgStemme(){
  if(!('speechSynthesis' in window)) return;
  try {
    var alle = window.speechSynthesis.getVoices() || [];
    var bedste = null, bedstePoint = -1;
    for(var i = 0; i < alle.length; i++){
      var v = alle[i];
      if(!/^da([-_]|$)/i.test(v.lang || '')) continue;
      var point = /premium/i.test(v.name) ? 2 : (/enhanced|forbedret/i.test(v.name) ? 1 : 0);
      if(point > bedstePoint){ bedste = v; bedstePoint = point; }
    }
    if(bedste) danskStemme = bedste;
  } catch(e){ /* ignorer */ }
}

function sig(tekst){
  if(!tekst || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(tekst);
    u.lang = 'da-DK';
    if(!danskStemme) vaelgStemme();
    if(danskStemme){ try { u.voice = danskStemme; } catch(x){ /* brug standardstemmen */ } }
    window.speechSynthesis.speak(u);
  } catch(e){ /* tale er en hjælp, ikke et krav */ }
}

// ---------- Data: hent, gem, offline ----------

function gemCache(data){
  lagSkriv(NOEGLE_CACHE, JSON.stringify({ data: data, hentet: Date.now() }));
}
function laesCache(){
  var r = lagLaes(NOEGLE_CACHE);
  if(!r) return null;
  try {
    var d = JSON.parse(r).data;
    if(d) delete d.med_dig;     // personalets navne/fotos gemmes aldrig på iPad'en
    return d;
  } catch(e){ return null; }
}

async function hent(){
  if(!S.token) return;
  var res = await rpc('beboer_pik_forside', { p_token: S.token });
  if(res.fejl === 'ikke_logget_ind'){
    lagSkriv(NOEGLE_TOKEN, null); lagSkriv(NOEGLE_CACHE, null);
    S.token = null; S.data = null;
    visLogin('');
    return;
  }
  if(res.fejl || !res.data){
    S.offline = true;
    if(!S.data) S.data = laesCache();
    tegn();
    return;
  }
  // Tegn kun om, hvis noget er ændret (eller vi var offline), så hyppig hentning ikke forstyrrer et tryk
  var aendret = S.offline || !S.data || JSON.stringify(S.data) !== JSON.stringify(res.data);
  S.offline = false;
  S.data = res.data;
  gemCache(res.data);
  if(aendret) tegn();
  sendKoe();
}

// ---------- Ja / Nej / Mere: registrering (med kø ved manglende net) ----------

function laesKoe(){ try { return JSON.parse(lagLaes(NOEGLE_KOE) || '[]'); } catch(e){ return []; } }

async function sendKoe(){
  var koe = laesKoe();
  if(!koe.length || !S.token) return;
  var rest = [];
  for(var i = 0; i < koe.length; i++){
    var res = await rpc('beboer_pik_registrer', { p_token: S.token, p_type: koe[i].type, p_tidspunkt: koe[i].t });
    if(res.fejl === 'ingen_forbindelse') rest.push(koe[i]);   // prøv igen senere
  }
  lagSkriv(NOEGLE_KOE, rest.length ? JSON.stringify(rest) : null);
}

function registrer(type){
  var koe = laesKoe();
  koe.push({ type: type, t: Date.now() });
  lagSkriv(NOEGLE_KOE, JSON.stringify(koe.slice(-200)));
  sendKoe();
}

// ---------- Login (kun personalet ved opsætning) ----------

function visLogin(fejl){
  rod.textContent = '';
  var side = lav('div', 'login');
  var kort = lav('form', 'loginKort');
  kort.appendChild(lav('h1', null, 'Log ind'));
  kort.appendChild(lav('p', null, 'Kun til personalet ved opsætning.'));

  var l1 = lav('label', null, 'Navn'); l1.htmlFor = 'lNavn';
  var navn = lav('input'); navn.id = 'lNavn'; navn.autocomplete = 'off'; navn.autocapitalize = 'words';
  var l2 = lav('label', null, 'Kode (4 cifre)'); l2.htmlFor = 'lKode';
  var kode = lav('input'); kode.id = 'lKode'; kode.type = 'password'; kode.inputMode = 'numeric'; kode.maxLength = 4; kode.autocomplete = 'off';
  var knap = lav('button', 'loginKnap', 'Log ind'); knap.type = 'submit';
  var f = lav('div', 'loginFejl', fejl || '');

  [l1, navn, l2, kode, knap, f].forEach(function(e){ kort.appendChild(e); });
  side.appendChild(kort);
  rod.appendChild(side);

  kort.addEventListener('submit', async function(ev){
    ev.preventDefault();
    knap.disabled = true;
    var res = await rpc('beboer_login', { p_navn: navn.value, p_kode: kode.value });
    knap.disabled = false;
    if(res.fejl){ f.textContent = 'Ingen forbindelse. Prøv igen.'; return; }
    var r = res.data || {};
    if(r.ok){
      S.token = r.token;
      lagSkriv(NOEGLE_TOKEN, r.token);
      start();
    } else if(r.fejl === 'laast'){
      f.textContent = 'For mange forsøg. Vent et kvarter.';
    } else {
      f.textContent = 'Navn eller kode er forkert.';
    }
  });
}

// ---------- Tegn forsiden ----------

function tegn(){
  if(!S.token) return;
  if(!S.data){
    rod.textContent = '';
    rod.appendChild(lav('div', 'login')).appendChild(lav('p', null, 'Henter …'));
    return;
  }
  // Fuld skærm ligger ovenpå og skal ikke tegnes om af en baggrundsopdatering
  var fuldEl = document.getElementById('fuld');
  var valgEl = document.getElementById('valgfuld');
  var vaelgEl = document.getElementById('valgvaelg');

  rod.textContent = '';
  if(S.offline) rod.appendChild(lav('div', 'offline'));
  var hoved = lav('div', 'hoved');
  var venstre = lav('div', 'venstre');
  venstre.appendChild(tegnSvar());
  var hoejre = lav('div', 'hoejre'); hoejre.id = 'hoejre';
  hoved.appendChild(venstre);
  hoved.appendChild(hoejre);
  rod.appendChild(hoved);
  tegnGitter(hoejre);
  hoejre.appendChild(lavValgKnap());
  tilpasGitter();
  if(fuldEl) rod.appendChild(fuldEl);
  if(valgEl) rod.appendChild(valgEl);
  if(vaelgEl) rod.appendChild(vaelgEl);
}

function billedeEl(url, alt){
  var img = lav('img');
  img.src = url; img.alt = alt || ''; img.draggable = false;
  img.addEventListener('error', function(){ img.style.visibility = 'hidden'; });
  return img;
}

// Standardsymboler (statisk SVG, ingen data i strengene)
var SYMBOLER = {
  ja: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 28v26H10V28zM20 30l10-18c4 0 7 3 6 7l-2 9h18c3 0 5 3 4 6l-5 20c-1 2-3 4-6 4H20"/></svg>',
  nej: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 36V10H10v26zM20 34l10 18c4 0 7-3 6-7l-2-9h18c3 0 5-3 4-6L51 10c-1-2-3-4-6-4H20"/></svg>',
  mere: '<svg viewBox="0 0 64 64" fill="none" stroke="currentColor" stroke-width="7" stroke-linecap="round" aria-hidden="true"><path d="M32 12v40M12 32h40"/></svg>'
};
var ORD = { ja: 'Ja', nej: 'Nej', mere: 'Mere' };

function tegnSvar(){
  var boks = lav('div', 'svar');
  var eget = (S.data && S.data.ja_nej_mere) || {};
  ['ja', 'nej', 'mere'].forEach(function(type){
    var knap = lav('button', 'svarKnap ' + type);
    knap.type = 'button';
    knap.setAttribute('aria-label', ORD[type]);
    var b = eget[type] && S.data.alle_billeder && S.data.alle_billeder[eget[type]];
    if(b && b.sti){
      knap.appendChild(billedeEl(billedeUrl(b.sti), ORD[type]));
    } else {
      var sym = lav('span');
      sym.style.display = 'contents';
      sym.innerHTML = SYMBOLER[type];     // statisk, ikke brugerdata
      knap.appendChild(sym);
    }
    knap.appendChild(lav('span', 'ord', ORD[type]));
    knap.addEventListener('click', function(){
      if(!engang('svar:' + type)) return;
      sig(ORD[type]); registrer(type);
    });
    boks.appendChild(knap);
  });
  return boks;
}

// ---------- Billedgitter, delt i kategorier ----------

function kategorier(){
  return ((S.data && S.data.kategorier) || []).filter(function(k){ return k.piktogrammer && k.piktogrammer.length; });
}

function tegnGitter(beholder){
  kategorier().forEach(function(kat, ki){
    var sek = lav('section', 'kat');
    sek.style.setProperty('--k', kat.farve || '#999');
    var hoved = lav('div', 'katHoved');
    hoved.appendChild(lav('span', 'katPrik'));
    hoved.appendChild(lav('span', 'katNavn', kat.navn));
    sek.appendChild(hoved);
    var gitter = lav('div', 'gitter');
    kat.piktogrammer.forEach(function(p, pi){
      var felt = lav('button', 'felt');
      felt.type = 'button';
      felt.setAttribute('aria-label', p.navn);
      felt.appendChild(billedeEl(billedeUrl(p.sti), p.navn));
      felt.addEventListener('click', function(){
        if(!engang('felt:' + p.id)) return;
        aabnFuld(ki, pi);
      });
      gitter.appendChild(felt);
    });
    sek.appendChild(gitter);
    beholder.appendChild(sek);
  });
}

// Alle billeder skal være på én skærm: gør felterne mindre indtil det passer.
// Scroll er kun sidste udvej (under 44 px).
function tilpasGitter(){
  var h = document.getElementById('hoejre');
  if(!h) return;
  var kats = kategorier();
  if(!kats.length) return;
  var gap = 10, hovedH = 30, katGap = 14;
  var cs = getComputedStyle(h);
  var B = h.clientWidth - parseFloat(cs.paddingRight || 0);
  var H = h.clientHeight;
  var bedsteS = 0, bedsteK = 3;
  for(var kol = 3; kol <= 10; kol++){
    var maks = Math.min(220, Math.floor((B - gap * (kol - 1)) / kol));
    var s = maks;
    for(; s > 44; s -= 2){
      // felterne er kvadrater; højden regnes ud fra s og antal kolonner
      var total = 0;
      kats.forEach(function(k){
        total += hovedH + Math.ceil(k.piktogrammer.length / kol) * (s + gap) + katGap;
      });
      if(total <= H) break;
    }
    if(s < 44) s = 44;
    // størst felt vinder; ved lighed beholdes det laveste antal kolonner
    if(s > bedsteS){ bedsteS = s; bedsteK = kol; }
  }
  var s = bedsteS;
  h.style.setProperty('--gap', gap + 'px');
  h.style.setProperty('--hovedh', hovedH + 'px');
  h.style.setProperty('--katgap', katGap + 'px');
  // Gitterets bredde og kolonner sættes, så felterne får netop størrelse s
  var gitterB = s * bedsteK + gap * (bedsteK - 1);
  h.querySelectorAll('.gitter').forEach(function(g){
    g.style.width = gitterB + 'px';
    g.style.gridTemplateColumns = 'repeat(' + bedsteK + ', 1fr)';
  });
}

// ---------- Fuld skærm ----------

var swipe = null;

var fuldAabnet = 0;
function aabnFuld(ki, pi){
  S.fuld = { ki: ki, pi: pi };
  fuldAabnet = Date.now();
  tegnFuld(true);
}

function tegnFuld(tal){
  var gamle = document.getElementById('fuld');
  if(gamle) gamle.remove();
  if(!S.fuld) return;
  var kat = kategorier()[S.fuld.ki];
  if(!kat){ S.fuld = null; return; }
  var p = kat.piktogrammer[S.fuld.pi];

  var el = lav('div', 'fuld'); el.id = 'fuld';
  el.style.setProperty('--k', kat.farve || '#999');
  var b = lav('div', 'fuldBillede');
  b.appendChild(billedeEl(billedeUrl(p.sti), p.navn));
  el.appendChild(b);
  el.appendChild(lav('div', 'fuldOrd', p.navn));
  var prikker = lav('div', 'fuldPrikker');
  if(kat.piktogrammer.length > 1){
    kat.piktogrammer.forEach(function(_, i){ prikker.appendChild(lav('span', 'fuldPrik' + (i === S.fuld.pi ? ' nu' : ''))); });
  }
  el.appendChild(prikker);

  // Tryk lukker. Swipe til siden bladrer i samme kategori.
  el.addEventListener('pointerdown', function(e){ swipe = { x: e.clientX, y: e.clientY }; });
  el.addEventListener('pointerup', function(e){
    var s0 = swipe; swipe = null;
    if(!s0) return;
    var dx = e.clientX - s0.x, dy = e.clientY - s0.y;
    var swipeVandret = Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy);
    if(!swipeVandret && Date.now() - fuldAabnet < DOBBELTTRYK_MS) return;   // andet tryk i et dobbelttryk lukker ikke
    if(swipeVandret){
      var ny = S.fuld.pi + (dx < 0 ? 1 : -1);
      if(ny >= 0 && ny < kat.piktogrammer.length){ S.fuld.pi = ny; tegnFuld(true); }
    } else {
      S.fuld = null;
      el.remove();
      if(window.speechSynthesis) try { window.speechSynthesis.cancel(); } catch(x){ /* ignorer */ }
    }
  });
  el.addEventListener('pointercancel', function(){ swipe = null; });
  rod.appendChild(el);
  if(tal) sig(p.navn);
}

// ---------- Personalet sætter selv 2-4 billeder op mod hinanden ----------
// Knappen "Sæt valg op" er til personalet. Personalet trykker på 2-4 billeder og trykker "Vis til Leyla".
// Valget vises derefter i fuld skærm (se nedenfor). Svaret noteres bagefter i admin.

function lavValgKnap(){
  var k = lav('button', 'staffValg', 'Sæt valg op');
  k.type = 'button';
  k.setAttribute('aria-label', 'Sæt valg op');
  // Et almindeligt tryk. (Et langt tryk blev afbrudt af iOS, så det virkede ikke på iPad.)
  // Vælgeren er harmløs: den kan lukkes igen med Annuller.
  k.addEventListener('click', aabnVaelger);
  return k;
}

function aabnVaelger(){
  if(document.getElementById('valgvaelg')) return;
  var valgte = [];
  var el = lav('div', 'valgvaelg'); el.id = 'valgvaelg';
  var top = lav('div', 'vaelgTop');
  top.appendChild(lav('div', 'vaelgTitel', 'Sæt to billeder op mod hinanden'));
  top.appendChild(lav('div', 'vaelgSub', 'Tryk på 2-4 billeder. Rækkefølgen er den, de står i på skærmen.'));
  el.appendChild(top);

  var gitterBoks = lav('div', 'vaelgGitterBoks');
  el.appendChild(gitterBoks);

  var bund = lav('div', 'vaelgBund');
  var sp = lav('input'); sp.type = 'text'; sp.value = 'Hvad vil du?'; sp.maxLength = 120;
  sp.setAttribute('aria-label', 'Spørgsmål der siges højt');
  var fejl = lav('div', 'vaelgFejl');
  var annuller = lav('button', 'vaelgKnap', 'Annuller'); annuller.type = 'button';
  var vis = lav('button', 'vaelgKnap primaer', 'Vis til ' + ((S.data && S.data.navn) || 'beboeren')); vis.type = 'button';
  vis.disabled = true;
  bund.appendChild(sp); bund.appendChild(fejl); bund.appendChild(annuller); bund.appendChild(vis);
  el.appendChild(bund);

  function opdater(){
    vis.disabled = valgte.length < 2;
    Array.prototype.forEach.call(gitterBoks.querySelectorAll('.vaelgFelt'), function(f){
      var i = valgte.indexOf(f.dataset.id);
      f.classList.toggle('valgt', i >= 0);
      f.querySelector('.vaelgNr').textContent = i >= 0 ? String(i + 1) : '';
    });
  }

  kategorier().forEach(function(kat){
    var sek = lav('section', 'vaelgKat');
    sek.style.setProperty('--k', kat.farve || '#999');
    var h = lav('div', 'katHoved');
    h.appendChild(lav('span', 'katPrik'));
    h.appendChild(lav('span', 'katNavn', kat.navn));
    sek.appendChild(h);
    var g = lav('div', 'vaelgGitter');
    kat.piktogrammer.forEach(function(p){
      var f = lav('button', 'vaelgFelt'); f.type = 'button'; f.dataset.id = p.id;
      f.setAttribute('aria-label', p.navn);
      f.appendChild(billedeEl(billedeUrl(p.sti), p.navn));
      f.appendChild(lav('span', 'vaelgNr'));
      f.addEventListener('click', function(){
        var i = valgte.indexOf(p.id);
        if(i >= 0) valgte.splice(i, 1);
        else if(valgte.length < 4) valgte.push(p.id);
        else { fejl.textContent = 'Højst 4 billeder.'; return; }
        fejl.textContent = '';
        opdater();
      });
      g.appendChild(f);
    });
    sek.appendChild(g);
    gitterBoks.appendChild(sek);
  });

  annuller.addEventListener('click', function(){ el.remove(); });
  vis.addEventListener('click', async function(){
    vis.disabled = true;
    var res = await rpc('beboer_pik_valg_start', { p_token: S.token, p_piktogram_ids: valgte, p_spoergsmaal: sp.value });
    if(res.fejl || !res.data){
      fejl.textContent = res.fejl === 'ingen_forbindelse' ? 'Ingen forbindelse. Prøv igen.' : 'Valget kunne ikke startes.';
      opdater();
      return;
    }
    el.remove();
    S.aktiv = res.data;
    tegnValg();
  });
  rod.appendChild(el);
  opdater();
}

// ---------- Valg i fuld skærm ----------
// Et valg er ét aktivt valg pr. beboer i databasen. Personalet starter det i personale-appen (eller med
// "Sæt valg op" her). iPad'en spørger hvert par sekunder, om der er et valg i gang.
// Billederne står side om side og er lige store. Når hun trykker, fremhæves billedet og de andre
// dæmpes, og ordet siges. Fremhævningen bliver stående, til personalet lukker valget i admin.

var valgSidsteStart = null;
function bekraeftLuk(){
  if(document.getElementById('valgbekraeft')) return;
  var lag = lav('div', 'valgBekraeft'); lag.id = 'valgbekraeft';
  var boks = lav('div', 'valgBekraeftBoks');
  boks.appendChild(lav('div', 'valgBekraeftTekst', 'Luk valget?'));
  boks.appendChild(lav('div', 'valgBekraeftSub', 'Til personalet. Der gemmes ingen note. Brug helst admin.'));
  var rk = lav('div', 'valgBekraeftKnapper');
  var nej = lav('button', 'vaelgKnap', 'Behold valget'); nej.type = 'button';
  var ja = lav('button', 'vaelgKnap primaer', 'Luk valget'); ja.type = 'button';
  nej.addEventListener('click', function(){ lag.remove(); });
  ja.addEventListener('click', async function(){
    ja.disabled = true;
    var res = await rpc('beboer_pik_valg_luk', { p_token: S.token });
    if(res.fejl){ ja.disabled = false; boks.querySelector('.valgBekraeftSub').textContent = 'Ingen forbindelse. Prøv igen.'; return; }
    S.aktiv = null; lag.remove(); lukValgSkaerm();
  });
  rk.appendChild(nej); rk.appendChild(ja);
  boks.appendChild(rk);
  lag.appendChild(boks);
  document.getElementById('valgfuld').appendChild(lag);
}

async function hentAktivt(){
  if(!S.token || document.hidden) return;
  var res = await rpc('beboer_pik_aktivt', { p_token: S.token });
  if(res.fejl) return;                      // uden net bliver det der er, som det er
  S.aktiv = res.data || null;
  tegnValg();
}

function lukValgSkaerm(){
  var e = document.getElementById('valgfuld');
  if(e) e.remove();
  valgSidsteStart = null;
  if(window.speechSynthesis) try { window.speechSynthesis.cancel(); } catch(x){ /* ignorer */ }
}

function tegnValg(){
  var a = S.aktiv;
  if(!a || !a.billeder || a.billeder.length < 2){ lukValgSkaerm(); return; }
  var findes = document.getElementById('valgfuld');
  var nyttValg = valgSidsteStart !== a.startet;
  if(findes && !nyttValg){ opdaterFremhaevning(); return; }

  if(findes) findes.remove();
  valgSidsteStart = a.startet;
  var el = lav('div', 'valgfuld'); el.id = 'valgfuld';
  el.appendChild(lav('div', 'valgSpoergsmaal', a.spoergsmaal));
  var raekke = lav('div', 'valgRaekke');
  a.billeder.forEach(function(b){
    var knap = lav('button', 'valgFelt');
    knap.type = 'button';
    knap.dataset.id = b.id;
    knap.style.setProperty('--k', b.farve || '#bbb');
    var bil = lav('div', 'valgBillede');
    bil.appendChild(billedeEl(billedeUrl(b.sti), b.navn));
    knap.appendChild(bil);
    // Hurtige fotos fra personalet hedder "Foto …" og har intet ord: der siges og vises ingenting
    if(!erFoto(b)) knap.appendChild(lav('div', 'valgOrd', b.navn));
    knap.setAttribute('aria-label', erFoto(b) ? 'Foto' : b.navn);
    knap.addEventListener('click', function(){ trykPaaValg(b); });
    raekke.appendChild(knap);
  });
  el.appendChild(raekke);

  // Udgang til personalet: tryk på "Luk valget" og bekræft. Det kræver to bevidste tryk, så det ikke
  // sker ved et uheld. (Svaret noteres helst i admin; dette lukker uden at gemme en note.)
  var luk = lav('button', 'valgLuk', 'Luk valget');
  luk.type = 'button';
  luk.setAttribute('aria-label', 'Luk valget (personale)');
  luk.addEventListener('click', function(e){ e.stopPropagation(); bekraeftLuk(); });
  el.appendChild(luk);
  rod.appendChild(el);
  opdaterFremhaevning();
  sig(a.spoergsmaal);
}

function opdaterFremhaevning(){
  var a = S.aktiv, el = document.getElementById('valgfuld');
  if(!a || !el) return;
  var har = !!a.valgt_id;
  el.classList.toggle('harValgt', har);
  Array.prototype.forEach.call(el.querySelectorAll('.valgFelt'), function(k){
    k.classList.toggle('valgt', har && k.dataset.id === a.valgt_id);
  });
}

function erFoto(b){ return /^Foto( |$)/.test(b.navn || ''); }

async function trykPaaValg(b){
  if(!S.aktiv) return;
  if(!engang('valg:' + b.id)) return;
  S.aktiv.valgt_id = b.id;                  // fremhæves med det samme, også uden net
  opdaterFremhaevning();
  if(!erFoto(b)) sig(b.navn);
  var res = await rpc('beboer_pik_valg_tryk', { p_token: S.token, p_piktogram_id: b.id });
  if(!res.fejl && res.data){ S.aktiv = res.data; opdaterFremhaevning(); }
}

// ---------- Start, opdatering ----------

function start(){
  S.token = S.token || lagLaes(NOEGLE_TOKEN);
  if(!S.token){ visLogin(''); return; }
  S.data = laesCache();       // vis det sidst hentede med det samme
  tegn();
  hent();
  hentAktivt();
}

window.addEventListener('resize', tilpasGitter);
window.addEventListener('orientationchange', function(){ setTimeout(tilpasGitter, 200); });
window.addEventListener('online', hent);
document.addEventListener('visibilitychange', function(){ if(!document.hidden) hent(); });
setInterval(function(){ if(!document.hidden) hent(); }, 10000);
setInterval(hentAktivt, 4000);
if('speechSynthesis' in window){
  window.speechSynthesis.onvoiceschanged = vaelgStemme;
  vaelgStemme();
}

if('serviceWorker' in navigator){
  window.addEventListener('load', function(){ navigator.serviceWorker.register('service-worker.js').catch(function(){}); });
}

start();

})();
