// ==================================================================
// KOSTPLAN — personalets side til beboernes kostplaner (under Beboerapp)
// ==================================================================
// Underfane i fanen Beboerapp (trMode === 'kostplan'). Bruger samme personale-login
// som Træning (token i trToken) og kalder personale_kost_*-funktionerne
// (shared/kostplan-schema.sql). Billeder ligger i den PRIVATE bucket kost-billeder og
// hentes som signerede URL'er via edge-funktionen kost-billede.
//
// Ingen liste af måltider er hardcodet her: måltidstyperne kommer fra databasen.
// Alt tekst sættes med textContent / DOM-metoder (ingen HTML-strenge med brugerinput).
// Datoer er enhedens lokale dato (aldrig UTC/servertid).

const KOST_BUCKET = 'kost-billeder';
const KOST_MAKS_PX = 800;
const KOST_MAKS_BYTES = 900 * 1024;
const KOST_MAANEDER = ['januar', 'februar', 'marts', 'april', 'maj', 'juni', 'juli', 'august', 'september', 'oktober', 'november', 'december'];
const KOST_HJAELP_BILLEDE = 'Brug billeder af mad eller ting, ikke af personer.';

let kost = {
  data: null,          // { maaltider, regler, afkrydsning }
  borger: '',          // valgt borger-id
  kladde: null,        // regel under redigering
  urls: {},            // billede-sti -> signeret URL
  urlTid: 0,           // hvornår URL'erne sidst blev hentet
  fejl: '',
  henter: false,
  gemmer: false,
  dialog: null,        // måltidsdialog
  kopiAaben: false,
  visning: null,       // 'uge' | 'dag'
  dag: null            // valgt ugedag (0 = mandag) i visningen Én dag
};

// ---------- Små hjælpere ----------

function kostDatoIdag(){
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}

function kostLokalDato(iso){
  const p = iso.split('-');
  return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), 12, 0, 0);
}

// 2026-12-24 -> "torsdag 24. december" (med årstal, hvis det ikke er i år)
function kostDatoTekst(iso){
  const d = kostLokalDato(iso);
  const dagNavn = UGEDAGE[(d.getDay() + 6) % 7].toLowerCase();
  let t = dagNavn + ' ' + d.getDate() + '. ' + KOST_MAANEDER[d.getMonth()];
  if(d.getFullYear() !== new Date().getFullYear()) t += ' ' + d.getFullYear();
  return t;
}

function kostStortStart(t){
  return t ? t.charAt(0).toUpperCase() + t.slice(1) : t;
}

function kostLilleStart(t){
  return t ? t.charAt(0).toLowerCase() + t.slice(1) : t;
}

const KOST_DAGE_KORT = { Mandag: 'Man', Tirsdag: 'Tir', Onsdag: 'Ons', Torsdag: 'Tor', Fredag: 'Fre', Lørdag: 'Lør', Søndag: 'Søn' };

// "Alle dage", "Fredag", "Man, ons, fre" eller en dato
function kostHvornaarTekst(r){
  if(r.hvornaar_type === 'dato') return kostStortStart(kostDatoTekst(r.dato));
  const dage = UGEDAGE.filter(function(d){ return (r.ugedage || []).indexOf(d) >= 0; });
  if(dage.length === 7) return 'Alle dage';
  if(dage.length === 1) return dage[0];
  return dage.map(function(d, i){
    const k = KOST_DAGE_KORT[d];
    return i === 0 ? k : k.toLowerCase();
  }).join(', ');
}

// Lange ord (fx "Mellemmåltid") får en blød bindestreg ved sammensætningen, så de ikke brydes midt i
function kostBryd(navn){
  const vokal = 'aeiouyæøåé';
  return String(navn).split(' ').map(function(ord){
    if(ord.length < 9) return ord;
    const lav = ord.toLowerCase();
    let kand = [];
    for(let i = 3; i <= ord.length - 3; i++){
      if(vokal.indexOf(lav[i - 1]) < 0 && vokal.indexOf(lav[i]) < 0) kand.push(i);
    }
    const medS = kand.filter(function(i){ return lav[i - 1] === 's'; });
    if(medS.length > 0) kand = medS;
    if(kand.length === 0) return ord;
    const midt = ord.length / 2;
    let bedst = kand[0];
    kand.forEach(function(i){
      const a = Math.abs(i - midt), b = Math.abs(bedst - midt);
      if(a < b || (a === b && i > bedst)) bedst = i;
    });
    return ord.slice(0, bedst) + '­' + ord.slice(bedst);
  }).join(' ');
}

function kostTitel(r){
  return r.maaltid.navn + ' (' + kostHvornaarTekst(r).toLowerCase() + ')';
}

// Samme regel som _kost_gaelder i databasen
function kostGaelder(r, iso){
  if(r.gyldig_fra > iso) return false;
  if(r.gyldig_til && iso >= r.gyldig_til) return false;
  if(r.hvornaar_type === 'dato') return r.dato === iso;
  return (r.ugedage || []).indexOf(UGEDAGE[(kostLokalDato(iso).getDay() + 6) % 7]) >= 0;
}

function kostSorterRegler(liste){
  const rang = function(r){
    if(r.hvornaar_type === 'dato') return 100;
    const d = r.ugedage || [];
    if(d.length === 7) return 0;
    return 1 + Math.min.apply(null, d.map(function(x){ return UGEDAGE.indexOf(x); }).concat([6]));
  };
  return liste.slice().sort(function(a, b){
    const d = rang(a) - rang(b);
    if(d !== 0) return d;
    if(a.hvornaar_type === 'dato' && a.dato !== b.dato) return a.dato < b.dato ? -1 : 1;
    return (a.maaltid.sortering || 0) - (b.maaltid.sortering || 0);
  });
}

function kostBorgerNavn(id){
  return trBeboerNavn(id) || '';
}

function kostMaaltid(id){
  return kost.data ? (kost.data.maaltider.find(function(m){ return m.id === id; }) || null) : null;
}

// ---------- Billeder (privat bucket, signerede URL'er) ----------

function kostAlleStier(){
  const s = {};
  mpAlleStier().forEach(function(x){ s[x] = true; });   // mål og præmier (maal.js)
  if(!kost.data) return Object.keys(s);
  kost.data.maaltider.forEach(function(m){ if(m.billede_sti) s[m.billede_sti] = true; });
  kost.data.regler.forEach(function(r){
    if(r.maaltid && r.maaltid.billede_sti) s[r.maaltid.billede_sti] = true;
    r.punkter.forEach(function(p){ if(p.billede_sti) s[p.billede_sti] = true; });
  });
  return Object.keys(s);
}

async function kostHentUrls(){
  const gammel = Date.now() - kost.urlTid > 50 * 60 * 1000;
  const alle = kostAlleStier();
  const mangler = gammel ? alle : alle.filter(function(s){ return !kost.urls[s]; });
  if(mangler.length === 0 || !trToken) return;
  for(let i = 0; i < mangler.length; i += 60){
    const svar = await sb.functions.invoke('kost-billede', {
      body: { action: 'hent', rolle: 'personale', token: trToken, stier: mangler.slice(i, i + 60) }
    });
    if(svar.error || !svar.data || !svar.data.urls) return;
    Object.keys(svar.data.urls).forEach(function(s){ kost.urls[s] = svar.data.urls[s]; });
  }
  kost.urlTid = Date.now();
}

function kostBillede(sti, preview, klasse){
  const boks = trEl('div', klasse || 'kostBillede');
  const kilde = preview || (sti ? kost.urls[sti] : null);
  if(kilde){
    const img = document.createElement('img');
    img.alt = '';
    img.src = kilde;
    boks.appendChild(img);
  }
  return boks;
}

// Måltid/punkt som lille symbol: eget billede, ellers ikon
function kostSymbol(ikon, sti, preview, stoerrelse){
  const boks = trEl('span', 'kostSymbol');
  if(sti || preview){
    const b = kostBillede(sti, preview, 'kostSymbolBillede');
    boks.appendChild(b);
  } else if(ikon){
    boks.appendChild(kostIkon(ikon, stoerrelse || 24, 1.8));
  }
  return boks;
}

function kostKomprimer(fil){
  return new Promise(function(resolve, reject){
    const url = URL.createObjectURL(fil);
    const img = new Image();
    img.onload = function(){
      URL.revokeObjectURL(url);
      const lang = Math.max(img.width, img.height);
      const skala = Math.min(1, KOST_MAKS_PX / lang);
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(img.width * skala));
      canvas.height = Math.max(1, Math.round(img.height * skala));
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      let kvalitet = 0.85;
      const proev = function(){
        canvas.toBlob(function(blob){
          if(!blob){ reject(new Error('Billedet kunne ikke bruges')); return; }
          if(blob.size > KOST_MAKS_BYTES && kvalitet > 0.45){ kvalitet -= 0.1; proev(); return; }
          if(blob.size > KOST_MAKS_BYTES){ reject(new Error('Billedet er for stort')); return; }
          resolve(blob);
        }, 'image/jpeg', kvalitet);
      };
      proev();
    };
    img.onerror = function(){ URL.revokeObjectURL(url); reject(new Error('Billedet kunne ikke læses')); };
    img.src = url;
  });
}

async function kostUpload(blob){
  const start = await sb.functions.invoke('kost-billede', {
    body: { action: 'upload', token: trToken, type: 'image/jpeg' }
  });
  if(start.error){
    const status = start.error.context && start.error.context.status;
    if(status === 401){ trGemToken(null); throw new Error('Du er logget ud. Log ind igen med personalekoden.'); }
    throw new Error('Kunne ikke starte upload af billedet.');
  }
  const d = start.data;
  if(!d || !d.token || !d.sti) throw new Error('Kunne ikke starte upload af billedet.');
  const op = await sb.storage.from(KOST_BUCKET).uploadToSignedUrl(d.sti, d.token, blob, { contentType: 'image/jpeg' });
  if(op.error) throw new Error('Billedet kunne ikke uploades.');
  return d.sti;
}

// Best effort: serveren sletter kun filer, som ingen bruger længere
async function kostRydFiler(stier){
  for(let i = 0; i < stier.length; i++){
    try { await sb.functions.invoke('kost-billede', { body: { action: 'slet', token: trToken, sti: stier[i] } }); }
    catch(e){ console.error(e); }
  }
}

// Knap + skjult filfelt. Kalder ved(blob, preview) med det skalerede billede.
function kostUploadKnap(tekst, ved){
  const boks = trEl('span', 'kostUploadBoks');
  const inp = document.createElement('input');
  inp.type = 'file';
  inp.accept = 'image/*';
  inp.hidden = true;
  inp.addEventListener('change', async function(){
    const fil = inp.files && inp.files[0];
    inp.value = '';
    if(!fil) return;
    try {
      const blob = await kostKomprimer(fil);
      ved(blob, URL.createObjectURL(blob));
    } catch(e){
      visToast(e && e.message ? e.message : 'Billedet kunne ikke bruges. Prøv et andet.');
    }
  });
  boks.appendChild(trKnap(tekst, 'sekundaer kostStorKnap', function(){ inp.click(); }));
  boks.appendChild(inp);
  return boks;
}

// Række af ikoner med knappen Flere
function kostIkonVaelger(valgt, visAlle, ved, skiftAlle){
  const rod = trEl('div', 'kostIkonVaelger');
  const gitter = trEl('div', 'kostIkonGitter');
  const liste = visAlle ? KOST_IKONER : KOST_IKONER.slice(0, KOST_IKON_FAST);
  liste.forEach(function(i){
    const k = trEl('button', 'kostIkonValg' + (i.navn === valgt ? ' valgt' : ''));
    k.type = 'button';
    k.setAttribute('aria-label', i.label);
    k.setAttribute('aria-pressed', i.navn === valgt ? 'true' : 'false');
    k.title = i.label;
    k.appendChild(kostIkon(i.navn, 26, 1.8));
    k.addEventListener('click', function(){ ved(i.navn); });
    gitter.appendChild(k);
  });
  const flere = trEl('button', 'kostIkonValg kostFlere', visAlle ? 'Færre' : 'Flere');
  flere.type = 'button';
  flere.addEventListener('click', skiftAlle);
  gitter.appendChild(flere);
  rod.appendChild(gitter);
  return rod;
}

// ---------- Hent ----------

async function kostHent(){
  if(!trToken || kost.henter) return;
  kost.henter = true;
  const res = await trKald('personale_kost_hent', { p_lokal_dato: kostDatoIdag() });
  kost.henter = false;
  if(res.fejl){
    kost.fejl = res.fejl;
  } else {
    kost.fejl = '';
    kost.data = res.data;
    try { await kostHentUrls(); } catch(e){ console.error(e); }
  }
  if(aktuelSide === 'traening' && trMode === 'kostplan') trTegn();
  else baSendTilSkaerm();
}

// ---------- Billeder på måltider ----------

// Eget billede, tegning (shared/tegninger.js) eller ikon, der fylder rammen ud
function kostPic(ikon, sti, preview, ikon2, klasse){
  const boks = trEl('span', 'kpPic' + (klasse ? ' ' + klasse : ''));
  const kilde = preview || (sti ? kost.urls[sti] : null);
  if(kilde){
    const img = document.createElement('img');
    img.alt = '';
    img.src = kilde;
    boks.appendChild(img);
  } else {
    boks.appendChild(tegning(ikon) || kostIkon(kostIkonFind(ikon) ? ikon : (ikon2 || 'aftensmad'), 40, 1.6));
  }
  return boks;
}

// Vælger med tegninger og "Eget billede". Bruges også af mål og præmier (maal.js).
function kostTegningVaelger(liste, valgt, ved, nytBillede){
  const gitter = trEl('div', 'kpGalleri');
  liste.forEach(function(navn){
    const k = trEl('button', 'kpGalValg' + (navn === valgt ? ' valgt' : ''));
    k.type = 'button';
    k.setAttribute('aria-pressed', navn === valgt ? 'true' : 'false');
    k.appendChild(kostPic(navn));
    k.appendChild(trEl('span', 'kpGalNavn', TEGNINGER[navn][0]));
    k.addEventListener('click', function(){ ved(navn); });
    gitter.appendChild(k);
  });
  const eget = kostUploadKnap('Eget billede', nytBillede);
  eget.classList.add('kpGalEget');
  gitter.appendChild(eget);
  return gitter;
}

function kostVisning(){
  if(!kost.visning) kost.visning = window.innerWidth >= 760 ? 'uge' : 'dag';
  return kost.visning;
}

function kostIdagNr(){ return (new Date().getDay() + 6) % 7; }

function kostSpistIdag(r){
  return kost.data.afkrydsning.some(function(a){ return a.borger_id === r.borger_id && a.regel_id === r.id; });
}

function kostSpistMaerke(){
  const m = trEl('span', 'kpSpist');
  m.setAttribute('role', 'img');
  m.setAttribute('aria-label', 'Spist i dag');
  m.title = 'Spist i dag';
  m.appendChild(moelleIkon('check', { stoerrelse: 20 }));
  return m;
}

// ---------- Listen ----------

function kostTegn(rod){
  if(!kost.data){
    if(kost.fejl){
      rod.appendChild(trEl('div', 'trFejl', kost.fejl));
      rod.appendChild(trKnap('Prøv igen', 'sekundaer', function(){ kost.fejl = ''; trTegn(); }));
    } else {
      rod.appendChild(trEl('div', 'loading', 'Henter …'));
      kostHent();
    }
    return;
  }
  kost.borger = trFilterBeboer;   // beboeren vælges øverst på siden (beboerapp.js)
  const navn = kostBorgerNavn(kost.borger);
  const regler = kostSorterRegler(kost.data.regler.filter(function(r){ return r.borger_id === kost.borger; }));

  const hoved = trEl('div', 'kpHoved');
  hoved.appendChild(trEl('h3', 'kpTitel', navn + 's kostplan'));
  const skift = trEl('div', 'kpSkift');
  skift.setAttribute('role', 'group');
  skift.setAttribute('aria-label', 'Visning');
  [['uge', 'Hele ugen'], ['dag', 'Én dag']].forEach(function(v){
    const til = kostVisning() === v[0];
    const k = trEl('button', 'kpSkiftKnap' + (til ? ' valgt' : ''), v[1]);
    k.type = 'button';
    k.setAttribute('aria-pressed', til ? 'true' : 'false');
    k.addEventListener('click', function(){ kost.visning = v[0]; trTegn(); });
    skift.appendChild(k);
  });
  hoved.appendChild(skift);
  rod.appendChild(hoved);
  rod.appendChild(trEl('p', 'kpUnder', 'Tryk på et billede for at rette. Tryk på + for at lægge noget på en tom dag.'));

  const ugentlige = regler.filter(function(r){ return r.hvornaar_type !== 'dato'; });
  if(kostVisning() === 'uge') rod.appendChild(kostUge(ugentlige));
  else kostDag(rod, ugentlige);

  const datoer = regler.filter(function(r){ return r.hvornaar_type === 'dato' && r.dato >= kostDatoIdag(); });
  if(datoer.length > 0){
    rod.appendChild(trEl('h3', 'kpTitel kpAfsnit', 'Bestemte datoer'));
    const g = trEl('div', 'kpKort');
    datoer.forEach(function(r){ g.appendChild(kostKort(r, kostHvornaarTekst(r), false)); });
    rod.appendChild(g);
  }

  rod.appendChild(kostStatus(navn, regler));

  const knapper = trEl('div', 'trKnapRække');
  knapper.appendChild(trKnap(kost.kopiAaben ? 'Luk kopiering' : 'Kopiér måltid fra en anden beboer', 'sekundaer kostStorKnap', function(){
    kost.kopiAaben = !kost.kopiAaben;
    trTegn();
  }));
  rod.appendChild(knapper);
  if(kost.kopiAaben) rod.appendChild(kostKopiPanel(navn));
  rod.appendChild(kostMaaltidTyper());
}

// Hele ugen: én række pr. måltid. Samme mad flere dage i træk bliver ét bredt billede.
// Er der to ting til samme måltid samme dag, får de hver sin linje.
function kostUge(regler){
  const ramme = trEl('div', 'kpUgeRamme');
  ramme.tabIndex = 0;
  ramme.setAttribute('role', 'group');
  ramme.setAttribute('aria-label', 'Ugens kostplan');
  const uge = trEl('div', 'kpUge');
  const idag = kostIdagNr();
  UGEDAGE.forEach(function(d, i){ uge.appendChild(trEl('div', 'kpDag' + (i === idag ? ' nu' : ''), i === idag ? 'I dag' : KOST_DAGE_KORT[d])); });

  const faste = ['morgenmad', 'frokost', 'mellemmåltid', 'aftensmad'];
  kost.data.maaltider.slice().sort(function(a, b){ return (a.sortering || 0) - (b.sortering || 0); }).forEach(function(m){
    const mine = regler.filter(function(r){ return r.maaltid_id === m.id; });
    if(mine.length === 0 && faste.indexOf(m.navn.toLowerCase()) < 0) return;
    uge.appendChild(trEl('h4', 'kpMaaltid', m.navn));
    const linjer = [[]];   // linjer[n][dag] = regel
    mine.forEach(function(r){
      const dage = UGEDAGE.map(function(d, i){ return i; }).filter(function(i){ return (r.ugedage || []).indexOf(UGEDAGE[i]) >= 0; });
      let n = 0;
      while(dage.some(function(i){ return linjer[n] && linjer[n][i]; })) n++;
      if(!linjer[n]) linjer[n] = [];
      dage.forEach(function(i){ linjer[n][i] = r; });
    });
    linjer.forEach(function(linje, n){
      for(let i = 0; i < 7;){
        const r = linje[i];
        let bredde = 1;
        if(r) while(i + bredde < 7 && linje[i + bredde] === r) bredde++;
        const felt = r ? kostUgeFelt(r, bredde, i <= idag && i + bredde > idag) : (n === 0 ? kostPlusFelt(m, i) : trEl('span'));
        felt.style.gridColumn = 'span ' + bredde;
        uge.appendChild(felt);
        i += bredde;
      }
    });
  });
  ramme.appendChild(uge);
  return ramme;
}

function kostUgeFelt(r, bredde, medIdag){
  const b = tegningForMaaltid(r);
  const k = trEl('button', 'kpFelt' + (bredde > 2 ? ' bred' : ''));
  k.type = 'button';
  k.setAttribute('aria-label', 'Ret ' + r.maaltid.navn + ', ' + kostHvornaarTekst(r) + ': ' + r.punkter.map(function(p){ return p.navn; }).join(', '));
  k.appendChild(kostPic(b.ikon, b.sti, null, r.maaltid.ikon));
  const t = trEl('span', 'kpFeltTekst', b.navn);
  const rest = r.punkter.filter(function(p){ return p.navn !== b.navn; }).map(function(p){ return kostLilleStart(p.navn); }).join(', ');
  if(rest) t.appendChild(trEl('small', null, rest));
  k.appendChild(t);
  if(medIdag && kostSpistIdag(r)) k.appendChild(kostSpistMaerke());
  k.addEventListener('click', function(){ kostRedigerRegel(r); });
  return k;
}

function kostPlusFelt(m, dag){
  const k = trEl('button', 'kpPlus', '+');
  k.type = 'button';
  k.setAttribute('aria-label', 'Tilføj ' + m.navn.toLowerCase() + ' ' + UGEDAGE[dag].toLowerCase());
  k.addEventListener('click', function(){ kostNyRegel(m.id, UGEDAGE[dag]); });
  return k;
}

// Dage som knapper. Fælles for kostplan og mål.
function kostDagValg(erValgt, ved){
  const rk = trEl('div', 'kpDagValg');
  UGEDAGE.forEach(function(d, i){
    const k = trEl('button', 'kpDagKnap' + (erValgt(d, i) ? ' valgt' : ''), KOST_DAGE_KORT[d]);
    k.type = 'button';
    k.setAttribute('aria-label', d);
    k.setAttribute('aria-pressed', erValgt(d, i) ? 'true' : 'false');
    k.addEventListener('click', function(){ ved(d, i, k); });
    rk.appendChild(k);
  });
  return rk;
}

function kostDag(rod, regler){
  if(kost.dag == null) kost.dag = kostIdagNr();
  rod.appendChild(kostDagValg(function(d, i){ return i === kost.dag; }, function(d, i){ kost.dag = i; trTegn(); }));
  const dag = UGEDAGE[kost.dag];
  const liste = regler.filter(function(r){ return (r.ugedage || []).indexOf(dag) >= 0; })
    .sort(function(a, b){ return (a.maaltid.sortering || 0) - (b.maaltid.sortering || 0); });
  const g = trEl('div', 'kpKort');
  liste.forEach(function(r){ g.appendChild(kostKort(r, kostHvornaarTekst(r), kost.dag === kostIdagNr() && kostSpistIdag(r))); });
  const ny = trEl('button', 'kpNyt');
  ny.type = 'button';
  ny.appendChild(trEl('b', null, '+'));
  ny.appendChild(trEl('span', null, 'Tilføj måltid ' + dag.toLowerCase()));
  ny.addEventListener('click', function(){ kostNyRegel(null, dag); });
  g.appendChild(ny);
  rod.appendChild(g);
}

function kostKort(r, naar, spist){
  const b = tegningForMaaltid(r);
  const kort = trEl('article', 'kpStort');
  const top = trEl('div', 'kpStortTop');
  top.appendChild(kostPic(b.ikon, b.sti, null, r.maaltid.ikon));
  if(spist) top.appendChild(kostSpistMaerke());
  kort.appendChild(top);
  const ind = trEl('div', 'kpStortInd');
  ind.appendChild(trEl('p', 'kpMeta', r.maaltid.navn));
  ind.appendChild(trEl('h4', 'kpStortNavn', b.navn));
  const ul = trEl('ul', 'kpListe');
  r.punkter.forEach(function(p){
    const li = trEl('li', null, p.navn);
    if(p.maengde) li.appendChild(trEl('span', null, p.maengde));
    ul.appendChild(li);
  });
  ind.appendChild(ul);
  const ned = trEl('div', 'kpNed');
  ned.appendChild(trEl('span', 'kpMeta', naar));
  const ret = beskedKnap('Ret', null, 'kpRet', function(){ kostRedigerRegel(r); });
  ret.setAttribute('aria-label', 'Ret ' + kostTitel(r));
  ned.appendChild(ret);
  ind.appendChild(ned);
  kort.appendChild(ind);
  return kort;
}

function kostSidstAendret(regler){
  let nyeste = null;
  regler.forEach(function(r){
    if(!nyeste || r.opdateret_tidspunkt > nyeste.opdateret_tidspunkt) nyeste = r;
  });
  if(!nyeste) return '';
  const d = new Date(nyeste.opdateret_tidspunkt);   // lokal tid i browseren
  return 'Sidst ændret ' + d.getDate() + '. ' + KOST_MAANEDER[d.getMonth()] + ' ' + d.getFullYear() + ' af ' + nyeste.opdateret_af;
}

function kostStatus(navn, regler){
  const kort = trEl('div', 'kort kostStatus');
  const sidst = kostSidstAendret(regler);
  if(sidst) kort.appendChild(trEl('p', 'trMeta', sidst));
  const idag = kostDatoIdag();
  const iDag = regler.filter(function(r){ return kostGaelder(r, idag); });
  const marker = kost.data.afkrydsning.filter(function(a){ return a.borger_id === kost.borger; });
  const antalFulgt = iDag.filter(function(r){ return marker.some(function(a){ return a.regel_id === r.id; }); }).length;
  let tekst;
  if(iDag.length === 0) tekst = navn + ' har ingen måltider på planen i dag.';
  else if(antalFulgt === iDag.length) tekst = navn + ' har fulgt planen i dag.';
  else if(antalFulgt === 0) tekst = navn + ' har ikke markeret noget i dag endnu.';
  else tekst = navn + ' har fulgt ' + antalFulgt + ' af ' + iDag.length + ' måltider i dag.';
  kort.appendChild(trEl('p', 'kostStatusTekst', tekst));
  return kort;
}

// ---------- Kopiér fra en anden borger ----------

function kostKopiPanel(tilNavn){
  const kort = trEl('div', 'kort');
  kort.appendChild(trEl('h3', null, 'Kopiér til ' + tilNavn));
  kort.appendChild(trEl('p', 'trMeta', 'Vælg et måltid. Kopien åbnes, så du kan rette den.'));
  let fandt = false;
  beboereListe.forEach(function(b){
    if(b.id === kost.borger) return;
    const liste = kostSorterRegler(kost.data.regler.filter(function(r){ return r.borger_id === b.id; }));
    if(liste.length === 0) return;
    fandt = true;
    kort.appendChild(trEl('h4', 'kostKopiBorger', b.navn));
    liste.forEach(function(r){
      const rk = trEl('div', 'kostKopiRække');
      const tekst = trEl('div', 'kostKopiTekst');
      tekst.appendChild(trEl('div', 'trProgramNavn', kostTitel(r)));
      tekst.appendChild(trEl('div', 'trMeta', r.punkter.map(function(p){
        return p.navn + (p.maengde ? ' (' + p.maengde + ')' : '');
      }).join(', ')));
      rk.appendChild(tekst);
      rk.appendChild(trKnap('Kopiér', 'sekundaer', function(){ kostKopier(r); }));
      kort.appendChild(rk);
    });
  });
  if(!fandt) kort.appendChild(trEl('p', 'trMeta', 'De andre beboere har ingen måltider at kopiere.'));
  return kort;
}

async function kostKopier(r){
  const navn = trMitNavn();
  if(!navn){ visToast('Skriv dit navn øverst først.'); return; }
  const res = await trKald('personale_kost_kopier_regel', {
    p_regel_id: r.id, p_til_borger: kost.borger, p_navn: navn, p_lokal_dato: kostDatoIdag()
  });
  if(res.fejl){ visToast(res.fejl); return; }
  await kostHent();
  const ny = kost.data ? kost.data.regler.find(function(x){ return x.id === res.data; }) : null;
  kost.kopiAaben = false;
  if(ny){ kostRedigerRegel(ny); visToast('Måltidet er kopieret. Ret det, hvis noget skal være anderledes.', 3500); }
  else trTegn();
}

// ---------- Måltidstyper ----------

function kostMaaltidTyper(){
  const kort = trEl('div', 'kort');
  kort.appendChild(trEl('h3', null, 'Måltidstyper'));
  kort.appendChild(trEl('p', 'trMeta', 'Listen over måltider er jeres egen. Rettelser af ikon eller billede gælder alle beboere.'));
  kost.data.maaltider.forEach(function(m){
    const rk = trEl('div', 'kostKopiRække');
    const tekst = trEl('div', 'kostRegelHoved');
    tekst.appendChild(kostSymbol(m.ikon, m.billede_sti, null, 24));
    tekst.appendChild(trEl('span', 'trProgramNavn', m.navn));
    rk.appendChild(tekst);
    const ret = trEl('button', 'kostIkonKnap');
    ret.type = 'button';
    ret.setAttribute('aria-label', 'Ret måltidstypen ' + m.navn);
    ret.appendChild(moelleIkon('rediger', { stoerrelse: 22 }));
    ret.addEventListener('click', function(){ kostAabnDialog(m, null); });
    rk.appendChild(ret);
    kort.appendChild(rk);
  });
  const ny = trKnap('Ny måltidstype', 'sekundaer kostStorKnap', function(){ kostAabnDialog(null, null); });
  ny.style.marginTop = '10px';
  kort.appendChild(ny);
  return kort;
}

// Dialog: ny eller ret måltidstype (navn + ikon eller billede)
function kostAabnDialog(maaltid, efterGem){
  kost.dialog = {
    id: maaltid ? maaltid.id : null,
    navn: maaltid ? maaltid.navn : '',
    ikon: maaltid ? maaltid.ikon : 'aftensmad',
    sti: maaltid ? maaltid.billede_sti : null,
    blob: null, preview: null,
    fane: maaltid && maaltid.billede_sti ? 'billede' : 'ikon',
    visAlle: false, fejl: '', gemmer: false,
    origSti: maaltid ? maaltid.billede_sti : null,
    efterGem: efterGem
  };
  kostTegnDialog();
}

function kostLukDialog(){
  const d = kost.dialog;
  if(d && d.preview){ try { URL.revokeObjectURL(d.preview); } catch(e){ /* ignorer */ } }
  kost.dialog = null;
  const e = document.getElementById('kostDialog');
  if(e) e.parentNode.removeChild(e);
  document.body.classList.remove('kostDialogAaben');
}

function kostTegnDialog(){
  const d = kost.dialog;
  let lag = document.getElementById('kostDialog');
  if(!d){ if(lag) kostLukDialog(); return; }
  if(!lag){
    lag = trEl('div', 'kostDialogLag');
    lag.id = 'kostDialog';
    lag.setAttribute('role', 'dialog');
    lag.setAttribute('aria-modal', 'true');
    lag.setAttribute('aria-label', d.id ? 'Ret måltidstype' : 'Ny måltidstype');
    document.body.appendChild(lag);
    document.body.classList.add('kostDialogAaben');
  }
  lag.textContent = '';
  const boks = trEl('div', 'kostDialogBoks');
  boks.appendChild(trEl('h3', null, d.id ? 'Ret måltidstype' : 'Nyt måltid'));

  const nRække = trEl('div', 'formRække');
  nRække.appendChild(trEl('label', null, 'Navn'));
  const nInput = document.createElement('input');
  nInput.type = 'text';
  nInput.maxLength = 40;
  nInput.value = d.navn;
  nInput.placeholder = 'Fx Julefrokost';
  nInput.addEventListener('input', function(){ d.navn = nInput.value; });
  nRække.appendChild(nInput);
  boks.appendChild(nRække);

  boks.appendChild(kostBilledeValg({
    fane: d.fane, ikon: d.ikon, sti: d.sti, preview: d.preview, visAlle: d.visAlle,
    skiftFane: function(f){ d.fane = f; kostTegnDialog(); },
    vaelgIkon: function(n){ d.ikon = n; d.fane = 'ikon'; kostTegnDialog(); },
    skiftAlle: function(){ d.visAlle = !d.visAlle; kostTegnDialog(); },
    nytBillede: function(blob, preview){
      if(d.preview){ try { URL.revokeObjectURL(d.preview); } catch(e){ /* ignorer */ } }
      d.blob = blob; d.preview = preview; d.fane = 'billede'; kostTegnDialog();
    },
    fjernBillede: function(){
      if(d.preview){ try { URL.revokeObjectURL(d.preview); } catch(e){ /* ignorer */ } }
      d.blob = null; d.preview = null; d.sti = null; d.fane = 'ikon'; kostTegnDialog();
    }
  }));

  if(d.fejl) boks.appendChild(trEl('div', 'trFejl', d.fejl));

  const knapper = trEl('div', 'trKnapRække');
  const gem = trKnap(d.gemmer ? 'Gemmer …' : 'Gem', 'knapGuld kostStorKnap', kostGemDialog);
  gem.disabled = d.gemmer;
  knapper.appendChild(gem);
  knapper.appendChild(trKnap('Annuller', 'sekundaer kostStorKnap', kostLukDialog));
  if(d.id){
    const slet = trKnap('Slet måltidstype', 'sekundaer kostStorKnap kostSlet', kostSletDialog);
    knapper.appendChild(slet);
  }
  boks.appendChild(knapper);
  lag.appendChild(boks);
}

// Fælles blok: "Billede til måltidet" med skift mellem Ikon og Eget billede
function kostBilledeValg(o){
  const blok = trEl('div', 'formRække kostBilledeBlok');
  blok.appendChild(trEl('label', null, 'Billede til måltidet'));
  const skifter = trEl('div', 'kostSkifter');
  [['ikon', 'Ikon'], ['billede', 'Eget billede']].forEach(function(p){
    const k = trEl('button', 'kostSkifterKnap' + (o.fane === p[0] ? ' til' : ''), p[1]);
    k.type = 'button';
    k.setAttribute('aria-pressed', o.fane === p[0] ? 'true' : 'false');
    k.addEventListener('click', function(){ o.skiftFane(p[0]); });
    skifter.appendChild(k);
  });
  blok.appendChild(skifter);
  if(o.fane === 'ikon'){
    blok.appendChild(kostIkonVaelger(o.ikon, o.visAlle, o.vaelgIkon, o.skiftAlle));
  } else {
    if(o.sti || o.preview){
      blok.appendChild(kostBillede(o.sti, o.preview, 'trForhaandsvisning'));
    }
    const r = trEl('div', 'trKnapRække');
    r.appendChild(kostUploadKnap(o.sti || o.preview ? 'Skift billede' : 'Upload eget billede', o.nytBillede));
    if(o.sti || o.preview) r.appendChild(trKnap('Fjern billede', 'sekundaer kostStorKnap', o.fjernBillede));
    blok.appendChild(r);
    blok.appendChild(trEl('div', 'trHjaelp', KOST_HJAELP_BILLEDE));
  }
  return blok;
}

async function kostGemDialog(){
  const d = kost.dialog;
  if(!d || d.gemmer) return;
  const navn = d.navn.trim();
  if(!navn){ d.fejl = 'Giv måltidet et navn.'; kostTegnDialog(); return; }
  if(d.fane === 'billede' && !d.sti && !d.blob){ d.fejl = 'Vælg et billede, eller skift til Ikon.'; kostTegnDialog(); return; }
  d.gemmer = true; d.fejl = '';
  kostTegnDialog();
  try {
    let sti = d.fane === 'billede' ? d.sti : null;
    if(d.fane === 'billede' && d.blob) sti = await kostUpload(d.blob);
    const res = await trKald('personale_kost_gem_maaltid', {
      p_id: d.id, p_navn: navn, p_ikon: d.fane === 'ikon' ? d.ikon : null, p_billede_sti: sti
    });
    if(res.fejl) throw new Error(res.fejl);
    if(d.origSti && d.origSti !== sti) kostRydFiler([d.origSti]);
    const efter = d.efterGem;
    kostLukDialog();
    await kostHent();
    if(efter) efter(res.data);
    else trTegn();
    visToast('Måltidstypen er gemt');
  } catch(e){
    if(kost.dialog){ kost.dialog.gemmer = false; kost.dialog.fejl = e && e.message ? e.message : 'Noget gik galt.'; kostTegnDialog(); }
  }
}

async function kostSletDialog(){
  const d = kost.dialog;
  if(!d || !d.id) return;
  if(!window.confirm('Slette måltidstypen "' + d.navn + '"? Det kan kun lade sig gøre, hvis ingen måltider bruger den.')) return;
  const res = await trKald('personale_kost_slet_maaltid', { p_id: d.id });
  if(res.fejl){ d.fejl = res.fejl.indexOf('bruges') >= 0 ? 'Måltidstypen bruges på en kostplan og kan ikke slettes.' : res.fejl; kostTegnDialog(); return; }
  if(d.origSti) kostRydFiler([d.origSti]);
  kostLukDialog();
  await kostHent();
  visToast('Måltidstypen er slettet');
}

// ---------- Ny regel / ret regel ----------

function kostNyKladdePunkt(){
  return { navn: '', maengde: '', ikon: null, sti: null, blob: null, preview: null, aaben: false, visAlle: false };
}

function kostKladdeFraMaaltid(k, m){
  k.maaltid_id = m ? m.id : '';
  k.maaltFane = m && m.billede_sti ? 'billede' : 'ikon';
  k.maaltIkon = m ? m.ikon : 'aftensmad';
  k.maaltSti = m ? m.billede_sti : null;
  k.maaltBlob = null; k.maaltPreview = null;
  k.maaltOrigIkon = m ? m.ikon : null; k.maaltOrigSti = m ? m.billede_sti : null;
  k.maaltAlle = false;
}

// maaltidId og dag er valgt på forhånd, når der trykkes på et +
function kostNyRegel(maaltidId, dag){
  if(!kost.data || !kost.borger) return;
  const k = {
    id: null, borger_id: kost.borger,
    modus: 'dage', dage: dag ? [dag] : [], dato: '',
    visSkift: false,
    punkter: [kostNyKladdePunkt()],
    origStier: [], fejl: '', fokus: null
  };
  kostKladdeFraMaaltid(k, maaltidId ? kostMaaltid(maaltidId) : null);
  if(maaltidId) k.fokus = 0;
  kost.kladde = k;
  trMode = 'regelForm';
  trTegn();
  window.scrollTo(0, 0);
}

function kostRedigerRegel(r){
  const k = {
    id: r.id, borger_id: r.borger_id,
    modus: r.hvornaar_type === 'dato' ? 'dato' : 'dage',
    dage: (r.ugedage || []).slice(), dato: r.dato || '',
    visSkift: false,
    punkter: r.punkter.map(function(p){
      return { navn: p.navn, maengde: p.maengde || '', ikon: p.ikon, sti: p.billede_sti, blob: null, preview: null, aaben: false, visAlle: false };
    }),
    origDage: (r.ugedage || []).slice(), origMaaltid: r.maaltid_id,
    origStier: r.punkter.map(function(p){ return p.billede_sti; }).filter(Boolean),
    fejl: '', fokus: null
  };
  kostKladdeFraMaaltid(k, r.maaltid);
  k.maaltid_id = r.maaltid_id;
  kost.kladde = k;
  trMode = 'regelForm';
  trTegn();
  window.scrollTo(0, 0);
}

function kostLukForm(){
  const k = kost.kladde;
  if(k){
    if(k.maaltPreview){ try { URL.revokeObjectURL(k.maaltPreview); } catch(e){ /* ignorer */ } }
    k.punkter.forEach(function(p){ if(p.preview){ try { URL.revokeObjectURL(p.preview); } catch(e){ /* ignorer */ } } });
  }
  kost.kladde = null;
  trMode = 'kostplan';
  trTegn();
}

// Lille tekstlink (mindst 44 px høj trykflade)
function kostLink(tekst, ved){
  const l = trEl('button', 'kostLink', tekst);
  l.type = 'button';
  l.addEventListener('click', ved);
  return l;
}

function kostTrinHoved(nr, tekst){
  const h = trEl('h3', 'kostTrinTitel');
  h.appendChild(trEl('span', 'kostTrinNr', String(nr)));
  h.appendChild(document.createTextNode(tekst));
  return h;
}

// Én skærm, tre trin: 1 måltid, 2 dage, 3 hvad og hvor meget
function kostTegnForm(rod){
  const k = kost.kladde;
  if(!k || !kost.data){ trMode = 'kostplan'; kostTegn(rod); return; }

  const kort = trEl('div', 'kort kostForm');
  kort.appendChild(trEl('h3', 'kostFormTitel', k.id ? 'Ret måltid' : 'Nyt måltid'));
  kort.appendChild(trEl('p', 'trMeta', 'Til: ' + kostBorgerNavn(k.borger_id)));

  // ---- Trin 1: måltid ----
  kort.appendChild(kostTrinHoved(1, 'Hvilket måltid?'));
  const gitter = trEl('div', 'kostMaaltidGitter');
  kost.data.maaltider.forEach(function(m){
    const valgt = m.id === k.maaltid_id;
    const knap = trEl('button', 'kostMaaltidKnap' + (valgt ? ' valgt' : ''));
    knap.type = 'button';
    knap.setAttribute('aria-pressed', valgt ? 'true' : 'false');
    knap.appendChild(kostSymbol(valgt ? k.maaltIkon : m.ikon, valgt ? k.maaltSti : m.billede_sti, valgt ? k.maaltPreview : null, 26));
    knap.appendChild(trEl('span', 'kostMaaltidNavn', kostBryd(m.navn)));
    knap.addEventListener('click', function(){ kostVaelgMaaltid(m.id); });
    gitter.appendChild(knap);
  });
  const nyt = trEl('button', 'kostMaaltidKnap kostNytMaaltid');
  nyt.type = 'button';
  nyt.appendChild(trEl('span', 'kostPlus', '+'));
  nyt.appendChild(trEl('span', 'kostMaaltidNavn', 'Nyt måltid'));
  nyt.addEventListener('click', function(){ kostAabnDialog(null, function(id){ kostVaelgMaaltid(id); }); });
  gitter.appendChild(nyt);
  kort.appendChild(gitter);

  if(k.maaltid_id){
    kort.appendChild(kostLink(k.visSkift ? 'Skjul ikon og billede' : 'Skift ikon eller billede', function(){ k.visSkift = !k.visSkift; trTegn(); }));
    if(k.visSkift){
      kort.appendChild(kostBilledeValg({
        fane: k.maaltFane, ikon: k.maaltIkon, sti: k.maaltSti, preview: k.maaltPreview, visAlle: k.maaltAlle,
        skiftFane: function(f){ k.maaltFane = f; trTegn(); },
        vaelgIkon: function(n){ k.maaltIkon = n; k.maaltFane = 'ikon'; trTegn(); },
        skiftAlle: function(){ k.maaltAlle = !k.maaltAlle; trTegn(); },
        nytBillede: function(blob, preview){
          if(k.maaltPreview){ try { URL.revokeObjectURL(k.maaltPreview); } catch(e){ /* ignorer */ } }
          k.maaltBlob = blob; k.maaltPreview = preview; k.maaltFane = 'billede'; trTegn();
        },
        fjernBillede: function(){
          if(k.maaltPreview){ try { URL.revokeObjectURL(k.maaltPreview); } catch(e){ /* ignorer */ } }
          k.maaltBlob = null; k.maaltPreview = null; k.maaltSti = null; k.maaltFane = 'ikon'; trTegn();
        }
      }));
      kort.appendChild(trEl('div', 'trHjaelp', 'Ikon og billede gælder dette måltid hos alle beboere.'));
    }
  }

  // ---- Trin 2: dage ----
  kort.appendChild(kostTrinHoved(2, 'Hvilke dage?'));
  if(k.modus === 'dage'){
    kort.appendChild(kostDagValg(function(d){ return k.dage.indexOf(d) >= 0; }, function(d, nr, b){
      const i = k.dage.indexOf(d);
      if(i >= 0) k.dage.splice(i, 1); else k.dage.push(d);
      b.classList.toggle('valgt', i < 0);
      b.setAttribute('aria-pressed', i < 0 ? 'true' : 'false');
      kostTegnOverlap(document.getElementById('kostOverlap'), k);
    }));
    const overlap = trEl('div');
    overlap.id = 'kostOverlap';
    kostTegnOverlap(overlap, k);
    const links = trEl('div', 'kostLinkRække');
    links.appendChild(kostLink('Alle dage', function(){ k.dage = UGEDAGE.slice(); trTegn(); }));
    links.appendChild(kostLink('Bestemt dato', function(){ k.modus = 'dato'; trTegn(); }));
    kort.appendChild(links);
    kort.appendChild(overlap);
  } else {
    const dInput = document.createElement('input');
    dInput.type = 'date';
    dInput.className = 'kostDatoFelt';
    dInput.value = k.dato;
    dInput.setAttribute('aria-label', 'Dato');
    dInput.addEventListener('input', function(){ k.dato = dInput.value; });
    kort.appendChild(dInput);
    kort.appendChild(kostLink('Vælg ugedage i stedet', function(){ k.modus = 'dage'; trTegn(); }));
  }

  // ---- Trin 3: hvad og hvor meget ----
  kort.appendChild(kostTrinHoved(3, 'Hvad er der på tallerkenen?'));
  k.punkter.forEach(function(p, i){ kort.appendChild(kostPunktRække(k, p, i)); });
  kort.appendChild(kostLink('Tilføj mere', function(){
    k.punkter.push(kostNyKladdePunkt());
    k.fokus = k.punkter.length - 1;
    trTegn();
  }));

  if(k.fejl) kort.appendChild(trEl('div', 'trFejl', k.fejl));

  const gem = trKnap(kost.gemmer ? 'Gemmer …' : 'Vis hos ' + kostBorgerNavn(k.borger_id), 'knapGuld kostGemStor', kostGemRegel);
  gem.disabled = kost.gemmer;
  kort.appendChild(gem);
  const under = trEl('div', 'kostLinkRække kostMidt');
  under.appendChild(kostLink('Annuller', kostLukForm));
  if(k.id) under.appendChild(kostLink('Slet måltid', kostSletRegel));
  kort.appendChild(under);
  rod.appendChild(kort);

  if(k.fokus != null){
    const nr = k.fokus;
    k.fokus = null;
    setTimeout(function(){
      const felt = document.getElementById('kostPunktNavn' + nr);
      if(felt) felt.focus();
    }, 0);
  }
}

// Ligger der allerede noget andet til samme måltid på de valgte dage?
// Dage, hvor begge dele stod i forvejen, spørges der ikke om.
function kostOverlap(k){
  if(k.modus !== 'dage' || !k.maaltid_id) return [];
  return kost.data.regler.map(function(r){
    if(r.id === k.id || r.borger_id !== k.borger_id || r.maaltid_id !== k.maaltid_id || r.hvornaar_type === 'dato') return null;
    const dage = (r.ugedage || []).filter(function(d){
      return k.dage.indexOf(d) >= 0 && !(k.origMaaltid === k.maaltid_id && k.origDage.indexOf(d) >= 0);
    });
    return dage.length > 0 ? { regel: r, dage: dage } : null;
  }).filter(Boolean);
}

function kostTegnOverlap(boks, k){
  if(!boks) return;
  boks.textContent = '';
  const l = kostOverlap(k);
  if(l.length === 0) return;
  const label = trEl('label', 'kpOverlap');
  const felt = document.createElement('input');
  felt.type = 'checkbox';
  felt.checked = k.skift !== false;
  felt.addEventListener('change', function(){ k.skift = felt.checked; });
  label.appendChild(felt);
  label.appendChild(trEl('span', null, 'Skift ' + l.map(function(o){
    return tegningForMaaltid(o.regel).navn + ' (' + kostHvornaarTekst({ ugedage: o.dage }).toLowerCase() + ')';
  }).join(' og ') + ' ud. Uden flueben kommer begge dele til at stå på planen.'));
  boks.appendChild(label);
}

// Tager dagene væk fra det, der stod der før. Er der ingen dage tilbage, slettes det.
async function kostSkiftUd(liste, navn){
  for(const o of liste){
    const r = o.regel;
    const rest = r.ugedage.filter(function(d){ return o.dage.indexOf(d) < 0; });
    const res = rest.length === 0
      ? await trKald('personale_kost_slet_regel', { p_regel_id: r.id, p_lokal_dato: kostDatoIdag() })
      : await trKald('personale_kost_gem_regel', {
          p_regel_id: r.id, p_borger_id: r.borger_id, p_maaltid_id: r.maaltid_id, p_ugedage: rest, p_dato: null,
          p_punkter: r.punkter.map(function(p){ return { navn: p.navn, maengde: p.maengde || null, ikon: p.ikon, billede_sti: p.billede_sti }; }),
          p_navn: navn, p_lokal_dato: kostDatoIdag()
        });
    if(res.fejl) return false;
  }
  return true;
}

function kostVaelgMaaltid(id){
  const k = kost.kladde;
  const m = kostMaaltid(id);
  if(!k || !m) return;
  if(k.maaltPreview){ try { URL.revokeObjectURL(k.maaltPreview); } catch(e){ /* ignorer */ } }
  kostKladdeFraMaaltid(k, m);
  trTegn();
}

function kostPunktRække(k, p, i){
  const boks = trEl('div', 'kpPunkt');
  // Er der ikke valgt et billede, følger tegningen det, der bliver skrevet
  const billede = trEl('button', 'kpPunktBillede');
  billede.type = 'button';
  billede.setAttribute('aria-expanded', p.aaben ? 'true' : 'false');
  billede.setAttribute('aria-label', 'Vælg billede (punkt ' + (i + 1) + ')');
  const tegnBillede = function(){
    billede.textContent = '';
    const ikon = p.ikon || tegningGaet(p.navn);
    if(ikon || p.sti || p.preview) billede.appendChild(kostPic(ikon, p.sti, p.preview));
    billede.appendChild(trEl('span', 'kpPunktSkift', ikon || p.sti || p.preview ? 'Skift' : 'Billede'));
  };
  tegnBillede();
  billede.addEventListener('click', function(){ p.aaben = !p.aaben; trTegn(); });
  boks.appendChild(billede);

  const felter = trEl('div', 'kpPunktFelter');
  const nav = document.createElement('input');
  nav.type = 'text';
  nav.id = 'kostPunktNavn' + i;
  nav.maxLength = 60;
  nav.value = p.navn;
  nav.placeholder = 'Hvad, fx Havregrød';
  nav.setAttribute('aria-label', 'Hvad (punkt ' + (i + 1) + ')');
  nav.addEventListener('input', function(){ p.navn = nav.value; tegnBillede(); });
  felter.appendChild(nav);
  const maengde = document.createElement('input');
  maengde.type = 'text';
  maengde.maxLength = 40;
  maengde.value = p.maengde;
  maengde.placeholder = 'Hvor meget (valgfrit)';
  maengde.setAttribute('aria-label', 'Hvor meget (punkt ' + (i + 1) + ')');
  maengde.addEventListener('input', function(){ p.maengde = maengde.value; });
  felter.appendChild(maengde);
  boks.appendChild(felter);

  const slet = trEl('button', 'kostIkonKnap');
  slet.type = 'button';
  slet.setAttribute('aria-label', 'Slet punkt ' + (i + 1));
  slet.appendChild(moelleIkon('slet', { stoerrelse: 22 }));
  slet.addEventListener('click', function(){
    if(p.preview){ try { URL.revokeObjectURL(p.preview); } catch(e){ /* ignorer */ } }
    k.punkter.splice(i, 1);
    if(k.punkter.length === 0) k.punkter.push(kostNyKladdePunkt());
    trTegn();
  });
  boks.appendChild(slet);

  if(p.aaben){
    const panel = trEl('div', 'kpPunktPanel');
    const ryd = function(){ if(p.preview){ try { URL.revokeObjectURL(p.preview); } catch(e){ /* ignorer */ } } p.preview = null; p.blob = null; p.sti = null; };
    panel.appendChild(kostTegningVaelger(TEGN_MAD, p.sti || p.preview ? null : (p.ikon || tegningGaet(p.navn)), function(n){
      ryd();
      p.ikon = n;
      if(!p.navn.trim()) p.navn = TEGNINGER[n][0];
      p.aaben = false;
      trTegn();
    }, function(blob, preview){
      ryd();
      p.ikon = null; p.blob = blob; p.preview = preview; p.aaben = false;
      trTegn();
    }));
    panel.appendChild(trEl('div', 'trHjaelp', KOST_HJAELP_BILLEDE));
    boks.appendChild(panel);
  }
  return boks;
}

async function kostGemRegel(){
  const k = kost.kladde;
  if(!k || kost.gemmer) return;
  const navn = trMitNavn();
  const punkter = k.punkter.filter(function(p){ return p.navn.trim() || p.maengde.trim(); });
  let fejl = '';
  if(!navn) fejl = 'Skriv dit navn øverst på siden.';
  else if(!k.maaltid_id) fejl = 'Trin 1: vælg et måltid.';
  else if(k.modus === 'dage' && k.dage.length === 0) fejl = 'Trin 2: vælg mindst én dag.';
  else if(k.modus === 'dato' && !k.dato) fejl = 'Trin 2: vælg en dato.';
  else if(punkter.length === 0) fejl = 'Trin 3: skriv mindst ét punkt.';
  else if(punkter.some(function(p){ return !p.navn.trim(); })) fejl = 'Trin 3: alle rækker skal have noget i "Hvad".';
  if(fejl){ k.fejl = fejl; trTegn(); return; }

  kost.gemmer = true; k.fejl = '';
  trTegn();
  try {
    // 1. Måltidets ikon/billede (gælder alle regler med måltidet) — kun hvis det er ændret
    let maaltSti = k.maaltFane === 'billede' ? k.maaltSti : null;
    if(k.maaltFane === 'billede' && k.maaltBlob) maaltSti = await kostUpload(k.maaltBlob);
    const maaltIkon = k.maaltFane === 'ikon' ? k.maaltIkon : null;
    const aendret = maaltSti !== k.maaltOrigSti || (maaltSti == null && maaltIkon !== k.maaltOrigIkon);
    if(aendret){
      const m = kostMaaltid(k.maaltid_id);
      const r1 = await trKald('personale_kost_gem_maaltid', {
        p_id: k.maaltid_id, p_navn: m ? m.navn : '', p_ikon: maaltIkon, p_billede_sti: maaltSti
      });
      if(r1.fejl) throw new Error(r1.fejl);
    }
    // 2. Billeder til punkterne
    const udPunkter = [];
    for(let i = 0; i < punkter.length; i++){
      const p = punkter[i];
      let sti = p.sti;
      if(p.blob) sti = await kostUpload(p.blob);
      udPunkter.push({
        navn: p.navn.trim(), maengde: p.maengde.trim() || null,
        ikon: sti ? null : (p.ikon || tegningGaet(p.navn)), billede_sti: sti
      });
    }
    // 3. Selve reglen
    const res = await trKald('personale_kost_gem_regel', {
      p_regel_id: k.id, p_borger_id: k.borger_id, p_maaltid_id: k.maaltid_id,
      p_ugedage: k.modus === 'dage' ? k.dage : null,
      p_dato: k.modus === 'dato' ? k.dato : null,
      p_punkter: udPunkter, p_navn: navn, p_lokal_dato: kostDatoIdag()
    });
    if(res.fejl) throw new Error(res.fejl);
    const skift = k.skift !== false ? kostOverlap(k) : [];
    const skiftet = await kostSkiftUd(skift, navn);

    const nye = udPunkter.map(function(p){ return p.billede_sti; }).filter(Boolean);
    const gamle = k.origStier.filter(function(s){ return nye.indexOf(s) < 0; });
    if(k.maaltOrigSti && k.maaltOrigSti !== maaltSti) gamle.push(k.maaltOrigSti);
    skift.forEach(function(o){ o.regel.punkter.forEach(function(p){ if(p.billede_sti) gamle.push(p.billede_sti); }); });
    kost.gemmer = false;
    kost.borger = k.borger_id;
    kostLukForm();
    await kostHent();
    if(skiftet) visToast('Nu kan ' + kostBorgerNavn(kost.borger) + ' se det');
    else visToast('Måltidet er gemt, men det gamle står der stadig. Ret eller slet det selv.', 5000);
    if(gamle.length > 0) kostRydFiler(gamle);
  } catch(e){
    kost.gemmer = false;
    if(kost.kladde){ kost.kladde.fejl = e && e.message ? e.message : 'Noget gik galt.'; trTegn(); }
  }
}

async function kostSletRegel(){
  const k = kost.kladde;
  if(!k || !k.id) return;
  const ja = await bekraeftDialog('Slet måltidet?', 'Det forsvinder fra planen på alle sine dage. Point og medaljer, ' + kostBorgerNavn(k.borger_id) + ' allerede har fået, bliver stående.', 'Ja, slet');
  if(!ja || kost.kladde !== k) return;
  const res = await trKald('personale_kost_slet_regel', { p_regel_id: k.id, p_lokal_dato: kostDatoIdag() });
  if(res.fejl){ k.fejl = res.fejl; trTegn(); return; }
  const gamle = k.origStier.slice();
  kostLukForm();
  await kostHent();
  visToast('Måltidet er slettet');
  if(gamle.length > 0) kostRydFiler(gamle);
}
