// ==================================================================
// PIKTOGRAMMER — personalets app til Leylas piktogram-app (leyla-v2)
// ==================================================================
// Tre faner: Valg (forsiden), Billeder og Noter. Piktogrammer er Leylas sprog, ikke en dagsplan.
//
// Al adgang går gennem personale_pik_*-funktionerne (shared/piktogram-admin-schema.sql m.fl.)
// og bruger samme personale-login som Beboerapp (token gemt som før i localStorage).
// Alt tekst sættes med textContent / DOM-metoder (ingen HTML-strenge med brugerinput).
//
// Alt er pr. beboer: skift PK_BEBOER_ID/PK_BEBOER_NAVN, hvis siden senere skal bruges til en anden.

const SUPABASE_URL = 'https://lumxvqhlmokspqnazhso.supabase.co';
const SUPABASE_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx1bXh2cWhsbW9rc3BxbmF6aHNvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQwMzc3NTMsImV4cCI6MjA5OTYxMzc1M30.WvVrbqZWaY1V-6sC4XwoYDOciBULeCxcnxvB7TlAMno';

const PK_BEBOER_ID = '0bd80a40-4dd9-4567-bc5b-b0f510620aea';   // beboere.id for Leyla
const PK_BEBOER_NAVN = 'Leyla';
const PK_BILLEDE_URL = SUPABASE_URL + '/storage/v1/object/public/piktogram-billeder/';
const PK_FARVER = ['#5FA090', '#5B7FA6', '#6B6EA6', '#9B72B0', '#C15C6B', '#C97B4A', '#D4A03C', '#7C8C5C', '#8C6A5B', '#6B7B86'];
const PK_MAKS_PX = 500;
const TR_TOKEN_NOEGLE = 'tr_personale_token';   // samme nøgle som Møllebakken-appen, så login deles

let sb = null;
try {
  sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
} catch (e) {
  console.error('Kunne ikke oprette Supabase-klient:', e);
}

let trToken = null;

function trLaesToken(){
  try { return localStorage.getItem(TR_TOKEN_NOEGLE); } catch(e){ return null; }
}

function trGemToken(t){
  trToken = t || null;
  try {
    if(t) localStorage.setItem(TR_TOKEN_NOEGLE, t); else localStorage.removeItem(TR_TOKEN_NOEGLE);
  } catch(e){ /* ignorer */ }
}

let pk = { fane: 'valg', kat: 'alle', data: null, valg: null, noter: null, soeg: '', fejl: '', valgte: [], spoergsmaal: '', hjaelpTjekket: false };

const PK_SIDSTE_KAT = 'pk_sidste_kategori';   // husker kategorien fra sidste billede
const PK_HJAELP_SET = 'pk_hjaelp_set';        // de tre hjælpekort er set og forstået

function pkLaes(n){ try { return localStorage.getItem(n); } catch(e){ return null; } }
function pkSkriv(n, v){ try { localStorage.setItem(n, v); } catch(e){ /* ignorer */ } }

let pkToastTimer = null;
function pkToast(tekst){
  let t = document.getElementById('pkToast');
  if(!t){
    t = document.createElement('div');
    t.id = 'pkToast';
    t.className = 'pkToast';
    t.setAttribute('role', 'status');
    document.body.appendChild(t);
  }
  t.textContent = tekst;
  t.classList.add('vis');
  clearTimeout(pkToastTimer);
  pkToastTimer = setTimeout(() => t.classList.remove('vis'), 2600);
}

// ---------- Hjælpere ----------

function pkEl(tag, klasse, tekst){
  const e = document.createElement(tag);
  if(klasse) e.className = klasse;
  if(tekst != null) e.textContent = tekst;
  return e;
}

function pkKnap(tekst, klasse, handler){
  const k = pkEl('button', 'pkKnap ' + (klasse || ''), tekst);
  k.type = 'button';
  if(handler) k.addEventListener('click', handler);
  return k;
}

function pkUrl(sti){ return sti ? PK_BILLEDE_URL + sti : ''; }

function pkBilledeEl(sti, alt){
  const img = document.createElement('img');
  img.src = pkUrl(sti);
  img.alt = alt || '';
  img.loading = 'lazy';
  img.draggable = false;
  return img;
}

// Kalder en personale_pik_*-funktion. Returnerer {data} eller {fejl}.
async function pkKald(navn, args){
  if(!sb) return { fejl: 'Ingen forbindelse til databasen.' };
  const res = await sb.rpc(navn, Object.assign({ p_token: trToken, p_beboer_id: PK_BEBOER_ID }, args || {}));
  if(res.error){
    const msg = res.error.message || '';
    if(res.error.code === '28000' || msg.indexOf('ikke logget ind') >= 0){
      trGemToken(null);
      pk.data = null;
      pk.fejl = 'Du er logget ud. Log ind igen med personalekoden.';
      pkTegn();
      return { fejl: pk.fejl };
    }
    return { fejl: 'Noget gik galt. Prøv igen.' };
  }
  return { data: res.data };
}

// Navneforslag ud fra filnavn: "toilet.png" -> "Toilet", "vaske_haender-2.jpg" -> "Vaske haender 2"
function pkNavnFraFil(filnavn){
  let n = String(filnavn || '').replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();
  if(!n) return '';
  return n.charAt(0).toUpperCase() + n.slice(1);
}

// Skalerer et billede ned til maks 500 px og gemmer som jpeg (hvid baggrund bag gennemsigtighed).
function pkSkaler(fil){
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(fil);
    const img = new Image();
    img.onload = () => {
      const skala = Math.min(1, PK_MAKS_PX / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(img.width * skala));
      c.height = Math.max(1, Math.round(img.height * skala));
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      c.toBlob(b => b ? resolve(b) : reject(new Error('Billedet kunne ikke behandles.')), 'image/jpeg', 0.85);
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Filen er ikke et billede, der kan åbnes.')); };
    img.src = url;
  });
}

// Uploader et skaleret billede via edge-funktionen piktogram-billede. Returnerer stien i bucket'en.
async function pkUpload(blob){
  const start = await sb.functions.invoke('piktogram-billede', { body: { action: 'upload', token: trToken } });
  if(start.error){
    const status = start.error.context && start.error.context.status;
    if(status === 401){ trGemToken(null); throw new Error('Du er logget ud. Log ind igen.'); }
    throw new Error('Kunne ikke starte upload.');
  }
  const d = start.data;
  if(!d || !d.token || !d.sti) throw new Error('Kunne ikke starte upload.');
  const op = await sb.storage.from('piktogram-billeder').uploadToSignedUrl(d.sti, d.token, blob, { contentType: 'image/jpeg' });
  if(op.error) throw new Error('Billedet kunne ikke uploades.');
  return d.sti;
}

// Best effort: fjerner en uploadet fil, som ingen billeder bruger (serveren tjekker).
async function pkSletFil(sti){
  if(!sti || !trToken) return;
  try { await sb.functions.invoke('piktogram-billede', { body: { action: 'slet', token: trToken, sti } }); }
  catch(e){ console.error('Kunne ikke slette fil:', e); }
}

// Lader personalen vælge mellem kamera og billedbiblioteket. Filvælgerne ligger i dialogen,
// og dialogen lukkes først, når der er valgt en fil (ellers forsvinder valget på iPhone).
function pkVaelgBillede(flere, videre){
  pkDialog('Tilføj billede', (boks, luk) => {
    function lav(capture){
      const inp = document.createElement('input');
      inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true;
      if(capture) inp.setAttribute('capture', 'environment'); else inp.multiple = !!flere;
      inp.addEventListener('change', () => {
        const filer = inp.files ? Array.from(inp.files) : [];
        if(!filer.length) return;
        luk();
        videre(filer);
      });
      boks.appendChild(inp);
      return inp;
    }
    const kamera = lav(true);
    const bibliotek = lav(false);
    const rk = pkEl('div', 'pkValgKnapper');
    rk.appendChild(pkKnap('Tag billede', 'primaer', () => kamera.click()));
    rk.appendChild(pkKnap('Vælg fra billeder', '', () => bibliotek.click()));
    rk.appendChild(pkKnap('Annuller', '', luk));
    boks.appendChild(rk);
  });
}

// ---------- Dialoger ----------

// Lægger en dialog ovenpå siden. bygIndhold(boks, luk) fylder den. Returnerer luk-funktionen.
function pkDialog(titel, bygIndhold, bred){
  const overlay = pkEl('div', 'pkOverlay');
  const boks = pkEl('div', 'pkDialog' + (bred ? ' bred' : ''));
  boks.setAttribute('role', 'dialog');
  boks.setAttribute('aria-modal', 'true');
  boks.appendChild(pkEl('h3', null, titel));
  const luk = () => { overlay.remove(); document.removeEventListener('keydown', esc); };
  const esc = (e) => { if(e.key === 'Escape') luk(); };
  document.addEventListener('keydown', esc);
  overlay.addEventListener('click', (e) => { if(e.target === overlay) luk(); });
  bygIndhold(boks, luk);
  overlay.appendChild(boks);
  document.body.appendChild(overlay);
  return luk;
}

// Bekræftelse før noget slettes. Returnerer et løfte med true/false.
function pkBekraeft(titel, tekst, knapTekst){
  return new Promise(resolve => {
    let afgjort = false;
    const afslut = (v) => { if(!afgjort){ afgjort = true; resolve(v); } };
    const luk = pkDialog(titel, (boks, lukDialog) => {
      boks.appendChild(pkEl('p', null, tekst));
      const rk = pkEl('div', 'pkKnapRække');
      rk.appendChild(pkKnap('Annuller', '', () => { afslut(false); lukDialog(); }));
      const hoejre = pkEl('div', 'hoejre');
      hoejre.appendChild(pkKnap(knapTekst || 'Slet', 'fare', () => { afslut(true); lukDialog(); }));
      rk.appendChild(hoejre);
      boks.appendChild(rk);
    });
    // Luk med Escape/klik udenfor tæller som "nej"
    const iv = setInterval(() => { if(!document.querySelector('.pkOverlay')){ clearInterval(iv); afslut(false); } }, 200);
    void luk;
  });
}

function pkFeltRække(label, felt, id){
  const r = pkEl('div', 'pkFeltRække');
  const l = pkEl('label', null, label);
  if(id){ l.setAttribute('for', id); felt.id = id; }
  r.appendChild(l);
  r.appendChild(felt);
  return r;
}

function pkKategoriVaelger(valgtId){
  const sel = document.createElement('select');
  pk.data.kategorier.forEach(k => {
    const o = document.createElement('option');
    o.value = k.id; o.textContent = k.navn;
    if(k.id === valgtId) o.selected = true;
    sel.appendChild(o);
  });
  return sel;
}

// ---------- Hent og tegn ----------

function pkVis(){
  if(!trLaesToken()){ trToken = null; pkTegn(); return; }
  trToken = trLaesToken();
  pkHent();
}

async function pkHent(){
  const res = await pkKald('personale_pik_hent');
  if(res.fejl){ if(trToken){ pk.fejl = res.fejl; pkTegn(); } return; }
  pk.fejl = '';
  pk.data = res.data;
  const v = await pkKald('personale_pik_valg_hent');
  pk.valg = v.data || {};
  pk.noter = null;
  pkTegn();
}

async function pkLogind(){
  const felt = document.getElementById('pkKode');
  const kode = felt ? felt.value : '';
  if(!kode){ pk.fejl = 'Skriv personalekoden.'; pkTegn(); return; }
  const res = await sb.rpc('personale_login', { p_kode: kode });
  if(res.error){ pk.fejl = 'Kunne ikke logge ind. Prøv igen.'; pkTegn(); return; }
  const d = res.data || {};
  if(!d.ok){
    pk.fejl = d.fejl === 'laast' ? 'For mange forsøg. Vent 15 minutter og prøv igen.' : 'Forkert kode.';
    pkTegn();
    return;
  }
  trGemToken(d.token);
  pk.fejl = '';
  pkHent();
}

// ---------- Ikoner (tegnes med DOM-metoder, aldrig innerHTML) ----------

const PK_IKONER = {
  billeder: ['M4 4h6v6H4z', 'M14 4h6v6h-6z', 'M4 14h6v6H4z', 'M14 14h6v6h-6z'],
  valg: ['M12 3v6', 'M12 9l-6 6v6', 'M12 9l6 6v6'],
  noter: ['M6 3h9l4 4v14H6z', 'M14 3v5h5', 'M9 13h6M9 17h6'],
  oje: ['M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z', 'M12 9a3 3 0 1 0 0 6a3 3 0 0 0 0-6z'],
  kamera: ['M4 8h3l2-3h6l2 3h3v12H4z', 'M12 11a3.5 3.5 0 1 0 0 7a3.5 3.5 0 0 0 0-7z'],
  plus: ['M12 5v14M5 12h14'],
  kopi: ['M8 8h11v13H8z', 'M5 16V3h11'],
  op: ['M12 19V5', 'M5 12l7-7 7 7'],
  ned: ['M12 5v14', 'M19 12l-7 7-7-7']
};

function pkIkon(navn, storrelse){
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const s = String(storrelse || 24);
  svg.setAttribute('width', s);
  svg.setAttribute('height', s);
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  (PK_IKONER[navn] || []).forEach(d => {
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  });
  return svg;
}

// Knap med ikon og tekst
function pkIkonKnap(ikon, tekst, klasse, handler){
  const k = pkEl('button', 'pkKnap ' + (klasse || ''));
  k.type = 'button';
  k.appendChild(pkIkon(ikon, 20));
  if(tekst) k.appendChild(pkEl('span', null, tekst));
  if(handler) k.addEventListener('click', handler);
  return k;
}

// ---------- Hoved og bundmenu ----------

const PK_FANER = [['valg', 'Valg', 'valg'], ['billeder', 'Billeder', 'billeder'], ['noter', 'Noter', 'noter']];

function pkTegn(){
  const rod = document.getElementById('pkRod');
  if(!rod) return;
  const scrollY = window.scrollY;
  rod.textContent = '';

  const loggetInd = !!(trToken && pk.data);
  const titel = loggetInd ? (PK_FANER.find(f => f[0] === pk.fane) || PK_FANER[0])[1] : 'Piktogrammer';

  const hoved = pkEl('header', 'sidehoved');
  const titelDiv = pkEl('div');
  titelDiv.appendChild(pkEl('h1', 'sidehovedTitel', titel));
  titelDiv.appendChild(pkEl('p', 'sidehovedSub', 'Piktogrammer til ' + PK_BEBOER_NAVN));
  hoved.appendChild(titelDiv);
  if(loggetInd){
    const knapper = pkEl('div', 'pkHovedKnapper');
    const hjp = pkEl('button', 'pkHjaelpKnap', '?');
    hjp.type = 'button';
    hjp.setAttribute('aria-label', 'Hjælp');
    hjp.addEventListener('click', pkHjaelp);
    knapper.appendChild(hjp);
    knapper.appendChild(pkIkonKnap('oje', 'Se som ' + PK_BEBOER_NAVN, 'pkSeKnap', pkSeSom));
    hoved.appendChild(knapper);
  }
  rod.appendChild(hoved);

  const nav = document.getElementById('pkNav');
  nav.textContent = '';
  nav.hidden = !loggetInd;

  if(!trToken){
    const kort = pkEl('div', 'kort');
    kort.appendChild(pkEl('h3', null, 'Personalekode'));
    kort.appendChild(pkEl('p', null, 'Skriv koden for at styre billederne. Det er den samme kode som under Beboerapp.'));
    const r = pkEl('div', 'pkEkstra');
    const input = document.createElement('input');
    input.type = 'password'; input.id = 'pkKode'; input.autocomplete = 'off';
    input.setAttribute('aria-label', 'Personalekode');
    input.addEventListener('keydown', e => { if(e.key === 'Enter') pkLogind(); });
    r.appendChild(input);
    r.appendChild(pkKnap('Log ind', 'primaer', pkLogind));
    kort.appendChild(r);
    if(pk.fejl) kort.appendChild(pkEl('div', 'pkFejl', pk.fejl));
    rod.appendChild(kort);
    return;
  }

  if(!pk.data){
    rod.appendChild(pkEl('div', pk.fejl ? 'pkFejl' : 'loading', pk.fejl || 'Henter …'));
    return;
  }

  PK_FANER.forEach(([id, navn, ikon]) => {
    const f = pkEl('button', 'pkNavKnap' + (pk.fane === id ? ' aktiv' : ''));
    f.type = 'button';
    f.appendChild(pkIkon(ikon, 24));
    f.appendChild(pkEl('span', null, navn));
    if(pk.fane === id) f.setAttribute('aria-current', 'page');
    f.addEventListener('click', () => { pk.fane = id; pkTegn(); window.scrollTo(0, 0); });
    nav.appendChild(f);
  });

  // Er et valg i gang, så husk personalen på det, uanset hvilken fane der er åben
  if(pk.valg && pk.valg.aktivt && pk.fane !== 'valg'){
    const b = pkEl('div', 'pkValgBanner');
    b.appendChild(pkEl('span', null, 'Valg i gang på ' + PK_BEBOER_NAVN + 's iPad: "' + pk.valg.aktivt.spoergsmaal + '"'));
    b.appendChild(pkKnap('Gå til valget', 'primaer', () => { pk.fane = 'valg'; pkTegn(); window.scrollTo(0, 0); }));
    rod.appendChild(b);
  }

  if(pk.fane === 'billeder') pkTegnBilleder(rod);
  else if(pk.fane === 'valg') pkTegnValg(rod);
  else if(pk.fane === 'noter') pkTegnNoter(rod);

  window.scrollTo(0, scrollY);

  // De tre hjælpekort vises automatisk første gang man er logget ind
  if(!pk.hjaelpTjekket){
    pk.hjaelpTjekket = true;
    if(!pkLaes(PK_HJAELP_SET)) setTimeout(pkHjaelp, 0);
  }
}

// ---------- Lille hjælp: tre korte kort ----------

function pkHjaelp(){
  if(document.getElementById('pkHjaelp')) return;
  pkDialog('Kom godt i gang', (boks, luk) => {
    boks.id = 'pkHjaelp';
    [['1', 'Giv Leyla et valg', 'Tryk "Tag billeder til et valg" under Valg, og tag billeder af to ting, fx to kopper.'],
     ['2', 'Tilføj billeder', 'Under Billeder tager du et billede, giver det et navn og vælger en kategori.'],
     ['3', 'Noter Leylas svar', 'Når Leyla har valgt, trykker du, hvad hun gjorde. Det samles under Noter.']
    ].forEach(([nr, titel, tekst]) => {
      const k = pkEl('div', 'pkHjaelpKort');
      k.appendChild(pkEl('div', 'pkHjaelpNr', nr));
      const t = pkEl('div');
      t.appendChild(pkEl('div', 'pkAktNavn', titel));
      t.appendChild(pkEl('div', 'pkAktMeta', tekst));
      k.appendChild(t);
      boks.appendChild(k);
    });
    const rk = pkEl('div', 'pkKnapRække');
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Forstået', 'primaer', () => { pkSkriv(PK_HJAELP_SET, '1'); luk(); }));
    rk.appendChild(hoejre);
    boks.appendChild(rk);
  });
}

function pkLogUd(){
  trGemToken(null); pk.data = null; pk.valg = null; pk.noter = null; pk.fejl = '';
  pkTegn();
}

// ---------- Fanen Billeder ----------

function pkFab(ikon, label, handler){
  const b = pkEl('button', 'pkFab');
  b.type = 'button';
  b.setAttribute('aria-label', label);
  b.appendChild(pkIkon(ikon, 28));
  b.addEventListener('click', handler);
  return b;
}

// En kategori er synlig for Leyla, medmindre kontakten er slået fra
function pkKatVises(k){ return k.vises !== false; }

// Kontakt "Vis for Leyla" på en kategori. Slås den fra, forsvinder hele kategorien fra Leylas iPad.
// Billedernes egne til/fra-indstillinger røres ikke.
function pkKatKontakt(k){
  const boks = pkEl('div', 'pkKatKontakt');
  boks.appendChild(pkEl('span', null, 'Vis for ' + PK_BEBOER_NAVN));
  const sw = pkEl('button', 'pkSwitch');
  sw.type = 'button';
  sw.setAttribute('role', 'switch');
  sw.setAttribute('aria-label', 'Vis kategorien ' + k.navn + ' for ' + PK_BEBOER_NAVN);
  sw.setAttribute('aria-pressed', String(pkKatVises(k)));
  sw.addEventListener('click', async () => {
    const ny = !pkKatVises(k);
    sw.disabled = true;
    const res = await pkKald('personale_pik_kategori_vis', { p_id: k.id, p_vises: ny });
    if(res.fejl){ pkToast(res.fejl); sw.disabled = false; return; }
    pkToast(ny ? k.navn + ' vises nu for ' + PK_BEBOER_NAVN : k.navn + ' er skjult for ' + PK_BEBOER_NAVN);
    await pkHent();
  });
  boks.appendChild(sw);
  return boks;
}

function pkTegnBilleder(rod){
  const d = pk.data;
  if(pk.kat !== 'alle' && !d.kategorier.some(k => k.id === pk.kat)) pk.kat = 'alle';

  // Kategori-knapper (kan scrolles sidelæns)
  const chips = pkEl('div', 'pkChips');
  const lavChip = (tekst, aktiv, farve, handler, ekstra) => {
    const c = pkEl('button', 'pkChip' + (aktiv ? ' aktiv' : '') + (ekstra ? ' ' + ekstra : ''));
    c.type = 'button';
    if(farve){ const p = pkEl('span', 'pkPrik'); p.style.background = farve; c.appendChild(p); }
    c.appendChild(pkEl('span', null, tekst));
    c.addEventListener('click', handler);
    return c;
  };
  chips.appendChild(lavChip('Alle', pk.kat === 'alle', null, () => { pk.kat = 'alle'; pkTegn(); }));
  d.kategorier.forEach(k => chips.appendChild(lavChip(k.navn, pk.kat === k.id, k.farve, () => { pk.kat = k.id; pkTegn(); }, pkKatVises(k) ? '' : 'skjultKat')));
  chips.appendChild(lavChip('+ Kategori', false, null, () => pkRedigerKategori(null), 'ny'));
  rod.appendChild(chips);

  // Værktøjslinje: søg og rediger kategori
  const vt = pkEl('div', 'pkVaerktoej');
  const soeg = document.createElement('input');
  soeg.type = 'search'; soeg.className = 'pkSoeg'; soeg.placeholder = 'Søg i billeder';
  soeg.setAttribute('aria-label', 'Søg i billeder');
  soeg.value = pk.soeg;
  soeg.addEventListener('input', () => {
    pk.soeg = soeg.value;
    const pos = soeg.selectionStart;
    pkTegn();
    const ny = document.querySelector('.pkSoeg');
    if(ny){ ny.focus(); try { ny.setSelectionRange(pos, pos); } catch(e){ /* ignorer */ } }
  });
  vt.appendChild(soeg);
  const valgtKat = d.kategorier.find(k => k.id === pk.kat);
  if(valgtKat) vt.appendChild(pkKnap('Rediger kategori', '', () => pkRedigerKategori(valgtKat)));
  rod.appendChild(vt);

  if(!d.kategorier.length){
    rod.appendChild(pkEl('div', 'pkInfo', 'Der er ingen kategorier endnu. Tryk "+ Kategori" for at begynde.'));
    return;
  }

  const q = pk.soeg.trim().toLowerCase();
  const udenFil = d.piktogrammer.filter(p => !p.sti).length;
  if(udenFil) rod.appendChild(pkEl('div', 'pkInfo', udenFil + ' billeder mangler billedfil og vises ikke for ' + PK_BEBOER_NAVN + '. Tryk på dem for at vælge et billede.'));

  let vist = 0;
  d.kategorier.forEach(k => {
    if(pk.kat !== 'alle' && pk.kat !== k.id) return;
    const alle = d.piktogrammer.filter(p => p.kategori_id === k.id);
    const liste = q ? alle.filter(p => p.navn.toLowerCase().indexOf(q) >= 0) : alle;
    if(q && !liste.length) return;
    vist++;

    const sek = pkEl('section', 'pkKat' + (pkKatVises(k) ? '' : ' skjultKat'));
    const h = pkEl('div', 'pkKatHoved');
    const prik = pkEl('span', 'pkPrik'); prik.style.background = k.farve;
    h.appendChild(prik);
    h.appendChild(pkEl('div', 'pkKatNavn', k.navn));
    h.appendChild(pkKatKontakt(k));
    sek.appendChild(h);
    if(!pkKatVises(k)) sek.appendChild(pkEl('div', 'pkAktMeta pkKatSkjultTekst', 'Hele kategorien er skjult for ' + PK_BEBOER_NAVN + '.'));
    const g = pkEl('div', 'pkGitter');
    if(!liste.length) g.appendChild(pkEl('div', 'pkInfo', 'Ingen billeder i denne kategori endnu.'));
    liste.forEach(p => g.appendChild(pkFelt(p, k)));
    sek.appendChild(g);
    rod.appendChild(sek);
  });
  if(q && !vist) rod.appendChild(pkEl('div', 'pkInfo', 'Ingen billeder passer til "' + pk.soeg + '".'));

  rod.appendChild(pkFab('kamera', 'Tilføj billede', () => {
    if(!d.kategorier.length){ pkToast('Opret først en kategori.'); return; }
    pkVaelgBillede(true, filer => pkTilfoej(filer));
  }));
}

// Et billede i gitteret: tryk åbner redigering (her ændres også placeringen med pilene)
function pkFelt(p, k){
  const f = pkEl('button', 'pkTile' + (p.vises ? '' : ' skjult'));
  f.type = 'button';
  f.dataset.id = p.id;
  f.setAttribute('aria-label', 'Ret ' + p.navn);
  f.style.setProperty('--k', k.farve);
  const bil = pkEl('div', 'pkBillede' + (p.sti ? '' : ' mangler'));
  if(p.sti) bil.appendChild(pkBilledeEl(p.sti, p.navn)); else bil.textContent = 'Mangler billede';
  if(!p.vises) bil.appendChild(pkEl('span', 'pkSkjultMaerke', 'Skjult'));
  f.appendChild(bil);
  f.appendChild(pkEl('div', 'pkNavn', p.navn));
  f.addEventListener('click', () => pkRedigerBillede(p));
  return f;
}

async function pkGemRaekkefoelge(hvad, ider){
  const res = await pkKald('personale_pik_raekkefoelge', { p_hvad: hvad, p_ider: ider });
  if(res.fejl){ pkToast(res.fejl); return false; }
  await pkHent();
  return true;
}

// ---------- Tilføj mange billeder ----------

// Kategorien fra sidste billede huskes (localStorage). Ellers den åbne kategori, ellers den første.
function pkStandardKat(){
  const d = pk.data;
  const sidste = pkLaes(PK_SIDSTE_KAT);
  if(sidste && d.kategorier.some(k => k.id === sidste)) return sidste;
  if(d.kategorier.some(k => k.id === pk.kat)) return pk.kat;
  return d.kategorier[0].id;
}

// Åbner kameraet med det samme (skal ske direkte i et tryk, ellers blokerer iPhone det)
let pkKameraInput = null;
function pkTagEt(videre){
  if(pkKameraInput) pkKameraInput.remove();
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true;
  inp.setAttribute('capture', 'environment');
  inp.addEventListener('change', () => {
    const filer = inp.files ? Array.from(inp.files) : [];
    inp.remove();
    if(pkKameraInput === inp) pkKameraInput = null;
    if(filer.length) videre(filer);
  });
  document.body.appendChild(inp);
  pkKameraInput = inp;
  inp.click();
}

function pkTilfoej(filer){
  const d = pk.data;
  const rader = filer.map((f, i) => ({
    nr: i, fil: f, navn: pkNavnFraFil(f.name), kategori_id: pkStandardKat(),
    sti: null, preview: URL.createObjectURL(f), status: 'Klargør …', fejl: false, fjernet: false
  }));
  let gemmer = false;

  pkDialog('Tilføj billeder', (boks, luk) => {
    boks.appendChild(pkEl('p', null, 'Skriv et navn og vælg kategori.'));
    const liste = pkEl('div');
    boks.appendChild(liste);
    const fejl = pkEl('div', 'pkFejl');
    boks.appendChild(fejl);
    const rk = pkEl('div', 'pkKnapRække');
    const annuller = pkKnap('Annuller', '', async () => {
      luk();
      rader.forEach(r => URL.revokeObjectURL(r.preview));
      for(const r of rader){ if(r.sti) await pkSletFil(r.sti); }
    });
    const gem = pkKnap('Gem', 'primaer');
    const gemOgEt = pkKnap('Gem og tag et til', '');
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(gemOgEt);
    hoejre.appendChild(gem);
    rk.appendChild(annuller); rk.appendChild(hoejre);
    boks.appendChild(rk);

    function opdaterGem(){
      const aktive = rader.filter(r => !r.fjernet);
      const klar = aktive.length > 0 && aktive.every(r => r.sti && r.navn.trim());
      gem.disabled = !klar || gemmer;
      gemOgEt.disabled = !klar || gemmer;
      gem.textContent = aktive.length > 1 ? 'Gem ' + aktive.length + ' billeder' : 'Gem';
    }

    function tegnRaekker(){
      liste.textContent = '';
      rader.filter(r => !r.fjernet).forEach(r => {
        const rk2 = pkEl('div', 'pkTilfoejRække');
        const img = document.createElement('img'); img.src = r.preview; img.alt = '';
        rk2.appendChild(img);
        const navn = document.createElement('input');
        navn.type = 'text'; navn.value = r.navn; navn.maxLength = 60; navn.setAttribute('aria-label', 'Navn');
        navn.addEventListener('input', () => { r.navn = navn.value; opdaterGem(); });
        rk2.appendChild(navn);
        const sel = pkKategoriVaelger(r.kategori_id);
        sel.setAttribute('aria-label', 'Kategori');
        sel.addEventListener('change', () => { r.kategori_id = sel.value; pkSkriv(PK_SIDSTE_KAT, sel.value); });
        rk2.appendChild(sel);
        rk2.appendChild(pkEl('span', 'pkStatus', r.fejl ? 'Fejlede' : (r.sti ? 'Klar' : r.status)));
        const fjern = pkKnap('✕', '', async () => { r.fjernet = true; if(r.sti) await pkSletFil(r.sti); tegnRaekker(); opdaterGem(); });
        fjern.setAttribute('aria-label', 'Fjern');
        rk2.appendChild(fjern);
        liste.appendChild(rk2);
      });
      opdaterGem();
    }
    tegnRaekker();

    async function gemAlle(tagEtTil){
      // Kameraet åbnes straks, mens trykket stadig tæller (gemmes bagefter)
      if(tagEtTil) pkTagEt(filer => pkTilfoej(filer));
      gemmer = true; opdaterGem();
      const res = await pkKald('personale_pik_tilfoej', {
        p_liste: rader.filter(r => !r.fjernet).map(r => ({ navn: r.navn.trim(), kategori_id: r.kategori_id, billede_path: r.sti }))
      });
      gemmer = false;
      if(res.fejl){ fejl.textContent = res.fejl; opdaterGem(); return; }
      const sidste = rader.filter(r => !r.fjernet).pop();
      if(sidste) pkSkriv(PK_SIDSTE_KAT, sidste.kategori_id);
      luk();
      rader.forEach(r => URL.revokeObjectURL(r.preview));
      pkToast(res.data + (res.data === 1 ? ' billede tilføjet' : ' billeder tilføjet'));
      pkHent();
    }
    gem.addEventListener('click', () => gemAlle(false));
    gemOgEt.addEventListener('click', () => gemAlle(true));

    // Skalér og upload ét ad gangen, så en lille iPad ikke går i knæ
    (async () => {
      for(const r of rader){
        if(r.fjernet) continue;
        try {
          r.status = 'Skalerer …'; tegnRaekker();
          const blob = await pkSkaler(r.fil);
          r.status = 'Uploader …'; tegnRaekker();
          r.sti = await pkUpload(blob);
          if(r.fjernet){ await pkSletFil(r.sti); r.sti = null; }
        } catch(e){
          r.fejl = true; r.status = 'Fejlede';
          fejl.textContent = e.message || 'Et billede kunne ikke uploades. Fjern det og prøv igen.';
        }
        tegnRaekker();
      }
    })();
  }, true);
}

// ---------- Ret et billede ----------

function pkRedigerBillede(p){
  const d = pk.data;
  let nySti = null, nyPreview = null;

  pkDialog('Ret billede', (boks, luk) => {
    const visning = pkEl('div', 'pkStortBillede');
    function tegnBillede(){
      visning.textContent = '';
      const sti = nySti || p.sti;
      if(nyPreview) { const i = document.createElement('img'); i.src = nyPreview; i.alt = ''; visning.appendChild(i); }
      else if(sti) visning.appendChild(pkBilledeEl(sti, p.navn));
      else visning.appendChild(pkEl('div', 'pkInfo', 'Der er endnu intet billede. Tryk "Skift billede".'));
    }
    tegnBillede();
    boks.appendChild(visning);

    const status = pkEl('div', 'pkFejl');
    async function nyFil(filer){
      if(!filer || !filer[0]) return;
      status.textContent = '';
      try {
        const blob = await pkSkaler(filer[0]);
        if(nySti) await pkSletFil(nySti);
        nySti = await pkUpload(blob);
        if(nyPreview) URL.revokeObjectURL(nyPreview);
        nyPreview = URL.createObjectURL(blob);
        tegnBillede();
        gem.disabled = false;
      } catch(e){ status.textContent = e.message || 'Billedet kunne ikke uploades.'; }
    }
    const skift = pkKnap('Skift billede', '', () => pkVaelgBillede(false, nyFil));
    boks.appendChild(pkEl('div', 'pkFeltRække')).appendChild(skift);

    const navn = document.createElement('input');
    navn.type = 'text'; navn.value = p.navn; navn.maxLength = 60;
    boks.appendChild(pkFeltRække('Navn', navn, 'pkRetNavn'));

    const sel = pkKategoriVaelger(p.kategori_id);
    boks.appendChild(pkFeltRække('Kategori', sel, 'pkRetKat'));

    // Vises for beboeren (skjulte billeder slettes ikke)
    let visesNy = p.vises;
    const visesRække = pkEl('div', 'pkFeltRække pkVisesRække');
    visesRække.appendChild(pkEl('label', null, 'Vises for ' + PK_BEBOER_NAVN));
    const sw = pkEl('button', 'pkSwitch');
    sw.type = 'button';
    sw.setAttribute('role', 'switch');
    sw.setAttribute('aria-pressed', String(visesNy));
    sw.setAttribute('aria-label', 'Vises for ' + PK_BEBOER_NAVN);
    sw.addEventListener('click', () => { visesNy = !visesNy; sw.setAttribute('aria-pressed', String(visesNy)); gem.disabled = false; });
    visesRække.appendChild(sw);
    boks.appendChild(visesRække);

    // Rækkefølge inden for kategorien: to store pile. Op/frem = tættere på toppen af kategorien.
    const raek = pkEl('div', 'pkFeltRække');
    raek.appendChild(pkEl('label', null, 'Placering i kategorien'));
    const pile = pkEl('div', 'pkPileRække');
    const kategoriIder = () => pk.data.piktogrammer.filter(x => x.kategori_id === p.kategori_id).map(x => x.id);
    const op = pkIkonKnap('op', 'Frem', 'pkPil', () => flytEt(-1));
    const ned = pkIkonKnap('ned', 'Tilbage', 'pkPil', () => flytEt(1));
    function opdaterPile(){
      const l = kategoriIder(), i = l.indexOf(p.id);
      op.disabled = i <= 0;
      ned.disabled = i < 0 || i >= l.length - 1;
    }
    async function flytEt(retning){
      const l = kategoriIder();
      const i = l.indexOf(p.id), j = i + retning;
      if(i < 0 || j < 0 || j >= l.length) return;
      [l[i], l[j]] = [l[j], l[i]];
      op.disabled = true; ned.disabled = true;
      await pkGemRaekkefoelge('piktogrammer', l);   // samme databasefunktion som før
      opdaterPile();
    }
    opdaterPile();
    pile.appendChild(op); pile.appendChild(ned);
    raek.appendChild(pile);
    boks.appendChild(raek);

    const fejl = pkEl('div', 'pkFejl');
    boks.appendChild(fejl);

    const rk = pkEl('div', 'pkKnapRække');
    rk.appendChild(pkKnap('Slet', 'fare', async () => {
      const ja = await pkBekraeft('Slet billede?',
        '"' + p.navn + '" fjernes fra billedlisten og fra faste valg. Det kan ikke fortrydes her.', 'Ja, slet');
      if(!ja) return;
      const res = await pkKald('personale_pik_slet', { p_id: p.id });
      if(res.fejl){ fejl.textContent = res.fejl; return; }
      if(nySti) await pkSletFil(nySti);
      luk(); pkToast('Billedet er slettet'); pkHent();
    }));
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Annuller', '', async () => { if(nySti) await pkSletFil(nySti); luk(); }));
    const gem = pkKnap('Gem', 'primaer');
    gem.disabled = true;
    const maybeAktiver = () => { gem.disabled = false; };
    navn.addEventListener('input', maybeAktiver);
    sel.addEventListener('change', maybeAktiver);
    gem.addEventListener('click', async () => {
      if(!navn.value.trim()){ fejl.textContent = 'Giv billedet et navn.'; return; }
      const res = await pkKald('personale_pik_ret', {
        p_id: p.id, p_navn: navn.value.trim(),
        p_kategori_id: sel.value !== p.kategori_id ? sel.value : null,
        p_billede_path: nySti, p_vises: visesNy !== p.vises ? visesNy : null
      });
      if(res.fejl){ fejl.textContent = res.fejl; return; }
      if(nySti && p.sti) await pkSletFil(p.sti);   // gammel fil ryddes, hvis ingen andre bruger den
      luk(); pkHent();
    });
    hoejre.appendChild(gem);
    rk.appendChild(hoejre);
    boks.appendChild(rk);
  });
}

// ---------- Kategorier ----------

function pkRedigerKategori(k){
  const d = pk.data;
  const ny = !k;
  let farve = k ? k.farve : PK_FARVER[d.kategorier.length % PK_FARVER.length];

  pkDialog(ny ? 'Ny kategori' : 'Ret kategori', (boks, luk) => {
    const navn = document.createElement('input');
    navn.type = 'text'; navn.maxLength = 40; navn.value = k ? k.navn : '';
    boks.appendChild(pkFeltRække('Navn', navn, 'pkKatNavnFelt'));

    const fr = pkEl('div', 'pkFeltRække');
    fr.appendChild(pkEl('label', null, 'Farve (bruges ens overalt som genkendelse)'));
    const valg = pkEl('div', 'pkFarver');
    function tegnFarver(){
      valg.textContent = '';
      PK_FARVER.forEach(f => {
        const b = pkEl('button', 'pkFarveValg' + (f.toLowerCase() === farve.toLowerCase() ? ' valgt' : ''));
        b.type = 'button'; b.style.background = f; b.setAttribute('aria-label', 'Farve ' + f);
        b.addEventListener('click', () => { farve = f; tegnFarver(); });
        valg.appendChild(b);
      });
      const eget = document.createElement('input');
      eget.type = 'color'; eget.value = farve; eget.setAttribute('aria-label', 'Egen farve');
      eget.addEventListener('input', () => { farve = eget.value; });
      eget.addEventListener('change', tegnFarver);
      valg.appendChild(eget);
    }
    tegnFarver();
    fr.appendChild(valg);
    boks.appendChild(fr);

    if(!ny){
      const raek = pkEl('div', 'pkFeltRække');
      raek.appendChild(pkEl('label', null, 'Placering'));
      const pile = pkEl('div', 'pkEkstra');
      ['↑ Op', '↓ Ned'].forEach((tekst, retning) => {
        const b = pkEl('button', null, tekst); b.type = 'button';
        b.addEventListener('click', async () => {
          const ider = d.kategorier.map(x => x.id);
          const i = ider.indexOf(k.id), j = retning === 0 ? i - 1 : i + 1;
          if(i < 0 || j < 0 || j >= ider.length) return;
          [ider[i], ider[j]] = [ider[j], ider[i]];
          await pkGemRaekkefoelge('kategorier', ider);
        });
        pile.appendChild(b);
      });
      raek.appendChild(pile);
      boks.appendChild(raek);
    }

    const fejl = pkEl('div', 'pkFejl');
    boks.appendChild(fejl);
    const rk = pkEl('div', 'pkKnapRække');
    if(!ny){
      rk.appendChild(pkKnap('Slet', 'fare', async () => {
        const antal = d.piktogrammer.filter(p => p.kategori_id === k.id).length;
        const ja = await pkBekraeft('Slet kategori?',
          'Kategorien "' + k.navn + '"' + (antal ? ' og dens ' + antal + ' billeder' : '') +
          ' fjernes, også fra faste valg.', 'Ja, slet');
        if(!ja) return;
        const res = await pkKald('personale_pik_kategori_slet', { p_id: k.id });
        if(res.fejl){ fejl.textContent = res.fejl; return; }
        luk(); pkToast('Kategorien er slettet'); pkHent();
      }));
    }
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Annuller', '', luk));
    hoejre.appendChild(pkKnap('Gem', 'primaer', async () => {
      if(!navn.value.trim()){ fejl.textContent = 'Giv kategorien et navn.'; return; }
      const res = await pkKald('personale_pik_kategori_gem', { p_id: k ? k.id : null, p_navn: navn.value.trim(), p_farve: farve });
      if(res.fejl){ fejl.textContent = res.fejl; return; }
      luk(); pkHent();
    }));
    rk.appendChild(hoejre);
    boks.appendChild(rk);
  });
}

// ---------- Se som beboeren ----------
// Viser beboerens egen forside (leyla-v2) i en ramme. Den bruger sit eget login på enheden.

function pkSeSom(){
  const se = pkEl('div', 'pkSe');
  const hoved = pkEl('div', 'pkSeHoved');
  hoved.appendChild(pkEl('span', null, 'Sådan ser ' + PK_BEBOER_NAVN + ' det'));
  const luk = pkEl('button', null, 'Luk');
  luk.type = 'button';
  luk.addEventListener('click', () => { se.remove(); pkHent(); });
  hoved.appendChild(luk);
  se.appendChild(hoved);
  const ramme = document.createElement('iframe');
  ramme.src = '../leyla-v2/';
  ramme.title = 'Sådan ser ' + PK_BEBOER_NAVN + ' det';
  se.appendChild(ramme);
  document.body.appendChild(se);
}

// ==================================================================
// Fanen Valg og Noter (Del 4)
// ==================================================================
// Valg: faste valg, valg i gang på beboerens iPad, og billeder til Ja / Nej / Mere.
// Noter: seneste registreringer som tekst til journalen. Ingen grafer, ingen statistik.
// Funktioner: shared/piktogram-valg-schema.sql

function pkBilledeMedId(id){ return pk.data.piktogrammer.find(p => p.id === id) || null; }

// Hjælper: vælger af billeder (til faste valg, hurtige valg og Ja/Nej/Mere).
// valgte = liste af id'er (rækkefølgen er rækkefølgen på iPad'en). maks = hvor mange der må vælges.
function pkBygVaelger(boks, valgte, maks, vedAendring){
  const stribe = pkEl('div', 'pkValgStribe');
  const soeg = document.createElement('input');
  soeg.type = 'search'; soeg.placeholder = 'Søg i billeder'; soeg.setAttribute('aria-label', 'Søg i billeder');
  soeg.style.width = '100%'; soeg.style.minHeight = '46px'; soeg.style.marginBottom = '10px';
  const gitter = pkEl('div');
  boks.appendChild(stribe); boks.appendChild(soeg); boks.appendChild(gitter);

  function tegn(){
    stribe.textContent = '';
    if(!valgte.length) stribe.appendChild(pkEl('span', 'pkAktMeta', 'Ingen billeder valgt endnu.'));
    valgte.forEach((id, i) => {
      const p = pkBilledeMedId(id);
      if(!p) return;
      const b = pkEl('button', 'pkVaelgFelt valgt'); b.type = 'button';
      b.setAttribute('aria-label', 'Fjern ' + p.navn);
      b.appendChild(pkBilledeEl(p.sti, p.navn));
      b.appendChild(document.createTextNode((maks > 1 ? (i + 1) + '. ' : '') + p.navn + ' ✕'));
      b.addEventListener('click', () => { valgte.splice(i, 1); tegn(); vedAendring(); });
      stribe.appendChild(b);
    });

    gitter.textContent = '';
    const q = soeg.value.trim().toLowerCase();
    let fundet = 0;
    pk.data.kategorier.forEach(k => {
      const liste = pk.data.piktogrammer.filter(p => p.kategori_id === k.id && p.sti && (!q || p.navn.toLowerCase().indexOf(q) >= 0));
      if(!liste.length) return;
      fundet += liste.length;
      const h = pkEl('div', 'pkKatHoved');
      const prik = pkEl('span', 'pkPrik'); prik.style.background = k.farve;
      h.appendChild(prik); h.appendChild(pkEl('div', 'pkKatNavn', k.navn));
      gitter.appendChild(h);
      const g = pkEl('div', 'pkVaelgGitter');
      liste.forEach(p => {
        const valgt = valgte.indexOf(p.id) >= 0;
        const b = pkEl('button', 'pkVaelgFelt' + (valgt ? ' valgt' : '')); b.type = 'button';
        b.appendChild(pkBilledeEl(p.sti, p.navn));
        b.appendChild(document.createTextNode(p.navn));
        b.addEventListener('click', () => {
          const i = valgte.indexOf(p.id);
          if(i >= 0) valgte.splice(i, 1);
          else if(maks === 1) valgte.splice(0, 1, p.id);
          else if(valgte.length < maks) valgte.push(p.id);
          else { pkToast('Der kan højst vælges ' + maks + ' billeder.'); return; }
          tegn(); vedAendring();
        });
        g.appendChild(b);
      });
      gitter.appendChild(g);
    });
    if(!fundet) gitter.appendChild(pkEl('div', 'pkInfo', 'Ingen billeder passer.'));
  }
  soeg.addEventListener('input', tegn);
  tegn();
}

function pkTegnValg(rod){
  const d = pk.data;
  const valg = pk.valg || {};

  // ---------- Hurtigt valg med kameraet ----------
  const fotoKnap = pkEl('button', 'pkStorKnap pkFotoKnap');
  fotoKnap.type = 'button';
  fotoKnap.appendChild(pkIkon('kamera', 28));
  fotoKnap.appendChild(pkEl('span', null, 'Tag billeder til et valg'));
  fotoKnap.addEventListener('click', pkFotoValg);
  rod.appendChild(fotoKnap);

  // ---------- Valg i gang ----------
  if(valg.aktivt) rod.appendChild(pkAktivtValgKort(valg.aktivt));

  // ---------- Vælg 2-4 billeder ----------
  pk.valgte = pk.valgte.filter(id => pkBilledeMedId(id));
  rod.appendChild(pkEl('div', 'pkSektionTekst', valg.aktivt ? 'Nyt valg' : 'Vælg 2 billeder'));
  const side = pkEl('div', 'pkValgSide');
  const vaelger = pkEl('div', 'pkVaelgBoks');
  const opdater = () => { start.disabled = pk.valgte.length < 2; };
  pkBygVaelger(vaelger, pk.valgte, 4, () => { opdater(); fejl.textContent = ''; });
  side.appendChild(vaelger);
  side.appendChild(pkEl('p', 'pkAktMeta', 'Tryk på billederne for at vælge dem (2 til 4). Tryk på et valgt billede øverst for at fjerne det igen.'));

  const sp = document.createElement('input');
  sp.type = 'text'; sp.maxLength = 120; sp.placeholder = 'Hvad vil du nu?';
  sp.value = pk.spoergsmaal;
  sp.setAttribute('aria-label', 'Spørgsmål (valgfrit)');
  sp.addEventListener('input', () => { pk.spoergsmaal = sp.value; });
  side.appendChild(pkFeltRække('Spørgsmål (valgfrit, siges højt)', sp, 'pkSpoergsmaal'));

  const fejl = pkEl('div', 'pkFejl');
  const start = pkEl('button', 'pkStorKnap', 'Vis til ' + PK_BEBOER_NAVN);
  start.type = 'button';
  start.addEventListener('click', async () => {
    if(pk.valgte.length < 2){ fejl.textContent = 'Vælg mindst 2 billeder.'; return; }
    start.disabled = true;
    const ok = await pkStartValg(null, pk.valgte.slice(), pk.spoergsmaal.trim() || 'Hvad vil du nu?');
    if(ok){ pk.valgte = []; pk.spoergsmaal = ''; pkTegn(); } else { opdater(); }
  });
  opdater();
  side.appendChild(start);
  side.appendChild(fejl);
  rod.appendChild(side);

  // ---------- Faste valg: ét tryk ----------
  rod.appendChild(pkEl('div', 'pkSektionTekst', 'Faste valg'));
  if(!d.faste_valg.length){
    rod.appendChild(pkEl('p', 'pkAktMeta', 'Der er ingen faste valg endnu. Et fast valg har 2-4 billeder og et spørgsmål, der siges højt, fx "Vil du gå eller cykle?".'));
  }
  d.faste_valg.forEach(v => {
    const r = pkEl('div', 'pkFastRække');
    const k = pkEl('button', 'pkFastKnap');
    k.type = 'button';
    const stribe = pkEl('div', 'pkMiniStribe');
    v.piktogram_ids.forEach(id => {
      const p = pkBilledeMedId(id);
      const b = pkEl('div', 'pkAktBillede');
      if(p && p.sti) b.appendChild(pkBilledeEl(p.sti, p.navn));
      stribe.appendChild(b);
    });
    k.appendChild(stribe);
    const t = pkEl('div', 'pkAktTekst');
    t.appendChild(pkEl('div', 'pkAktNavn', v.navn));
    t.appendChild(pkEl('div', 'pkAktMeta', '"' + v.sporgsmaal + '"'));
    k.appendChild(t);
    k.addEventListener('click', () => pkStartValg(v.id, null, null));
    r.appendChild(k);
    r.appendChild(pkKnap('Ret', '', () => pkRedigerValg(v)));
    rod.appendChild(r);
  });
  const nyt = pkIkonKnap('plus', 'Nyt fast valg', '', () => pkRedigerValg(null));
  nyt.classList.add('pkBred');
  rod.appendChild(nyt);

  // ---------- Ja, Nej og Mere ----------
  const jnm = pkEl('div', 'kort pkJnmKort');
  jnm.appendChild(pkEl('h3', null, 'Ja, Nej og Mere'));
  jnm.appendChild(pkEl('p', 'pkAktMeta', 'Standard er tommel op, tommel ned og et plus. Du kan erstatte dem med egne billeder, fx tegnet for "mere" fra tegn til tale.'));
  const eget = valg.ja_nej_mere || {};
  const raekke = pkEl('div', 'pkJnmRække');
  [['ja', 'Ja', 'Tommel op'], ['nej', 'Nej', 'Tommel ned'], ['mere', 'Mere', 'Plus']].forEach(([noegle, navn, standard]) => {
    const b = pkEl('button', 'pkJnm ' + noegle); b.type = 'button';
    const p = eget[noegle] ? pkBilledeMedId(eget[noegle]) : null;
    const bil = pkEl('div', 'pkJnmBillede');
    if(p && p.sti) bil.appendChild(pkBilledeEl(p.sti, p.navn)); else bil.textContent = standard;
    b.appendChild(bil);
    b.appendChild(pkEl('div', 'pkAktNavn', navn));
    b.appendChild(pkEl('div', 'pkAktMeta', p ? p.navn : 'Standardsymbol'));
    b.addEventListener('click', () => pkVaelgJnm(noegle, navn));
    raekke.appendChild(b);
  });
  jnm.appendChild(raekke);
  rod.appendChild(jnm);
}

// Tag 2-4 billeder af de rigtige ting og vis dem til Leyla med det samme.
// Billederne skaleres og uploades som sædvanligt og gemmes som SKJULTE billeder i kategorien
// "Fotos til valg" (skjult for Leyla), så de ikke fylder i hendes gitter. Selve valget og
// kategorien oprettes af databasefunktionen personale_pik_foto_valg (shared/piktogram-kategori-synlig.sql).
function pkFotoValg(){
  const fotos = [];            // { fil, preview, sti, status, fejl, fjernet }
  const MAKS = 4;
  let sender = false;

  pkDialog('Tag billeder til et valg', (boks, luk) => {
    boks.appendChild(pkEl('p', null, 'Tag 2 billeder (op til 4) af de rigtige ting, fx to kopper. Tryk så "Vis til ' + PK_BEBOER_NAVN + '".'));
    const stribe = pkEl('div', 'pkFotoStribe');
    boks.appendChild(stribe);

    const inp = document.createElement('input');
    inp.type = 'file'; inp.accept = 'image/*'; inp.hidden = true;
    inp.setAttribute('capture', 'environment');
    boks.appendChild(inp);

    const sp = document.createElement('input');
    sp.type = 'text'; sp.maxLength = 120; sp.value = 'Hvad vil du?';
    sp.setAttribute('aria-label', 'Spørgsmål der siges højt');
    boks.appendChild(pkFeltRække('Spørgsmål (siges højt)', sp, 'pkFotoSp'));

    const fejl = pkEl('div', 'pkFejl');
    boks.appendChild(fejl);

    const tag = pkIkonKnap('kamera', 'Tag billede', 'primaer', () => inp.click());
    const vis = pkKnap('Vis til ' + PK_BEBOER_NAVN, 'primaer');
    const annuller = pkKnap('Annuller', '', async () => {
      luk();
      fotos.forEach(f => URL.revokeObjectURL(f.preview));
      for(const f of fotos){ if(f.sti) await pkSletFil(f.sti); }
    });
    const rk = pkEl('div', 'pkKnapRække');
    rk.appendChild(annuller);
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(tag);
    hoejre.appendChild(vis);
    rk.appendChild(hoejre);
    boks.appendChild(rk);

    const aktive = () => fotos.filter(f => !f.fjernet);
    function opdater(){
      const a = aktive();
      vis.disabled = sender || a.length < 2 || !a.every(f => f.sti);
      tag.disabled = sender || a.length >= MAKS;
    }
    function tegn(){
      stribe.textContent = '';
      aktive().forEach(f => {
        const b = pkEl('div', 'pkFotoFelt');
        const img = document.createElement('img'); img.src = f.preview; img.alt = '';
        b.appendChild(img);
        b.appendChild(pkEl('div', 'pkAktMeta', f.fejl ? 'Fejlede' : (f.sti ? 'Klar' : f.status)));
        const fjern = pkEl('button', 'pkFotoFjern', '✕');
        fjern.type = 'button';
        fjern.setAttribute('aria-label', 'Fjern billedet');
        fjern.addEventListener('click', async () => {
          f.fjernet = true; tegn(); opdater();
          if(f.sti) await pkSletFil(f.sti);
        });
        b.appendChild(fjern);
        stribe.appendChild(b);
      });
      if(!aktive().length) stribe.appendChild(pkEl('div', 'pkAktMeta', 'Ingen billeder endnu. Tryk "Tag billede".'));
      opdater();
    }

    // Skalér og upload hvert billede, så snart det er taget
    async function behandl(f){
      try {
        f.status = 'Skalerer …'; tegn();
        const blob = await pkSkaler(f.fil);
        f.status = 'Uploader …'; tegn();
        f.sti = await pkUpload(blob);
        if(f.fjernet){ await pkSletFil(f.sti); f.sti = null; }
      } catch(e){
        f.fejl = true; f.status = 'Fejlede';
        fejl.textContent = e.message || 'Et billede kunne ikke uploades. Fjern det og prøv igen.';
      }
      tegn();
    }
    inp.addEventListener('change', () => {
      const filer = inp.files ? Array.from(inp.files) : [];
      inp.value = '';
      fejl.textContent = '';
      filer.slice(0, MAKS - aktive().length).forEach(fil => {
        const f = { fil, preview: URL.createObjectURL(fil), sti: null, status: 'Klargør …', fejl: false, fjernet: false };
        fotos.push(f);
        behandl(f);
      });
    });

    vis.addEventListener('click', async () => {
      const klar = aktive().filter(f => f.sti);
      if(klar.length < 2){ fejl.textContent = 'Tag mindst 2 billeder.'; return; }
      sender = true; opdater();
      const res = await pkKald('personale_pik_foto_valg', {
        p_stier: klar.map(f => f.sti), p_spoergsmaal: sp.value.trim() || 'Hvad vil du?'
      });
      sender = false;
      if(res.fejl){ fejl.textContent = res.fejl; opdater(); return; }
      fotos.forEach(f => URL.revokeObjectURL(f.preview));
      luk();
      pkToast('Valget vises nu på ' + PK_BEBOER_NAVN + 's iPad');
      pkHent();
    });

    tegn();
  });
}

// Faste valg: opret / ret / slet
function pkRedigerValg(v){
  const ny = !v;
  const valgte = v ? v.piktogram_ids.slice() : [];
  pkDialog(ny ? 'Nyt fast valg' : 'Ret fast valg', (boks, luk) => {
    const navn = document.createElement('input');
    navn.type = 'text'; navn.maxLength = 60; navn.value = v ? v.navn : ''; navn.placeholder = 'Fx Gåtur eller cykeltur';
    boks.appendChild(pkFeltRække('Navn (til personalet)', navn, 'pkValgNavn'));
    const sp = document.createElement('input');
    sp.type = 'text'; sp.maxLength = 120; sp.value = v ? v.sporgsmaal : ''; sp.placeholder = 'Fx Vil du gå eller cykle?';
    boks.appendChild(pkFeltRække('Spørgsmål (siges højt)', sp, 'pkValgSp'));
    boks.appendChild(pkEl('p', 'pkAktMeta', 'Vælg 2-4 billeder. Rækkefølgen er den, de står i på iPad\'en.'));
    const fejl = pkEl('div', 'pkFejl');
    pkBygVaelger(boks, valgte, 4, () => { fejl.textContent = ''; });
    boks.appendChild(fejl);

    const rk = pkEl('div', 'pkKnapRække');
    if(!ny){
      rk.appendChild(pkKnap('Slet', 'fare', async () => {
        const ja = await pkBekraeft('Slet fast valg?', '"' + v.navn + '" fjernes.', 'Ja, slet');
        if(!ja) return;
        const res = await pkKald('personale_pik_valg_slet', { p_id: v.id });
        if(res.fejl){ fejl.textContent = res.fejl; return; }
        luk(); pkToast('Valget er slettet'); pkHent();
      }));
    }
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Annuller', '', luk));
    hoejre.appendChild(pkKnap('Gem', 'primaer', async () => {
      if(!navn.value.trim()){ fejl.textContent = 'Giv valget et navn.'; return; }
      if(!sp.value.trim()){ fejl.textContent = 'Skriv spørgsmålet, der skal siges højt.'; return; }
      if(valgte.length < 2){ fejl.textContent = 'Vælg mindst 2 billeder.'; return; }
      const res = await pkKald('personale_pik_valg_gem', {
        p_id: v ? v.id : null, p_navn: navn.value.trim(), p_sporgsmaal: sp.value.trim(), p_piktogram_ids: valgte
      });
      if(res.fejl){ fejl.textContent = res.fejl; return; }
      luk(); pkToast('Gemt'); pkHent();
    }));
    rk.appendChild(hoejre);
    boks.appendChild(rk);
  }, true);
}

// Start et valg på beboerens iPad
async function pkStartValg(fastId, ider, spoergsmaal){
  const res = await pkKald('personale_pik_valg_start', { p_fast_valg_id: fastId, p_piktogram_ids: ider, p_spoergsmaal: spoergsmaal });
  if(res.fejl){ pkToast(res.fejl); return false; }
  pkToast('Valget vises nu på ' + PK_BEBOER_NAVN + 's iPad');
  await pkHent();
  return true;
}

// Ja / Nej / Mere: vælg billede til én af dem (eller tilbage til standardsymbolet)
function pkVaelgJnm(noegle, navn){
  const eget = Object.assign({ ja: null, nej: null, mere: null }, (pk.valg && pk.valg.ja_nej_mere) || {});
  const valgte = eget[noegle] ? [eget[noegle]] : [];
  pkDialog('Billede til "' + navn + '"', (boks, luk) => {
    const fejl = pkEl('div', 'pkFejl');
    pkBygVaelger(boks, valgte, 1, () => {});
    boks.appendChild(fejl);
    const rk = pkEl('div', 'pkKnapRække');
    rk.appendChild(pkKnap('Brug standardsymbol', '', () => { valgte.length = 0; gem(); }));
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Annuller', '', luk));
    hoejre.appendChild(pkKnap('Gem', 'primaer', () => gem()));
    rk.appendChild(hoejre);
    boks.appendChild(rk);
    async function gem(){
      eget[noegle] = valgte[0] || null;
      const res = await pkKald('personale_pik_jnm_saet', { p_ja: eget.ja, p_nej: eget.nej, p_mere: eget.mere });
      if(res.fejl){ fejl.textContent = res.fejl; return; }
      luk(); pkToast('Gemt'); pkHent();
    }
  }, true);
}

// Valg i gang: viser hvad beboeren har trykket på, og lader personalet notere svaret med ét tryk
function pkAktivtValgKort(a){
  const kort = pkEl('div', 'kort pkAktivtValg');
  kort.appendChild(pkEl('h3', null, 'Valg i gang på ' + PK_BEBOER_NAVN + 's iPad'));
  kort.appendChild(pkEl('p', 'pkAktNavn', '"' + a.spoergsmaal + '"'));
  const stribe = pkEl('div', 'pkMiniStribe stor');
  (a.billeder || []).forEach(b => {
    const f = pkEl('div', 'pkValgBillede' + (a.valgt_id === b.id ? ' valgt' : ''));
    f.appendChild(pkBilledeEl(b.sti, b.navn));
    f.appendChild(pkEl('div', 'pkAktMeta', b.navn + (a.valgt_id === b.id ? ' – trykket på' : '')));
    stribe.appendChild(f);
  });
  kort.appendChild(stribe);
  kort.appendChild(pkEl('p', 'pkAktMeta', a.valgt_id
    ? PK_BEBOER_NAVN + ' har trykket på et billede. Fremhævningen bliver stående, til du lukker valget.'
    : 'Venter på, at ' + PK_BEBOER_NAVN + ' trykker. Noter svaret, når I er færdige.'));

  // Tre lige store knapper. Ingen af dem er en fejl: alle former for svar er kommunikation.
  const rk = pkEl('div', 'pkSvarRække');
  [['valgte', 'Valgte'], ['ingen-respons', 'Intet svar'], ['andet', 'Svarede på anden måde']].forEach(([type, tekst]) => {
    const b = pkEl('button', 'pkSvarKnap', tekst); b.type = 'button';
    b.addEventListener('click', () => pkAfslutValg(a, type));
    rk.appendChild(b);
  });
  kort.appendChild(rk);
  const luk = pkKnap('Luk uden at gemme', '', async () => {
    const ja = await pkBekraeft('Luk uden at gemme?', 'Valget lukkes på iPad\'en, og der gemmes ingen note.', 'Ja, luk');
    if(!ja) return;
    const res = await pkKald('personale_pik_valg_annuller');
    if(res.fejl){ pkToast(res.fejl); return; }
    pkHent();
  });
  luk.style.marginTop = '10px';
  kort.appendChild(luk);
  return kort;
}

async function pkAfslutKald(type, valgtId){
  const res = await pkKald('personale_pik_valg_afslut', { p_type: type, p_valgt_id: valgtId });
  if(res.fejl){ pkToast(res.fejl); return false; }
  pkToast('Noteret');
  await pkHent();
  return true;
}

function pkAfslutValg(a, type){
  if(type !== 'valgte' || a.valgt_id){ pkAfslutKald(type, null); return; }
  // "Valgte" uden at beboeren har trykket: personalen peger på billedet
  pkDialog('Hvilket billede valgte ' + PK_BEBOER_NAVN + '?', (boks, luk) => {
    const g = pkEl('div', 'pkVaelgGitter');
    (a.billeder || []).forEach(b => {
      const k = pkEl('button', 'pkVaelgFelt'); k.type = 'button';
      k.appendChild(pkBilledeEl(b.sti, b.navn));
      k.appendChild(document.createTextNode(b.navn));
      k.addEventListener('click', async () => { luk(); pkAfslutKald('valgte', b.id); });
      g.appendChild(k);
    });
    boks.appendChild(g);
    const rk = pkEl('div', 'pkKnapRække');
    const hoejre = pkEl('div', 'hoejre');
    hoejre.appendChild(pkKnap('Annuller', '', luk));
    rk.appendChild(hoejre);
    boks.appendChild(rk);
  }, true);
}

// ---------- Noter ----------

function pkDatoTekst(ms){
  const d = new Date(Number(ms));
  const t = n => String(n).padStart(2, '0');
  return t(d.getDate()) + '.' + t(d.getMonth() + 1) + '.' + d.getFullYear() + ' ' + t(d.getHours()) + '.' + t(d.getMinutes());
}

function pkNoteTekst(n){
  const tilbudt = (n.tilbudt || []).length ? ' (tilbudt: ' + n.tilbudt.join(', ') + ')' : '';
  const valg = n.fast_valg_navn ? 'Valg "' + n.fast_valg_navn + '": ' : '';
  let tekst;
  if(n.type === 'ja' || n.type === 'nej' || n.type === 'mere'){
    tekst = 'Trykkede "' + n.type.charAt(0).toUpperCase() + n.type.slice(1) + '"';
  } else if(n.type === 'valgte'){
    tekst = valg + 'Valgte "' + (n.ord || '?') + '"' + tilbudt;
  } else if(n.type === 'ingen-respons'){
    tekst = valg + 'Intet svar' + tilbudt;
  } else if(n.type === 'andet'){
    tekst = valg + 'Svarede på anden måde' + tilbudt;
  } else {
    tekst = valg + String(n.type || 'Registrering') + tilbudt;
  }
  return pkDatoTekst(n.tidspunkt) + ' – ' + tekst;
}

async function pkHentNoter(){
  const res = await pkKald('personale_pik_noter', { p_antal: 100 });
  if(res.fejl){ pk.noter = []; pkToast(res.fejl); }
  else pk.noter = res.data || [];
  if(pk.fane === 'noter') pkTegn();
}

async function pkKopier(tekst){
  try {
    await navigator.clipboard.writeText(tekst);
    return true;
  } catch(e){
    const t = document.createElement('textarea');
    t.value = tekst; t.style.position = 'fixed'; t.style.opacity = '0';
    document.body.appendChild(t); t.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch(x){ ok = false; }
    t.remove();
    return ok;
  }
}

function pkTegnNoter(rod){
  if(!pk.noter){
    rod.appendChild(pkEl('div', 'loading', 'Henter …'));
    pkHentNoter();
    return;
  }
  const hoved = pkEl('div', 'pkVaerktoej');
  hoved.appendChild(pkEl('div', 'pkSektionTekst', 'Seneste registreringer'));
  hoved.appendChild(pkKnap('Opdater', '', () => { pk.noter = null; pkTegn(); }));
  rod.appendChild(hoved);

  if(!pk.noter.length) rod.appendChild(pkEl('div', 'pkInfo', 'Der er ingen registreringer endnu. De kommer, når du noterer svaret på et valg.'));
  pk.noter.forEach(n => {
    const kort = pkEl('div', 'pkNoteKort');
    kort.appendChild(pkEl('div', 'pkNoteDato', pkDatoTekst(n.tidspunkt)));
    kort.appendChild(pkEl('div', 'pkNoteTekst', pkNoteTekst(n).replace(/^[^–]*– /, '')));
    rod.appendChild(kort);
  });

  // Log ud ligger nederst på Noter
  const ud = pkKnap('Log ud', '', pkLogUd);
  ud.classList.add('pkLogUd');
  rod.appendChild(ud);

  // Rund guld knap: kopier alle noter som tekst, så de kan sættes ind i journalen
  if(pk.noter.length){
    rod.appendChild(pkFab('kopi', 'Kopiér noter som tekst', async () => {
      const linjer = pk.noter.map(pkNoteTekst);
      const ok = await pkKopier('Piktogram-noter for ' + PK_BEBOER_NAVN + '\n\n' + linjer.join('\n'));
      pkToast(ok ? 'Kopieret. Sæt ind i journalen.' : 'Kunne ikke kopiere. Marker teksten og kopier selv.');
    }));
  }
}

// Valg-fanen følger med i, hvad Leyla trykker på. På de andre faner holdes banneret "Valg i gang" opdateret.
setInterval(async () => {
  if(!pk.data || document.hidden) return;
  if(document.querySelector('.pkOverlay') || document.querySelector('.pkSe')) return;
  const res = await pkKald('personale_pik_valg_hent');
  if(res.fejl) return;
  if(document.querySelector('.pkOverlay')) return;
  const ae = document.activeElement;
  const skriver = ae && /^(INPUT|SELECT|TEXTAREA)$/.test(ae.tagName);
  if(pk.fane === 'valg'){
    if(JSON.stringify(res.data) !== JSON.stringify(pk.valg || {})){ pk.valg = res.data; if(!skriver) pkTegn(); }
  } else {
    // Banneret ændres kun, når et valg starter eller slutter, så andre faner ikke tegnes om unødigt
    const nu = res.data && res.data.aktivt ? res.data.aktivt.spoergsmaal : null;
    const for_ = pk.valg && pk.valg.aktivt ? pk.valg.aktivt.spoergsmaal : null;
    pk.valg = res.data;
    if(nu !== for_ && !skriver) pkTegn();
  }
}, 3000);

// ---------- Start ----------

if('serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('service-worker.js').catch(e => console.error('Kunne ikke registrere service worker:', e));
  });
}

if(!sb){
  const rod = document.getElementById('pkRod');
  rod.textContent = '';
  rod.appendChild(pkEl('div', 'pkFejl', 'Kunne ikke oprette forbindelse til databasen. Prøv at genindlæse siden.'));
} else {
  pkVis();
}
