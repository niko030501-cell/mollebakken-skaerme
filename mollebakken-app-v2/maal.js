// ==================================================================
// DAGENS MÅL OG PRÆMIER — personalets side (under Beboerapp)
// ==================================================================
// Fanerne Mål (trMode 'maal') og Præmier (trMode 'praemier'). Kalder personale_maal_*- og
// personale_praemie_*-funktionerne med samme personale-login som resten af Beboerapp.
//
// På hvert mål vælger personalet, hvem der sætter flueben (hvem):
//   beboer     beboeren trykker Færdig og får point med det samme
//   godkendes  beboeren trykker Færdig, personalet godkender, og så kommer pointene
//   personale  kun personalet kan sætte flueben
// Der trækkes aldrig point. Findes funktionerne ikke i databasen endnu, vises fanerne ikke.
//
// Tegninger, billedvælger og upload deles med kostplan.js. Tekst sættes med textContent.

let mp = {
  data: null,        // { maal, flueben, praemier, point, optjent }
  mangler: false,    // databasen kender ikke mål endnu
  fejl: '',
  henter: false,
  travl: false,
  dialog: null       // { type: 'maal' | 'praemie', … }
};

const MP_POINT = [5, 10, 15, 20];

// ---------- Hent ----------

function mpAlleStier(){
  if(!mp.data) return [];
  return mp.data.maal.concat(mp.data.praemier).map(function(x){ return x.billede_sti; }).filter(Boolean);
}

async function mpHent(){
  if(!trToken || mp.henter || mp.mangler) return;
  mp.henter = true;
  const res = await trKald('personale_maal_hent', { p_lokal_dato: kostDatoIdag() });
  mp.henter = false;
  if(!trToken) return;
  const foer = JSON.stringify([mp.data, mp.fejl]);
  if(res.fejl){
    if(res.fejl.indexOf('Could not find the function') >= 0) mp.mangler = true;
    else mp.fejl = res.fejl;
  } else {
    mp.fejl = '';
    mp.data = res.data;
    try { await kostHentUrls(); } catch(e){ console.error(e); }
  }
  if(aktuelSide !== 'traening') return;
  const nyt = mp.mangler || foer !== JSON.stringify([mp.data, mp.fejl]);
  // Tegn ikke om, mens der skrives i et felt (Min dag, koder, navn)
  const skriver = /^(INPUT|SELECT|TEXTAREA)$/.test((document.activeElement || {}).tagName || '');
  if(nyt && baErBeboerFane() && !skriver) trTegn();
  else baSendTilSkaerm();
}

// Hvert minut, mens Beboerapp er åben, så flueben der venter, dukker op af sig selv
function mpPoll(){
  if(!mp.dialog && !mp.travl) mpHent();
}

// ---------- Udregninger ----------

// Det der venter på godkendelse: ét punkt pr. mål og dag
function mpVenter(beboerId){
  const m = {};
  (mp.data ? mp.data.flueben : []).forEach(function(f){
    if(f.godkendt || f.beboer_id !== beboerId) return;
    const k = f.maal_id + '|' + f.dato;
    if(!m[k]) m[k] = { maal_id: f.maal_id, dato: f.dato, navn: f.navn, antal: 0, point: 0 };
    m[k].antal++;
    m[k].point += f.point;
  });
  return Object.keys(m).map(function(k){ return m[k]; }).sort(function(a, b){ return a.dato < b.dato ? -1 : 1; });
}

function mpTal(antal, tekst){
  const e = trEl('span', 'mlTal', String(antal));
  e.setAttribute('role', 'img');
  e.setAttribute('aria-label', antal + ' ' + tekst);
  return e;
}

// Gult tal ved beboeren og på fanen Mål
function mpMaerke(rod, beboerId){
  const n = mpVenter(beboerId).length;
  if(n > 0) rod.appendChild(mpTal(n, 'venter på godkendelse'));
}

function mpFor(liste, beboerId){
  return mp.data ? mp.data[liste].filter(function(x){ return x.beboer_id === beboerId; }) : [];
}

function mpGaelder(m, iso){
  return m.gyldig_fra <= iso && m.ugedage.indexOf(UGEDAGE[(kostLokalDato(iso).getDay() + 6) % 7]) >= 0;
}

function mpSat(maalId, iso){
  return mp.data.flueben.filter(function(f){ return f.maal_id === maalId && f.dato === iso; });
}

function mpPoint(beboerId){ return (mp.data && mp.data.point[beboerId]) || 0; }
function mpOptjent(beboerId){ return (mp.data && mp.data.optjent && mp.data.optjent[beboerId]) || 0; }

// Det beboeren selv ser (til skærmen ved siden af). null = mål findes ikke i databasen.
function mpSkaermData(beboerId){
  if(!mp.data) return null;
  return {
    point: mpPoint(beboerId), optjent: mpOptjent(beboerId),
    maal: mpFor('maal', beboerId), flueben: mpFor('flueben', beboerId), praemier: mpFor('praemier', beboerId)
  };
}

function mpHvemTekst(m, navn){
  if(m.hvem === 'personale') return 'Personalet sætter flueben';
  if(m.hvem === 'godkendes') return navn + ' sætter flueben, I godkender';
  return navn + ' sætter selv flueben';
}

function mpDagTekst(iso){
  const idag = kostLokalDato(kostDatoIdag());
  const dage = Math.round((idag - kostLokalDato(iso)) / 86400000);
  return dage === 0 ? 'I dag' : (dage === 1 ? 'I går' : kostStortStart(kostDatoTekst(iso)));
}

// ---------- Handlinger ----------

async function mpGoer(funktion, args, toast){
  if(mp.travl) return false;
  const navn = trMitNavn();
  if('p_medarbejder' in args){
    if(!navn){ visToast('Skriv dit navn øverst først.'); return false; }
    args.p_medarbejder = navn;
  }
  mp.travl = true;
  const res = await trKald(funktion, args);
  mp.travl = false;
  if(res.fejl) visToast(res.fejl, 4000);
  await mpHent();
  if(!res.fejl && toast) visToast(toast, 3500);
  return !res.fejl;
}

function mpSvar(v, ja, navn){
  return mpGoer('personale_maal_svar', { p_maal_id: v.maal_id, p_dato: v.dato, p_ja: ja, p_medarbejder: '' },
    ja ? navn + ' fik ' + v.point + ' point' : 'Målet står der stadig. Ingen point er taget.');
}

function mpSaet(m, navn){
  const iso = kostDatoIdag();
  const brugt = mpSat(m.id, iso).map(function(f){ return f.nr; });
  let nr = 1;
  while(brugt.indexOf(nr) >= 0) nr++;
  return mpGoer('personale_maal_saet', { p_maal_id: m.id, p_dato: iso, p_nr: nr, p_medarbejder: '' }, navn + ' fik ' + m.point + ' point');
}

// ---------- Fælles for de to faner ----------

function mpKlar(rod){
  if(mp.data) return true;
  if(mp.mangler) rod.appendChild(trEl('div', 'kort', 'Mål og præmier er ikke klar endnu.'));
  else if(mp.fejl){
    rod.appendChild(trEl('div', 'trFejl', mp.fejl));
    rod.appendChild(trKnap('Prøv igen', 'sekundaer', function(){ mp.fejl = ''; trTegn(); }));
  } else {
    rod.appendChild(trEl('div', 'loading', 'Henter …'));
    mpHent();
  }
  return false;
}

function mpNyKnap(tekst, ved){
  const k = trEl('button', 'kpNyt');
  k.type = 'button';
  k.appendChild(trEl('b', null, '+'));
  k.appendChild(trEl('span', null, tekst));
  k.addEventListener('click', ved);
  return k;
}

function mpSlukket(rod, s){
  if(baSynlig(s.navn, 'maal')) return;
  rod.appendChild(trEl('p', 'mlObs', s.navn + ' kan ikke se mål og præmier. Slå "Mål og præmier" til under Forside.'));
}

// ---------- Fanen Mål ----------

function mpTegnMaal(rod){
  const s = baValgt();
  if(!s || !mpKlar(rod)) return;
  const iso = kostDatoIdag();
  mpSlukket(rod, s);

  rod.appendChild(trEl('h3', 'kpTitel', s.navn + 's mål i dag'));
  const liste = trEl('div', 'mlListe');
  const venter = mpVenter(s.beboer_id);
  venter.forEach(function(v){
    const m = mp.data.maal.find(function(x){ return x.id === v.maal_id; });
    const ialt = v.dato === iso ? mpSat(v.maal_id, iso).length : v.antal;
    let info = s.navn + ' har sat flueben';
    if(m && m.antal > 1) info += ': ' + ialt + ' af ' + m.antal + ' gange';
    if(v.dato !== iso) info = mpDagTekst(v.dato) + '. ' + info;
    const rk = mpRække(m, v.navn, info, true);
    rk.appendChild(beskedKnap('Ikke endnu', null, '', function(){ mpSvar(v, false, s.navn); }));
    rk.appendChild(beskedKnap('Godkend, +' + v.point + ' point', null, 'mlGul', function(){ mpSvar(v, true, s.navn); }));
    liste.appendChild(rk);
  });
  const maal = mpFor('maal', s.beboer_id);
  const idag = maal.filter(function(m){ return mpGaelder(m, iso); });
  idag.forEach(function(m){
    if(venter.some(function(v){ return v.maal_id === m.id && v.dato === iso; })) return;
    const sat = mpSat(m.id, iso);
    const slut = sat.length >= m.antal;
    let info = slut ? 'Klaret' : (m.antal > 1 ? sat.length + ' af ' + m.antal + ' gange' : 'Ikke gjort endnu');
    if(!slut && m.hvem === 'personale') info += '. I sætter flueben';
    const rk = mpRække(m, m.navn, info, false);
    const mine = sat.filter(function(f){ return f.sat_af === 'personale'; }).sort(function(a, b){ return b.nr - a.nr; });
    if(mine.length > 0) rk.appendChild(kostLink('Fortryd', function(){
      mpGoer('personale_maal_fortryd', { p_maal_id: m.id, p_dato: iso, p_nr: mine[0].nr }, 'Fluebenet er fjernet');
    }));
    if(slut) rk.appendChild(trEl('span', 'mlFik', '+' + sat.reduce(function(t, f){ return t + f.point; }, 0) + ' point'));
    else rk.appendChild(beskedKnap('Sæt flueben for ' + s.navn, 'check', '', function(){ mpSaet(m, s.navn); }));
    liste.appendChild(rk);
  });
  if(liste.firstChild) rod.appendChild(liste);
  else rod.appendChild(trEl('p', 'kpUnder', s.navn + ' har ingen mål i dag.'));

  rod.appendChild(trEl('h3', 'kpTitel kpAfsnit', 'Alle mål'));
  rod.appendChild(trEl('p', 'kpUnder', 'Et mål, der ikke bliver nået, forsvinder stille om aftenen. Ingen mister point.' +
    (idag.length > 4 ? ' Der er mange mål i dag. Tre er nok for de fleste.' : '')));
  const g = trEl('div', 'kpKort');
  maal.forEach(function(m){
    const kort = trEl('article', 'kpStort');
    const top = trEl('div', 'kpStortTop');
    top.appendChild(kostPic(m.ikon, m.billede_sti, null, 'stjerne'));
    kort.appendChild(top);
    const ind = trEl('div', 'kpStortInd');
    ind.appendChild(trEl('h4', 'kpStortNavn', m.navn));
    ind.appendChild(trEl('p', 'kpMeta', m.antal > 1 ? m.antal + ' gange om dagen, ' + m.point + ' point hver gang' : m.point + ' point'));
    ind.appendChild(trEl('p', 'kpMeta', mpHvemTekst(m, s.navn)));
    const ned = trEl('div', 'kpNed');
    ned.appendChild(trEl('span', 'kpMeta', kostHvornaarTekst(m)));
    const ret = beskedKnap('Ret', null, '', function(){ mpAabnMaal(m); });
    ret.setAttribute('aria-label', 'Ret målet ' + m.navn);
    ned.appendChild(ret);
    ind.appendChild(ned);
    kort.appendChild(ind);
    g.appendChild(kort);
  });
  g.appendChild(mpNyKnap('Nyt mål', function(){ mpAabnMaal(null); }));
  rod.appendChild(g);
}

function mpRække(m, navn, info, gul){
  const rk = trEl('div', 'mlRække' + (gul ? ' venter' : ''));
  const p = trEl('div', 'mlRækkePic');
  p.appendChild(kostPic(m ? m.ikon : null, m ? m.billede_sti : null, null, 'stjerne'));
  rk.appendChild(p);
  const t = trEl('div', 'mlRækkeTekst');
  t.appendChild(trEl('div', 'mlNavn', navn));
  t.appendChild(trEl('div', 'kpMeta', info));
  rk.appendChild(t);
  return rk;
}

// ---------- Fanen Præmier ----------

function mpTegnPraemier(rod){
  const s = baValgt();
  if(!s || !mpKlar(rod)) return;
  const point = mpPoint(s.beboer_id);
  mpSlukket(rod, s);
  rod.appendChild(trEl('h3', 'kpTitel', s.navn + ' har ' + point + ' point'));
  rod.appendChild(trEl('p', 'kpUnder', 'Point bliver aldrig brugt op. Når ' + s.navn + ' når et tal, er præmien vundet.'));

  const praemier = mpFor('praemier', s.beboer_id).slice().sort(function(a, b){ return a.point - b.point; });
  const naeste = praemier.find(function(p){ return !p.vundet; });
  const liste = trEl('div', 'mlListe');
  praemier.forEach(function(p){
    let info = p.point + ' point';
    if(p.givet) info += '. ' + s.navn + ' har fået den';
    else if(p.vundet) info += '. Vundet!';
    else if(p === naeste) info += '. ' + (p.point - point) + ' point endnu';
    const rk = mpRække(p, p.navn, info, p.vundet && !p.givet);
    if(p.vundet && !p.givet) rk.appendChild(beskedKnap(s.navn + ' har fået den', 'check', 'mlGul', function(){
      mpGoer('personale_praemie_givet', { p_id: p.id, p_givet: true, p_medarbejder: '' }, 'Godt! ' + s.navn + ' kan se det i appen.');
    }));
    if(p.givet) rk.appendChild(kostLink('Fortryd', function(){
      mpGoer('personale_praemie_givet', { p_id: p.id, p_givet: false, p_medarbejder: '' }, 'Præmien står som vundet igen');
    }));
    const ret = beskedKnap('Ret', null, '', function(){ mpAabnPraemie(p); });
    ret.setAttribute('aria-label', 'Ret præmien ' + p.navn);
    rk.appendChild(ret);
    liste.appendChild(rk);
  });
  if(praemier.length > 0) rod.appendChild(liste);
  const ny = trEl('div', 'kpKort');
  ny.appendChild(mpNyKnap(praemier.length === 0 ? 'Vælg den første præmie sammen med ' + s.navn : 'Ny præmie', function(){ mpAabnPraemie(null); }));
  rod.appendChild(ny);

  const optjent = mpOptjent(s.beboer_id);
  const ting = Math.min(TEGN_TING.length, Math.floor(optjent / TEGN_TING_POINT));
  rod.appendChild(trEl('h3', 'kpTitel kpAfsnit', 'Billedet på forsiden vokser'));
  rod.appendChild(trEl('p', 'kpUnder', 'For hver ' + TEGN_TING_POINT + ' point fra mål kommer der en ny ting frem i ' + s.navn + 's billede. Det sker af sig selv. Nu: ' +
    ting + ' af ' + TEGN_TING.length + ' ting.'));
  const scene = trEl('div', 'mlScene');
  scene.appendChild(tegningTing(temaScene(s.tema), ting));
  rod.appendChild(scene);
}

// ---------- Vinduet, hvor man retter et mål eller en præmie ----------

function mpAabnMaal(m){
  const s = baValgt();
  mp.dialog = {
    type: 'maal', id: m ? m.id : null, beboer: s,
    navn: m ? m.navn : '', ikon: m ? m.ikon : null, sti: m ? m.billede_sti : null, origSti: m ? m.billede_sti : null,
    antal: m ? m.antal : 1, point: m ? m.point : 5, dage: m ? m.ugedage.slice() : UGEDAGE.slice(), hvem: m ? m.hvem : 'beboer',
    blob: null, preview: null, galleri: !m, fejl: '', gemmer: false
  };
  mpTegnDialog(true);
}

function mpAabnPraemie(p){
  const s = baValgt();
  mp.dialog = {
    type: 'praemie', id: p ? p.id : null, beboer: s, vundet: !!p && p.vundet,
    navn: p ? p.navn : '', ikon: p ? p.ikon : null, sti: p ? p.billede_sti : null, origSti: p ? p.billede_sti : null,
    point: p ? p.point : Math.ceil((mpPoint(s.beboer_id) + 50) / 10) * 10,
    blob: null, preview: null, galleri: !p, fejl: '', gemmer: false
  };
  mpTegnDialog(true);
}

function mpLukDialog(){
  const d = mp.dialog;
  if(d && d.preview){ try { URL.revokeObjectURL(d.preview); } catch(e){ /* ignorer */ } }
  mp.dialog = null;
  const e = document.getElementById('mpDialog');
  if(e) e.remove();
  document.body.classList.remove('kostDialogAaben');
  if(d && d.fokus && document.contains(d.fokus)) d.fokus.focus();
}

document.addEventListener('keydown', function(e){
  if(e.key === 'Escape' && mp.dialog && !mp.dialog.gemmer && !mp.dialog.spoerger) mpLukDialog();
});

function mpTrinTal(vaerdi, mindre, mere, navn){
  const rk = trEl('div', 'mlTaeller');
  const a = trEl('button', null, '−'), b = trEl('button', null, '+');
  a.type = b.type = 'button';
  a.setAttribute('aria-label', 'Færre ' + navn);
  b.setAttribute('aria-label', 'Flere ' + navn);
  a.addEventListener('click', mindre);
  b.addEventListener('click', mere);
  rk.appendChild(a); rk.appendChild(vaerdi); rk.appendChild(b);
  return rk;
}

function mpTegnDialog(ny){
  const d = mp.dialog;
  if(!d) return;
  const erMaal = d.type === 'maal';
  const navn = d.beboer.navn;
  let lag = document.getElementById('mpDialog');
  if(!lag){
    d.fokus = document.activeElement;
    lag = trEl('div', 'kostDialogLag');
    lag.id = 'mpDialog';
    lag.setAttribute('role', 'dialog');
    lag.setAttribute('aria-modal', 'true');
    document.body.appendChild(lag);
    document.body.classList.add('kostDialogAaben');
  }
  const titel = (d.id ? 'Ret ' : (erMaal ? 'Nyt ' : 'Ny ')) + (erMaal ? 'mål' : 'præmie');
  lag.setAttribute('aria-label', titel);
  const rul = lag.scrollTop;
  lag.textContent = '';
  const boks = trEl('div', 'kostDialogBoks mlDialogBoks');
  boks.appendChild(trEl('h3', 'kpTitel', titel));
  if(!erMaal) boks.appendChild(trEl('p', 'kpUnder', 'Vælg den gerne sammen med ' + navn + '. Undgå slik og mad som præmie.'));

  // Billede og navn
  boks.appendChild(trEl('h4', 'mlLabel', erMaal ? 'Hvad er målet?' : 'Hvad er præmien?'));
  const ryd = function(){ if(d.preview){ try { URL.revokeObjectURL(d.preview); } catch(e){ /* ignorer */ } } d.blob = null; d.preview = null; d.sti = null; };
  const harBillede = !!(d.ikon || d.sti || d.preview);
  const top = trEl('div', 'mlNavnRække');
  if(harBillede){
    const b = trEl('button', 'kpPunktBillede');
    b.type = 'button';
    b.setAttribute('aria-expanded', d.galleri ? 'true' : 'false');
    b.setAttribute('aria-label', 'Skift billede');
    b.appendChild(kostPic(d.ikon, d.sti, d.preview, 'stjerne'));
    b.appendChild(trEl('span', 'kpPunktSkift', 'Skift'));
    b.addEventListener('click', function(){ d.galleri = !d.galleri; mpTegnDialog(); });
    top.appendChild(b);
  }
  const felt = document.createElement('input');
  felt.type = 'text';
  felt.maxLength = 60;
  felt.value = d.navn;
  felt.placeholder = erMaal ? 'Skriv målet, eller vælg et billede' : 'Fx Vælg musikken fredag aften';
  felt.setAttribute('aria-label', erMaal ? 'Målets navn' : 'Præmiens navn');
  felt.addEventListener('input', function(){ d.navn = felt.value; });
  top.appendChild(felt);
  boks.appendChild(top);
  if(d.galleri || !harBillede){
    boks.appendChild(kostTegningVaelger(erMaal ? TEGN_MAAL : TEGN_PRAEMIER, d.sti || d.preview ? null : d.ikon, function(n){
      // Navnet følger billedet, så længe man ikke selv har skrevet noget andet
      const gammelt = d.ikon && TEGNINGER[d.ikon] ? TEGNINGER[d.ikon][0] : '';
      if(!d.navn.trim() || d.navn === gammelt) d.navn = TEGNINGER[n][0];
      ryd();
      d.ikon = n; d.galleri = false;
      mpTegnDialog();
    }, function(blob, preview){
      ryd();
      d.ikon = null; d.blob = blob; d.preview = preview; d.galleri = false;
      mpTegnDialog();
    }));
    boks.appendChild(trEl('div', 'trHjaelp', KOST_HJAELP_BILLEDE));
  }

  if(erMaal) mpDialogMaal(boks, d, navn);
  else mpDialogPraemie(boks, d, navn);

  if(d.fejl){
    const f = trEl('p', 'mlObs', d.fejl);
    f.setAttribute('role', 'alert');
    boks.appendChild(f);
  }
  const knapper = trEl('div', 'mlFod');
  const gem = beskedKnap(d.gemmer ? 'Gemmer …' : 'Vis hos ' + navn, null, 'ja', mpGemDialog);
  gem.disabled = d.gemmer;
  knapper.appendChild(gem);
  const luk = beskedKnap('Annuller', null, '', mpLukDialog);
  luk.disabled = d.gemmer;
  knapper.appendChild(luk);
  if(d.id){
    const slet = beskedKnap('Slet', null, 'slet', mpSletDialog);
    slet.disabled = d.gemmer;
    knapper.appendChild(slet);
  }
  boks.appendChild(knapper);
  lag.appendChild(boks);
  lag.scrollTop = rul;
  if(ny && d.id) gem.focus({ preventScroll: true });
  else if(ny) felt.focus({ preventScroll: true });
}

function mpDialogMaal(boks, d, navn){
  boks.appendChild(trEl('h4', 'mlLabel', 'Hvor mange gange om dagen?'));
  const tal = trEl('b', null, String(d.antal));
  boks.appendChild(mpTrinTal(tal,
    function(){ d.antal = Math.max(1, d.antal - 1); mpTegnDialog(); },
    function(){ d.antal = Math.min(8, d.antal + 1); mpTegnDialog(); }, 'gange'));

  boks.appendChild(trEl('h4', 'mlLabel', 'Hvor mange point' + (d.antal > 1 ? ' hver gang' : '') + '?'));
  const chips = trEl('div', 'bfChips');
  (MP_POINT.indexOf(d.point) >= 0 ? MP_POINT : MP_POINT.concat(d.point)).forEach(function(p){
    const k = trEl('button', 'bfChip' + (p === d.point ? ' valgt' : ''), String(p));
    k.type = 'button';
    k.setAttribute('aria-pressed', p === d.point ? 'true' : 'false');
    k.addEventListener('click', function(){ d.point = p; mpTegnDialog(); });
    chips.appendChild(k);
  });
  boks.appendChild(chips);
  if(d.antal > 1) boks.appendChild(trEl('p', 'kpUnder mlEfter', 'I alt ' + d.antal * d.point + ' point. ' + navn +
    ' får også point for de første gange, selv om det ikke bliver til alle ' + d.antal + '.'));

  boks.appendChild(trEl('h4', 'mlLabel', 'Hvilke dage?'));
  boks.appendChild(kostDagValg(function(x){ return d.dage.indexOf(x) >= 0; }, function(x){
    const i = d.dage.indexOf(x);
    if(i >= 0) d.dage.splice(i, 1); else d.dage.push(x);
    mpTegnDialog();
  }));
  if(d.dage.length < 7) boks.appendChild(kostLink('Alle dage', function(){ d.dage = UGEDAGE.slice(); mpTegnDialog(); }));

  boks.appendChild(trEl('h4', 'mlLabel', 'Hvem sætter flueben, når det er gjort?'));
  const tre = trEl('div', 'mlTre');
  [['beboer', navn + ' selv', navn + ' trykker Færdig og får point med det samme.'],
   ['godkendes', navn + ', og I godkender', navn + ' trykker Færdig. I ser det her og godkender. Så kommer pointene.'],
   ['personale', 'Personalet', navn + ' kan se målet, men ikke trykke Færdig. I sætter flueben, og så kommer pointene.']
  ].forEach(function(v){
    const k = trEl('button', d.hvem === v[0] ? 'valgt' : '');
    k.type = 'button';
    k.setAttribute('aria-pressed', d.hvem === v[0] ? 'true' : 'false');
    k.appendChild(trEl('b', null, v[1]));
    k.appendChild(trEl('span', null, v[2]));
    k.addEventListener('click', function(){ d.hvem = v[0]; mpTegnDialog(); });
    tre.appendChild(k);
  });
  boks.appendChild(tre);
}

function mpDialogPraemie(boks, d, navn){
  if(d.vundet){
    boks.appendChild(trEl('p', 'mlObs', navn + ' har vundet præmien. Derfor kan antallet af point ikke ændres.'));
    return;
  }
  boks.appendChild(trEl('h4', 'mlLabel', 'Hvor mange point skal ' + navn + ' nå?'));
  const har = mpPoint(d.beboer.beboer_id);
  const uge = mpFor('maal', d.beboer.beboer_id).reduce(function(t, m){ return t + m.antal * m.point * m.ugedage.length; }, 0);
  const hjaelp = trEl('p', 'kpUnder mlEfter');
  const skriv = function(){
    const mangler = d.point - har;
    hjaelp.textContent = !d.point ? '' : (mangler <= 0
      ? navn + ' har ' + har + ' point og vinder den med det samme.'
      : navn + ' har ' + har + ' point og mangler ' + mangler + '.' + (uge > 0 ? ' Alle mål giver op til ' + uge + ' point om ugen.' : ''));
  };
  const tal = document.createElement('input');
  tal.type = 'number';
  tal.min = '10'; tal.max = '10000'; tal.step = '10';
  tal.inputMode = 'numeric';
  tal.value = String(d.point);
  tal.setAttribute('aria-label', 'Antal point');
  tal.addEventListener('input', function(){ d.point = Math.round(Number(tal.value)) || 0; skriv(); });
  const flyt = function(n){ d.point = Math.min(10000, Math.max(10, d.point + n)); tal.value = String(d.point); skriv(); };
  boks.appendChild(mpTrinTal(tal, function(){ flyt(-10); }, function(){ flyt(10); }, 'point'));
  skriv();
  boks.appendChild(hjaelp);
}

async function mpGemDialog(){
  const d = mp.dialog;
  if(!d || d.gemmer) return;
  const af = trMitNavn();
  const navn = d.navn.trim();
  d.fejl = !navn ? 'Skriv et navn, eller vælg et billede.'
    : (d.type === 'maal' && d.dage.length === 0) ? 'Vælg mindst én dag.'
    : (d.type === 'praemie' && !(d.point >= 10 && d.point <= 10000)) ? 'Vælg mellem 10 og 10000 point.'
    : !af ? 'Skriv dit navn øverst på siden først.' : '';
  if(d.fejl){ mpTegnDialog(); return; }
  d.gemmer = true;
  mpTegnDialog();
  try {
    if(d.blob){ d.sti = await kostUpload(d.blob); d.blob = null; }   // et nyt forsøg uploader ikke igen
    const fælles = { p_id: d.id, p_beboer_id: d.beboer.beboer_id, p_navn: navn, p_ikon: d.sti ? null : d.ikon, p_billede_sti: d.sti, p_point: d.point, p_medarbejder: af };
    const res = d.type === 'maal'
      ? await trKald('personale_maal_gem', Object.assign(fælles, { p_antal: d.antal, p_ugedage: d.dage, p_hvem: d.hvem, p_lokal_dato: kostDatoIdag() }))
      : await trKald('personale_praemie_gem', fælles);
    if(res.fejl) throw new Error(res.fejl);
    if(d.origSti && d.origSti !== d.sti) kostRydFiler([d.origSti]);
    mpLukDialog();
    await mpHent();
    visToast('Nu kan ' + d.beboer.navn + ' se det');
  } catch(e){
    if(mp.dialog === d){ d.gemmer = false; d.fejl = e && e.message ? e.message : 'Noget gik galt.'; mpTegnDialog(); }
  }
}

async function mpSletDialog(){
  const d = mp.dialog;
  if(!d || !d.id || d.gemmer) return;
  d.spoerger = true;
  const ja = await bekraeftDialog(d.type === 'maal' ? 'Slet målet?' : 'Slet præmien?',
    d.beboer.navn + ' beholder alle sine point.', 'Ja, slet');
  setTimeout(function(){ d.spoerger = false; }, 0);   // samme Escape må ikke også lukke vinduet
  if(!ja || mp.dialog !== d) return;
  d.gemmer = true;
  const res = d.type === 'maal'
    ? await trKald('personale_maal_slet', { p_id: d.id, p_lokal_dato: kostDatoIdag() })
    : await trKald('personale_praemie_slet', { p_id: d.id });
  d.gemmer = false;
  if(res.fejl){ d.fejl = res.fejl; mpTegnDialog(); return; }
  if(d.origSti) kostRydFiler([d.origSti]);
  mpLukDialog();
  await mpHent();
  visToast('Slettet. ' + d.beboer.navn + ' beholder sine point.');
}
