// ==================================================================
// BEBOERAPP — personalets side: vælg en beboer, ret appen, se skærmen imens
// ==================================================================
// Hører til fanen Beboerapp i index.html (tr*-funktionerne), kostplan.js og maal.js.
//
// Forside og Min dag rettes i en KLADDE pr. beboer. Beboeren ser intet, før der trykkes
// "Vis hos …". Træning, kostplan, mål, præmier og kode gemmes hver for sig som hidtil.
//
// Skærmen ved siden af er den rigtige beboerapp i en iframe med ?proeve=1. Dér kan den
// hverken logge ind eller gemme; den tegner kun det, der sendes herfra med postMessage.
// Alt tekst sættes med textContent / DOM-metoder (ingen HTML-strenge med brugerinput).

const BA_FANER = [
  ['forside', 'Forside'], ['dag', 'Min dag'], ['programmer', 'Træning'], ['kostplan', 'Kostplan'],
  ['maal', 'Mål'], ['praemier', 'Præmier'], ['beboere', 'Kode']
];
// Den side beboerens skærm viser, når personalet skifter fane
const BA_VIS = { programmer: 'traening', kostplan: 'kostplan', maal: 'maal', praemier: 'belonninger' };
const BA_TEMAER = {
  standard: 'Standard', zombie: 'Zombie', bowling: 'Bowling', gamer: 'Gamer', natur: 'Natur', dyr: 'Hunde & katte', legende: 'Legende'
};
const BA_DAGPLAN_FELTER = 'id,beboer,ugedag,tid,aktivitet,instruktion,instruktion_opdateret_af,instruktion_opdateret_at';

let baKladder = {};        // navn -> { synlig: { modul: bool }, punkter: [] | null, fejl, gemmer }
let baSkaermAaben = false; // telefon: skærmen vises oven på siden
let baRamme = null;
let baRammeKlar = false;

function baErBeboerFane(){
  return BA_FANER.some(function(f){ return f[0] === trMode; });
}

// Den valgte beboer (række fra personale_beboer_status). Er ingen valgt, bruges den første.
function baValgt(){
  const s = trStatus.find(function(x){ return x.beboer_id === trFilterBeboer; }) || trStatus[0] || null;
  if(s) trFilterBeboer = s.beboer_id;
  return s;
}

function baKladde(navn){
  if(!baKladder[navn]) baKladder[navn] = { synlig: {}, punkter: null, fejl: '', gemmer: false };
  return baKladder[navn];
}

// ---------- Dagsplanen som punkter ----------
// Databasen har én række pr. dag. Rækker med samme tid, tekst og instruktion samles til ét punkt.
// punkt.rækker[dag] er de rækker der findes i databasen, punkt.dage[dag] er det der ønskes.

function baPunkterFraRækker(rækker){
  const m = {};
  rækker.forEach(function(r){
    const k = dpNøgle(r);
    if(!m[k]) m[k] = {
      tid: r.tid || '', aktivitet: r.aktivitet || '', instruktion: r.instruktion || null,
      af: r.instruktion_opdateret_af || null, at: r.instruktion_opdateret_at || null,
      rækker: {}, dage: {}, slettet: false
    };
    if(!m[k].rækker[r.ugedag]) m[k].rækker[r.ugedag] = [];
    m[k].rækker[r.ugedag].push(r);
    m[k].dage[r.ugedag] = true;
  });
  return Object.keys(m).map(function(k){ return m[k]; }).sort(function(a, b){
    return (tidTilMinutter(a.tid) - tidTilMinutter(b.tid)) || a.aktivitet.localeCompare(b.aktivitet, 'da');
  });
}

function baHarRækker(p){ return Object.keys(p.rækker).some(function(d){ return p.rækker[d].length > 0; }); }

// Hvad skal der ske i databasen, for at den passer med kladden?
function baÆndringer(k){
  const ud = { ind: [], ret: [], slet: [] };
  (k.punkter || []).forEach(function(p){
    UGEDAGE.forEach(function(dag){
      const har = p.rækker[dag] || [];
      const vil = !p.slettet && !!p.dage[dag];
      if(!vil){ har.forEach(function(r){ ud.slet.push({ p: p, dag: dag, r: r }); }); return; }
      if(har.length === 0){ ud.ind.push({ p: p, dag: dag }); return; }
      har.forEach(function(r){
        if((r.tid || '') !== p.tid || (r.aktivitet || '') !== p.aktivitet.trim()) ud.ret.push({ p: p, dag: dag, r: r });
      });
    });
  });
  return ud;
}

function baErÆndret(navn){
  const k = baKladder[navn];
  if(!k) return false;
  if(Object.keys(k.synlig).length > 0) return true;
  const æ = baÆndringer(k);
  return æ.ind.length + æ.ret.length + æ.slet.length > 0 ||
    (k.punkter || []).some(function(p){ return !p.slettet && !baHarRækker(p); });
}

async function baHentDag(navn){
  const k = baKladde(navn);
  if(!sb || k.henter || k.gemmer) return;
  k.henter = true;
  const res = await sb.from('ugeplaner').select(BA_DAGPLAN_FELTER).eq('beboer', navn);
  k.henter = false;
  if(res.error){
    console.error(res.error);
    k.fejl = 'Dagsplanen kunne ikke hentes. Prøv igen.';
  } else if(!baErÆndret(navn)){      // ret aldrig hen over noget, der ikke er gemt
    k.fejl = '';
    k.punkter = baPunkterFraRækker(res.data || []);
  }
  const s = baValgt();
  if(aktuelSide === 'traening' && s && s.navn === navn && baErBeboerFane()) trTegn();
}

function baSynlig(navn, modul){
  const k = baKladde(navn);
  return modul in k.synlig ? k.synlig[modul] : trModulSynlig(navn, modul);
}

// ---------- Top: beboer og faner ----------

function baTegnTop(rod){
  const s = baValgt();
  const chips = trEl('div', 'bfChips baBeboere');
  chips.setAttribute('role', 'group');
  chips.setAttribute('aria-label', 'Vælg beboer');
  trStatus.forEach(function(b){
    const valgt = !!s && b.beboer_id === s.beboer_id;
    const k = trEl('button', 'bfChip' + (valgt ? ' valgt' : ''));
    k.type = 'button';
    k.setAttribute('aria-pressed', valgt ? 'true' : 'false');
    k.appendChild(fsBeboerCirkel(b.navn));
    k.appendChild(trEl('span', null, b.navn));
    mpMaerke(k, b.beboer_id);
    if(baErÆndret(b.navn)) k.appendChild(trEl('span', 'baIkkeVist', 'Ikke vist'));
    k.addEventListener('click', function(){
      trFilterBeboer = b.beboer_id;
      kost.kopiAaben = false;
      if(!baErBeboerFane()) trMode = 'forside';
      trTegn();
      baHentDag(b.navn);
    });
    chips.appendChild(k);
  });
  rod.appendChild(chips);

  const faner = trEl('div', 'baFaner');
  BA_FANER.forEach(function(f){
    if(mp.mangler && (f[0] === 'maal' || f[0] === 'praemier')) return;
    const valgt = trMode === f[0];
    const k = trEl('button', 'baFane' + (valgt ? ' valgt' : ''), f[1]);
    k.type = 'button';
    k.setAttribute('aria-pressed', valgt ? 'true' : 'false');
    if(f[0] === 'maal' && s) mpMaerke(k, s.beboer_id);
    k.addEventListener('click', function(){ trMode = f[0]; trFejlTekst = ''; trTegn(); });
    faner.appendChild(k);
  });
  rod.appendChild(faner);
}

// Det der gælder alle beboere, ligger nederst og ikke mellem beboerens faner
function baTegnFaelles(rod){
  const kort = trEl('div', 'kort baFaelles');
  kort.appendChild(trEl('h3', null, 'For alle beboere'));
  const række = trEl('div', 'trKnapRække');
  række.appendChild(trKnap('Øvelser', 'sekundaer', function(){ trMode = 'ovelser'; trTegn(); window.scrollTo(0, 0); }));
  række.appendChild(trKnap('Seneste træninger', 'sekundaer', function(){ trMode = 'log'; trTegn(); window.scrollTo(0, 0); }));
  række.appendChild(trKnap('Lås Beboerapp på denne enhed', 'sekundaer', trLogud));
  kort.appendChild(række);
  rod.appendChild(kort);
}

function baTegnTilbage(rod){
  const s = baValgt();
  rod.appendChild(beskedKnap(s ? 'Tilbage til ' + s.navn : 'Tilbage', 'tilbage', 'baTilbage', function(){ trMode = 'forside'; trTegn(); }));
}

// ---------- Fanen Forside ----------

function baTegnForside(rod){
  const s = baValgt();
  if(!s) return;
  const kort = trEl('div', 'kort synListe');
  kort.appendChild(trEl('h3', 'baTitel', 'Hvad kan ' + s.navn + ' se?'));
  BEBOERAPP_MODULER.forEach(function(m){
    if(m.noegle === 'maal' && mp.mangler) return;
    const til = baSynlig(s.navn, m.noegle);
    const række = trEl('button', 'synRække');
    række.type = 'button';
    række.setAttribute('role', 'switch');
    række.setAttribute('aria-checked', til ? 'true' : 'false');
    const tekst = trEl('span', 'synTekst');
    tekst.appendChild(trEl('span', 'synNavn', m.navn));
    tekst.appendChild(trEl('span', 'synBeskr', m.beskrivelse));
    række.appendChild(tekst);
    const kontakt = trEl('span', 'toggleSwitch' + (til ? ' til' : ''));
    kontakt.appendChild(trEl('span', 'knop'));
    række.appendChild(kontakt);
    række.addEventListener('click', function(){
      const k = baKladde(s.navn);
      if(k.gemmer) return;
      const ny = !baSynlig(s.navn, m.noegle);
      if(ny === trModulSynlig(s.navn, m.noegle)) delete k.synlig[m.noegle];
      else k.synlig[m.noegle] = ny;
      trTegn();
    });
    kort.appendChild(række);
  });
  rod.appendChild(kort);
  const tema = trEl('div', 'kort');
  tema.appendChild(trEl('h3', null, 'Tema: ' + (BA_TEMAER[s.tema] || 'Standard')));
  tema.appendChild(trEl('p', 'trMeta', s.navn + ' vælger selv tema i appen under Mere.'));
  rod.appendChild(tema);
}

// ---------- Fanen Min dag ----------

function baTegnDag(rod){
  const s = baValgt();
  if(!s) return;
  const k = baKladde(s.navn);
  if(k.fejl){
    rod.appendChild(trEl('div', 'trFejl', k.fejl));
    if(!k.punkter) rod.appendChild(trKnap('Prøv igen', 'sekundaer', function(){ k.fejl = ''; trTegn(); baHentDag(s.navn); }));
  }
  if(!k.punkter){
    if(!k.fejl) rod.appendChild(trEl('div', 'loading', 'Henter …'));
    return;
  }
  rod.appendChild(trEl('p', 'dpHjælp', 'Det er den samme plan som under Dagsplan. Tryk på de dage, punktet gælder.'));
  const synlige = k.punkter.filter(function(p){ return !p.slettet; });
  if(synlige.length === 0) rod.appendChild(trEl('div', 'fsIngen', 'Der er ingen punkter på planen.'));
  synlige.forEach(function(p){ rod.appendChild(baPunkt(s.navn, k, p)); });
  rod.appendChild(beskedKnap('Tilføj punkt', 'plus', 'ja baTilfoej', function(){
    const dage = {};
    UGEDAGE.forEach(function(d){ dage[d] = true; });
    const ny = { tid: '', aktivitet: '', instruktion: null, af: null, at: null, rækker: {}, dage: dage, slettet: false, fokus: true };
    k.punkter.push(ny);
    trTegn();
  }));
  rod.appendChild(trEl('p', 'trMeta baNote', 'Instruktioner, print og kopiering ligger under Dagsplan.'));
}

function baPunkt(navn, k, p){
  const boks = trEl('div', 'baPunkt');
  const top = trEl('div', 'baPunktTop');
  const tid = document.createElement('input');
  // Tider som "8.00-9.00" kan ikke stå i et tidsfelt og må ikke gå tabt
  const almindelig = p.tid === '' || /^\d{1,2}[:.]\d{2}(:\d{2})?$/.test(p.tid.trim());
  tid.type = almindelig ? 'time' : 'text';
  tid.value = almindelig ? dpTidTilFelt(p.tid) : p.tid;
  tid.className = 'baTid';
  tid.setAttribute('aria-label', 'Tid');
  tid.addEventListener('input', function(){ p.tid = tid.value; baRettet(); });
  const tekst = document.createElement('input');
  tekst.type = 'text';
  tekst.className = 'baTekst';
  tekst.maxLength = 120;
  tekst.value = p.aktivitet;
  tekst.placeholder = 'Hvad skal der ske?';
  tekst.setAttribute('aria-label', 'Hvad');
  tekst.addEventListener('input', function(){ p.aktivitet = tekst.value; baRettet(); });
  const fjern = trEl('button', 'baFjern');
  fjern.type = 'button';
  fjern.setAttribute('aria-label', 'Fjern ' + (p.aktivitet || 'punktet'));
  fjern.appendChild(moelleIkon('slet', { stoerrelse: 22 }));
  fjern.addEventListener('click', function(){
    if(baHarRækker(p)) p.slettet = true;
    else k.punkter.splice(k.punkter.indexOf(p), 1);
    trTegn();
  });
  top.appendChild(tid);
  top.appendChild(tekst);
  top.appendChild(fjern);
  boks.appendChild(top);
  boks.appendChild(dpDageKnapper(null, false, function(d){ return !!p.dage[d]; }, function(d){
    if(p.dage[d]) delete p.dage[d]; else p.dage[d] = true;
    trTegn();
  }));
  if(p.instruktion) boks.appendChild(trEl('p', 'trMeta', 'Instruktion til personalet: ' + p.instruktion));
  if(p.fokus){ p.fokus = false; setTimeout(function(){ tid.focus(); }, 0); }
  return boks;
}

// Mens der skrives, tegnes felterne ikke om (så ville markøren hoppe)
function baRettet(){
  baTegnBjaelke();
  baSendTilSkaerm();
}

// ---------- Vis hos beboeren / fortryd ----------

function baTegnBjaelke(){
  const rod = document.getElementById('baBjaelke');
  if(!rod) return;
  rod.textContent = '';
  const s = trToken && baErBeboerFane() ? baValgt() : null;
  const k = s ? baKladde(s.navn) : null;
  rod.hidden = !s || !(k.gemmer || baErÆndret(s.navn));
  if(rod.hidden) return;
  rod.appendChild(trEl('span', 'baBjaelkeTekst', k.gemmer ? 'Gemmer …' : s.navn + ' kan ikke se ændringerne endnu.'));
  if(k.gemmer) return;
  rod.appendChild(beskedKnap('Fortryd', null, '', function(){ baFortryd(s.navn); }));
  rod.appendChild(beskedKnap('Vis hos ' + s.navn, 'check', 'ja', function(){ baVisHos(s.navn); }));
}

async function baFortryd(navn){
  const ja = await bekraeftDialog('Fortryd ændringerne?', 'Det, du har rettet hos ' + navn + ', bliver ikke gemt.', 'Ja, fortryd');
  if(!ja || baKladde(navn).gemmer) return;
  delete baKladder[navn];
  trTegn();
  baHentDag(navn);
}

function baMangler(k){
  const p = (k.punkter || []).filter(function(x){ return !x.slettet; });
  if(p.some(function(x){ return !x.aktivitet.trim(); })) return 'Skriv, hvad der skal ske, ved alle punkter.';
  // Gamle punkter uden tid må gerne blive stående uden tid
  if(p.some(function(x){ return !x.tid && !UGEDAGE.some(function(d){ return (x.rækker[d] || []).some(function(r){ return !r.tid; }); }); })) return 'Vælg et tidspunkt ved alle punkter.';
  const uden = p.find(function(x){ return !UGEDAGE.some(function(d){ return x.dage[d]; }); });
  if(uden) return 'Vælg mindst én dag til "' + uden.aktivitet.trim() + '", eller fjern punktet.';
  return '';
}

// Gemmer kun det, der er rettet. Kladden følger med trin for trin, så et nyt forsøg efter
// en fejl fortsætter, hvor det slap, og aldrig gemmer det samme to gange.
async function baVisHos(navn){
  const k = baKladde(navn);
  if(!sb || k.gemmer) return;
  const mangler = baMangler(k);
  if(mangler){ trMode = 'dag'; trTegn(); visToast(mangler, 4000); return; }
  k.gemmer = true;
  k.fejl = '';
  trTegn();
  let fejl = false, andenRettede = false;
  try {
    for(const modul of Object.keys(k.synlig)){
      const til = k.synlig[modul];
      const res = await trKald('personale_saet_synlighed', { p_beboer: navn, p_modul: modul, p_synlig: til });
      if(res.fejl) throw new Error(res.fejl);
      trGemSynlighedLokalt(navn, modul, til);
      delete k.synlig[modul];
    }
    const æ = baÆndringer(k);
    if(æ.ind.length > 0){
      const nye = æ.ind.map(function(x){
        return {
          beboer: navn, ugedag: x.dag, tid: x.p.tid, aktivitet: x.p.aktivitet.trim(), instruktion: x.p.instruktion,
          instruktion_opdateret_af: x.p.instruktion ? x.p.af : null, instruktion_opdateret_at: x.p.instruktion ? x.p.at : null
        };
      });
      const res = await sb.from('ugeplaner').insert(nye).select(BA_DAGPLAN_FELTER);
      if(res.error) throw res.error;
      const svar = (res.data || []).slice();
      æ.ind.forEach(function(x){
        const i = svar.findIndex(function(r){ return r.ugedag === x.dag && r.tid === x.p.tid && r.aktivitet === x.p.aktivitet.trim() && (r.instruktion || null) === x.p.instruktion; });
        if(i >= 0) x.p.rækker[x.dag] = [svar.splice(i, 1)[0]];
      });
    }
    for(const p of k.punkter || []){
      const mine = æ.ret.filter(function(x){ return x.p === p; });
      if(mine.length === 0) continue;
      const ny = { tid: p.tid, aktivitet: p.aktivitet.trim() };
      const res = await sb.from('ugeplaner').update(ny).in('id', mine.map(function(x){ return x.r.id; })).select('id');
      if(res.error) throw res.error;
      if((res.data || []).length < mine.length) andenRettede = true;
      mine.forEach(function(x){ Object.assign(x.r, ny); });
    }
    if(æ.slet.length > 0){
      const res = await sb.from('ugeplaner').delete().in('id', æ.slet.map(function(x){ return x.r.id; })).select('id');
      if(res.error) throw res.error;
      if((res.data || []).length < æ.slet.length) andenRettede = true;
      æ.slet.forEach(function(x){ x.p.rækker[x.dag] = []; });
    }
  } catch(e){
    console.error(e);
    fejl = true;
  }
  k.gemmer = false;
  if(fejl){
    trTegn();
    visToast('Ikke alt blev gemt. Tryk "Vis hos ' + navn + '" igen.', 5000);
    return;
  }
  delete baKladder[navn];
  await baHentDag(navn);
  trTegn();
  visToast(andenRettede ? 'Planen er også rettet af en anden. Tjek, at den passer.' : navn + ' ser det nye inden for et minut', 4000);
}

window.addEventListener('beforeunload', function(e){
  if(Object.keys(baKladder).some(baErÆndret)){ e.preventDefault(); e.returnValue = ''; }
});

// ---------- Beboerens skærm ----------

function baBredSkaerm(){ return window.matchMedia('(min-width:1200px)').matches; }

function baTegnSkaerm(){
  const boks = document.getElementById('baSkaerm');
  const knap = document.getElementById('baSeKnap');
  if(!boks || !knap) return;
  const s = trToken && baErBeboerFane() ? baValgt() : null;
  document.getElementById('trRamme').classList.toggle('medSkaerm', !!s);
  if(!s) baSkaermAaben = false;
  boks.hidden = !s;
  knap.hidden = !s;
  boks.classList.toggle('aaben', baSkaermAaben);
  if(!s) return;
  knap.textContent = 'Se skærmen hos ' + s.navn;
  document.getElementById('baSkaermTitel').textContent = 'Sådan ser det ud hos ' + s.navn;
  if(!baRamme && (baSkaermAaben || baBredSkaerm())){
    baRamme = document.createElement('iframe');
    baRamme.title = 'Beboerens skærm (prøve)';
    baRamme.src = '../beboer-v2/index.html?proeve=1';
    document.getElementById('baTelefon').appendChild(baRamme);
  }
  baSendTilSkaerm();
}

function baSkaermData(s){
  const k = baKladde(s.navn);
  const dagsplan = [];
  (k.punkter || []).forEach(function(p){
    if(p.slettet || !p.aktivitet.trim()) return;
    UGEDAGE.forEach(function(d){
      if(p.dage[d]) dagsplan.push({ ugedag: d, tid: p.tid, aktivitet: p.aktivitet.trim() });
    });
  });
  return {
    navn: s.navn, tema: s.tema, dagsplan: dagsplan,
    programmer: trProgrammer.filter(function(p){ return p.beboer_id === s.beboer_id && p.aktiv; }),
    fra: BEBOERAPP_MODULER.map(function(m){ return m.noegle; }).filter(function(m){ return !baSynlig(s.navn, m); }),
    kostRegler: kost.data ? kost.data.regler.filter(function(r){ return r.borger_id === s.beboer_id; }) : [],
    kostUrls: kost.urls,
    maalData: mpSkaermData(s.beboer_id),
    vis: BA_VIS[trMode] || 'hjem'
  };
}

function baSendTilSkaerm(){
  if(!baRamme || !baRammeKlar || !trToken) return;
  const s = baValgt();
  if(!s) return;
  baRamme.contentWindow.postMessage({ type: 'beboer-proeve', data: baSkaermData(s) }, window.location.origin);
}

window.addEventListener('message', function(e){
  if(!baRamme || e.origin !== window.location.origin || e.source !== baRamme.contentWindow) return;
  if(e.data && e.data.type === 'beboer-proeve-klar'){ baRammeKlar = true; baSendTilSkaerm(); }
});

window.matchMedia('(min-width:1200px)').addEventListener('change', function(){ if(aktuelSide === 'traening') baTegnSkaerm(); });

function baAabnSkaerm(aaben){
  baSkaermAaben = aaben;
  baTegnSkaerm();
  document.getElementById(aaben ? 'baLukKnap' : 'baSeKnap').focus();
}
