-- ====================================================================
-- Dagens mål og præmier (beboer-v2 + mollebakken-app-v2). DEL 1 AF 2.
--
-- Bygger oven på beboer-traening-schema.sql, kostplan-schema.sql og
-- kostplan-enklere-schema.sql. Samme sikkerhedsmodel: tabellerne kan kun nås via
-- security definer-funktioner, der tjekker token. En beboer udledes altid fra sit token.
--
-- Nyt: fire tabeller. Ingen eksisterende tabeller eller rækker ændres.
-- Udvides: _kost_sti_tilladt og _kost_sti_brugt, så billeder på mål og præmier kan vises
-- og IKKE fjernes af oprydningen i edge-funktionen kost-billede.
--
-- Point er summen af gamle point fra måltider (gemmes én gang i del 2) og godkendte flueben.
-- Hvert flueben gemmer sine egne point, så et rettet eller slettet mål ikke ændrer gamle point.
-- Kan køres flere gange.
-- ====================================================================

create table if not exists public.maal (
  id            uuid primary key default gen_random_uuid(),
  beboer_id     uuid not null references public.beboere(id) on delete cascade,
  navn          text not null check (length(btrim(navn)) between 1 and 60),
  ikon          text check (ikon is null or ikon ~ '^[a-z0-9_]{1,30}$'),
  billede_sti   text check (billede_sti is null or billede_sti ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'),
  antal         integer not null check (antal between 1 and 8),
  point         integer not null check (point between 1 and 100),
  ugedage       text[] not null check (cardinality(ugedage) between 1 and 7
                  and ugedage <@ array['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag']::text[]),
  -- beboer: får point med det samme. godkendes: beboeren trykker, personalet siger ja.
  -- personale: kun personalet kan sætte flueben.
  hvem          text not null default 'beboer' check (hvem in ('beboer','godkendes','personale')),
  gyldig_fra    date not null,
  gyldig_til    date,
  oprettet      timestamptz not null default clock_timestamp(),
  opdateret_af  text not null check (length(btrim(opdateret_af)) > 0),
  opdateret     timestamptz not null default now()
);
create index if not exists maal_beboer_idx on public.maal (beboer_id);

-- Én række pr. gang. nr (1..antal) gør, at dobbelttryk og gentagne forsøg ikke giver dobbelt point.
create table if not exists public.maal_flueben (
  id           uuid primary key default gen_random_uuid(),
  maal_id      uuid not null references public.maal(id) on delete cascade,
  beboer_id    uuid not null references public.beboere(id) on delete cascade,
  dato         date not null,
  nr           integer not null check (nr between 1 and 8),
  point        integer not null check (point between 1 and 100),
  sat_af       text not null check (sat_af in ('beboer','personale')),
  godkendt     boolean not null,
  godkendt_af  text,
  oprettet     timestamptz not null default now(),
  unique (maal_id, dato, nr)
);
create index if not exists maal_flueben_beboer_idx on public.maal_flueben (beboer_id, dato);

create table if not exists public.praemier (
  id            uuid primary key default gen_random_uuid(),
  beboer_id     uuid not null references public.beboere(id) on delete cascade,
  navn          text not null check (length(btrim(navn)) between 1 and 60),
  ikon          text check (ikon is null or ikon ~ '^[a-z0-9_]{1,30}$'),
  billede_sti   text check (billede_sti is null or billede_sti ~ '^[0-9a-f-]{36}\.(jpg|png|webp)$'),
  point         integer not null check (point between 10 and 10000),
  vundet        timestamptz,
  givet         timestamptz,
  givet_af      text,
  fjernet       timestamptz,
  opdateret_af  text not null check (length(btrim(opdateret_af)) > 0),
  opdateret     timestamptz not null default now()
);
create index if not exists praemier_beboer_idx on public.praemier (beboer_id);

-- Point fra måltider, før måltider kun gav flueben. Fyldes af del 2.
create table if not exists public.point_gamle (
  beboer_id  uuid primary key references public.beboere(id) on delete cascade,
  point      integer not null check (point >= 0),
  gemt       timestamptz not null default now()
);

alter table public.maal         enable row level security;
alter table public.maal_flueben enable row level security;
alter table public.praemier     enable row level security;
alter table public.point_gamle  enable row level security;
revoke all on public.maal, public.maal_flueben, public.praemier, public.point_gamle
  from public, anon, authenticated;

-- ---------- Interne hjælpere ----------

create or replace function public._maal_point(p_beboer uuid)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select (coalesce((select point from point_gamle where beboer_id = p_beboer), 0)
        + coalesce((select sum(point) from maal_flueben where beboer_id = p_beboer and godkendt), 0))::int;
$$;

-- Kun point fra mål. Styrer, hvor meget beboerens billede på forsiden er vokset.
create or replace function public._maal_optjent(p_beboer uuid)
returns integer language sql stable security definer set search_path = public, pg_temp as $$
  select coalesce((select sum(point) from maal_flueben where beboer_id = p_beboer and godkendt), 0)::int;
$$;

-- En vundet præmie bliver ved med at være vundet.
create or replace function public._praemier_tjek(p_beboer uuid)
returns void language sql security definer set search_path = public, pg_temp as $$
  update praemier set vundet = now()
   where beboer_id = p_beboer and vundet is null and fjernet is null
     and point <= _maal_point(p_beboer);
$$;

-- Én ændring ad gangen pr. beboer, så point og præmier altid passer sammen.
create or replace function public._maal_laas(p_beboer uuid)
returns void language sql security definer set search_path = public, pg_temp as $$
  select pg_advisory_xact_lock(hashtextextended('maal:' || p_beboer::text, 0));
$$;

create or replace function public._maal_gaelder(m public.maal, p_dato date)
returns boolean language sql immutable set search_path = public, pg_temp as $$
  select m.gyldig_fra <= p_dato and (m.gyldig_til is null or p_dato < m.gyldig_til)
     and public._kost_ugedag(p_dato) = any (m.ugedage);
$$;

create or replace function public._maal_json(m public.maal)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', m.id, 'beboer_id', m.beboer_id, 'navn', m.navn, 'ikon', m.ikon,
    'billede_sti', m.billede_sti, 'antal', m.antal, 'point', m.point, 'ugedage', to_jsonb(m.ugedage),
    'hvem', m.hvem, 'gyldig_fra', m.gyldig_fra);
$$;

create or replace function public._flueben_json(f public.maal_flueben)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('maal_id', f.maal_id, 'beboer_id', f.beboer_id, 'dato', f.dato, 'nr', f.nr,
    'point', f.point, 'sat_af', f.sat_af, 'godkendt', f.godkendt,
    'navn', (select navn from public.maal where id = f.maal_id));
$$;

create or replace function public._praemie_json(p public.praemier)
returns jsonb language sql stable set search_path = public, pg_temp as $$
  select jsonb_build_object('id', p.id, 'beboer_id', p.beboer_id, 'navn', p.navn, 'ikon', p.ikon,
    'billede_sti', p.billede_sti, 'point', p.point, 'vundet', p.vundet is not null, 'givet', p.givet is not null);
$$;

-- Som før, men nu også billeder på beboerens egne mål og præmier.
create or replace function public._kost_sti_tilladt(p_beboer uuid, p_sti text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from kost_regler r join kost_maaltider m on m.id = r.maaltid_id
     where r.borger_id = p_beboer and r.gyldig_til is null and m.billede_sti = p_sti)
  or exists (select 1 from kost_regler r join kost_punkter p on p.regel_id = r.id
     where r.borger_id = p_beboer and r.gyldig_til is null and p.billede_sti = p_sti)
  or exists (select 1 from maal where beboer_id = p_beboer and gyldig_til is null and billede_sti = p_sti)
  or exists (select 1 from praemier where beboer_id = p_beboer and fjernet is null and billede_sti = p_sti);
$$;

create or replace function public._kost_sti_brugt(p_sti text)
returns boolean language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from kost_maaltider where billede_sti = p_sti)
      or exists (select 1 from kost_punkter where billede_sti = p_sti)
      or exists (select 1 from maal where billede_sti = p_sti)
      or exists (select 1 from praemier where billede_sti = p_sti);
$$;

-- ---------- Beboer ----------

create or replace function public.beboer_maal_hent(p_token text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid := _beboer_fra_token(p_token);
begin
  return jsonb_build_object(
    'point', _maal_point(v_beboer),
    'optjent', _maal_optjent(v_beboer),
    'maal', coalesce((select jsonb_agg(_maal_json(m) order by m.oprettet, m.id)
      from maal m where m.beboer_id = v_beboer and m.gyldig_til is null), '[]'::jsonb),
    'flueben', coalesce((select jsonb_agg(_flueben_json(f) order by f.dato, f.nr)
      from maal_flueben f where f.beboer_id = v_beboer and f.dato >= current_date - 1), '[]'::jsonb),
    'praemier', coalesce((select jsonb_agg(_praemie_json(p) order by p.point, p.id)
      from praemier p where p.beboer_id = v_beboer and p.fjernet is null), '[]'::jsonb));
end; $$;

create or replace function public.beboer_maal_saet(p_token text, p_maal_id uuid, p_dato date, p_nr integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid := _beboer_fra_token(p_token); m maal%rowtype;
begin
  if p_dato is null or abs(p_dato - current_date) > 1 then raise exception 'Ugyldig dato'; end if;
  perform _maal_laas(v_beboer);
  select * into m from maal where id = p_maal_id and beboer_id = v_beboer;
  if m.id is null or not _maal_gaelder(m, p_dato) then raise exception 'Ugyldigt mål'; end if;
  if m.hvem = 'personale' then raise exception 'Personalet sætter flueben ved det mål'; end if;
  if p_nr is null or p_nr not between 1 and m.antal then raise exception 'Målet er allerede nået'; end if;
  insert into maal_flueben (maal_id, beboer_id, dato, nr, point, sat_af, godkendt)
    values (m.id, v_beboer, p_dato, p_nr, m.point, 'beboer', m.hvem = 'beboer')
  on conflict (maal_id, dato, nr) do nothing;
  perform _praemier_tjek(v_beboer);
end; $$;

-- Beboeren kan kun fortryde sit eget flueben, og ikke når personalet har godkendt det.
create or replace function public.beboer_maal_fortryd(p_token text, p_maal_id uuid, p_dato date, p_nr integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid := _beboer_fra_token(p_token);
begin
  if p_dato is null or abs(p_dato - current_date) > 1 then raise exception 'Ugyldig dato'; end if;
  perform _maal_laas(v_beboer);
  delete from maal_flueben where maal_id = p_maal_id and beboer_id = v_beboer and dato = p_dato and nr = p_nr
     and sat_af = 'beboer' and godkendt_af is null;
end; $$;

-- ---------- Personale ----------

-- Dagens flueben og alt, der venter på godkendelse (også fra tidligere dage).
create or replace function public.personale_maal_hent(p_token text, p_lokal_dato date)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _personale_tjek_token(p_token);
  return jsonb_build_object(
    'maal', coalesce((select jsonb_agg(_maal_json(m) order by m.beboer_id, m.oprettet, m.id)
      from maal m where m.gyldig_til is null), '[]'::jsonb),
    'flueben', coalesce((select jsonb_agg(_flueben_json(f) order by f.dato, f.maal_id, f.nr)
      from maal_flueben f where f.dato = p_lokal_dato or not f.godkendt), '[]'::jsonb),
    'praemier', coalesce((select jsonb_agg(_praemie_json(p) order by p.beboer_id, p.point, p.id)
      from praemier p where p.fjernet is null), '[]'::jsonb),
    'point', coalesce((select jsonb_object_agg(b.id, _maal_point(b.id)) from beboere b), '{}'::jsonb),
    'optjent', coalesce((select jsonb_object_agg(b.id, _maal_optjent(b.id)) from beboere b), '{}'::jsonb));
end; $$;

create or replace function public.personale_maal_gem(
  p_token text, p_id uuid, p_beboer_id uuid, p_navn text, p_ikon text, p_billede_sti text,
  p_antal integer, p_point integer, p_ugedage text[], p_hvem text, p_medarbejder text, p_lokal_dato date)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_bil text := nullif(btrim(coalesce(p_billede_sti, '')), '');
  v_ikon text := nullif(btrim(coalesce(p_ikon, '')), '');
  v_alle text[] := array['Mandag','Tirsdag','Onsdag','Torsdag','Fredag','Lørdag','Søndag'];
  v_dage text[];
begin
  perform _personale_tjek_token(p_token);
  if length(btrim(coalesce(p_medarbejder, ''))) = 0 then raise exception 'Medarbejdernavn mangler'; end if;
  if p_lokal_dato is null then raise exception 'Dato mangler'; end if;
  if not exists (select 1 from beboere where id = p_beboer_id) then raise exception 'Ukendt beboer'; end if;
  if length(btrim(coalesce(p_navn, ''))) not between 1 and 60 then raise exception 'Målet skal have et navn på højst 60 tegn'; end if;
  if p_antal is null or p_antal not between 1 and 8 then raise exception 'Vælg 1 til 8 gange'; end if;
  if p_point is null or p_point not between 1 and 100 then raise exception 'Vælg 1 til 100 point'; end if;
  if p_hvem is null or p_hvem not in ('beboer','godkendes','personale') then raise exception 'Vælg, hvem der sætter flueben'; end if;
  select coalesce(array_agg(d order by array_position(v_alle, d)), '{}') into v_dage
    from (select distinct d from unnest(coalesce(p_ugedage, '{}')) d where d = any (v_alle)) x;
  if cardinality(v_dage) = 0 then raise exception 'Vælg mindst én dag'; end if;
  if v_bil is not null then v_ikon := null; end if;

  if p_id is null then
    insert into maal (beboer_id, navn, ikon, billede_sti, antal, point, ugedage, hvem, gyldig_fra, opdateret_af)
      values (p_beboer_id, btrim(p_navn), v_ikon, v_bil, p_antal, p_point, v_dage, p_hvem, p_lokal_dato, btrim(p_medarbejder))
      returning id into v_id;
  else
    update maal set navn = btrim(p_navn), ikon = v_ikon, billede_sti = v_bil, antal = p_antal, point = p_point,
           ugedage = v_dage, hvem = p_hvem, opdateret_af = btrim(p_medarbejder), opdateret = now()
     where id = p_id and beboer_id = p_beboer_id and gyldig_til is null returning id into v_id;
    if v_id is null then raise exception 'Målet findes ikke'; end if;
  end if;
  return v_id;
end; $$;

-- Har målet flueben, lukkes det, så pointene bliver stående. Ellers slettes det.
create or replace function public.personale_maal_slet(p_token text, p_id uuid, p_lokal_dato date)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid;
begin
  perform _personale_tjek_token(p_token);
  if p_lokal_dato is null then raise exception 'Dato mangler'; end if;
  select beboer_id into v_beboer from maal where id = p_id;
  if v_beboer is null then return; end if;
  perform _maal_laas(v_beboer);
  if exists (select 1 from maal_flueben where maal_id = p_id) then
    update maal set gyldig_til = greatest(p_lokal_dato, gyldig_fra), opdateret = now()
     where id = p_id and gyldig_til is null;
  else
    delete from maal where id = p_id;
  end if;
end; $$;

-- Personalet sætter flueben (alle slags mål, op til 7 dage tilbage).
create or replace function public.personale_maal_saet(
  p_token text, p_maal_id uuid, p_dato date, p_nr integer, p_medarbejder text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare m maal%rowtype; v_navn text := btrim(coalesce(p_medarbejder, ''));
begin
  perform _personale_tjek_token(p_token);
  if length(v_navn) = 0 then raise exception 'Medarbejdernavn mangler'; end if;
  if p_dato is null or p_dato > current_date + 1 or p_dato < current_date - 7 then raise exception 'Ugyldig dato'; end if;
  select * into m from maal where id = p_maal_id;
  if m.id is null or not _maal_gaelder(m, p_dato) then raise exception 'Ugyldigt mål'; end if;
  if p_nr is null or p_nr not between 1 and m.antal then raise exception 'Målet er allerede nået'; end if;
  perform _maal_laas(m.beboer_id);
  insert into maal_flueben (maal_id, beboer_id, dato, nr, point, sat_af, godkendt, godkendt_af)
    values (m.id, m.beboer_id, p_dato, p_nr, m.point, 'personale', true, v_navn)
  on conflict (maal_id, dato, nr) do update set godkendt = true, godkendt_af = excluded.godkendt_af
    where not maal_flueben.godkendt;
  perform _praemier_tjek(m.beboer_id);
end; $$;

-- p_ja = true: godkend det, der venter på målet den dag. false: "Ikke endnu", fluebenet fjernes.
-- Rører aldrig flueben, der allerede har givet point.
create or replace function public.personale_maal_svar(
  p_token text, p_maal_id uuid, p_dato date, p_ja boolean, p_medarbejder text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid; v_navn text := btrim(coalesce(p_medarbejder, ''));
begin
  perform _personale_tjek_token(p_token);
  if length(v_navn) = 0 then raise exception 'Medarbejdernavn mangler'; end if;
  if p_ja is null then raise exception 'Svar mangler'; end if;
  select beboer_id into v_beboer from maal where id = p_maal_id;
  if v_beboer is null then raise exception 'Målet findes ikke'; end if;
  perform _maal_laas(v_beboer);
  if p_ja then
    update maal_flueben set godkendt = true, godkendt_af = v_navn
     where maal_id = p_maal_id and dato = p_dato and not godkendt;
    perform _praemier_tjek(v_beboer);
  else
    delete from maal_flueben where maal_id = p_maal_id and dato = p_dato and not godkendt;
  end if;
end; $$;

-- Personalet trykkede forkert: fjern et flueben, som personalet selv har sat (op til 7 dage tilbage).
create or replace function public.personale_maal_fortryd(p_token text, p_maal_id uuid, p_dato date, p_nr integer)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare v_beboer uuid;
begin
  perform _personale_tjek_token(p_token);
  select beboer_id into v_beboer from maal where id = p_maal_id;
  if v_beboer is null then raise exception 'Målet findes ikke'; end if;
  perform _maal_laas(v_beboer);
  delete from maal_flueben where maal_id = p_maal_id and dato = p_dato and nr = p_nr
     and sat_af = 'personale' and dato >= current_date - 7;
end; $$;

create or replace function public.personale_praemie_gem(
  p_token text, p_id uuid, p_beboer_id uuid, p_navn text, p_ikon text, p_billede_sti text,
  p_point integer, p_medarbejder text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_id uuid;
  v_bil text := nullif(btrim(coalesce(p_billede_sti, '')), '');
  v_ikon text := nullif(btrim(coalesce(p_ikon, '')), '');
begin
  perform _personale_tjek_token(p_token);
  if length(btrim(coalesce(p_medarbejder, ''))) = 0 then raise exception 'Medarbejdernavn mangler'; end if;
  if not exists (select 1 from beboere where id = p_beboer_id) then raise exception 'Ukendt beboer'; end if;
  if length(btrim(coalesce(p_navn, ''))) not between 1 and 60 then raise exception 'Præmien skal have et navn på højst 60 tegn'; end if;
  if p_point is null or p_point not between 10 and 10000 then raise exception 'Vælg 10 til 10000 point'; end if;
  if v_bil is not null then v_ikon := null; end if;
  perform _maal_laas(p_beboer_id);
  if p_id is null then
    insert into praemier (beboer_id, navn, ikon, billede_sti, point, opdateret_af)
      values (p_beboer_id, btrim(p_navn), v_ikon, v_bil, p_point, btrim(p_medarbejder)) returning id into v_id;
  else
    update praemier set navn = btrim(p_navn), ikon = v_ikon, billede_sti = v_bil, point = p_point,
           opdateret_af = btrim(p_medarbejder), opdateret = now()
     where id = p_id and beboer_id = p_beboer_id and fjernet is null returning id into v_id;
    if v_id is null then raise exception 'Præmien findes ikke'; end if;
  end if;
  perform _praemier_tjek(p_beboer_id);
  return v_id;
end; $$;

-- p_givet = true: beboeren har fået præmien. false: fortryd.
create or replace function public.personale_praemie_givet(p_token text, p_id uuid, p_givet boolean, p_medarbejder text)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _personale_tjek_token(p_token);
  if length(btrim(coalesce(p_medarbejder, ''))) = 0 then raise exception 'Medarbejdernavn mangler'; end if;
  if p_givet is null then raise exception 'Svar mangler'; end if;
  update praemier set givet = case when p_givet then now() end,
         givet_af = case when p_givet then btrim(p_medarbejder) end
   where id = p_id and vundet is not null and fjernet is null;
  if not found then raise exception 'Præmien er ikke vundet endnu'; end if;
end; $$;

-- En vundet præmie skjules, men bliver i historikken. Ellers slettes den.
create or replace function public.personale_praemie_slet(p_token text, p_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform _personale_tjek_token(p_token);
  delete from praemier where id = p_id and vundet is null;
  update praemier set fjernet = now() where id = p_id and fjernet is null;
end; $$;

-- ---------- Rettigheder ----------

revoke execute on function
  public._maal_point(uuid), public._maal_optjent(uuid), public._praemier_tjek(uuid), public._maal_laas(uuid),
  public._maal_gaelder(public.maal, date), public._maal_json(public.maal),
  public._flueben_json(public.maal_flueben), public._praemie_json(public.praemier),
  public._kost_sti_tilladt(uuid, text), public._kost_sti_brugt(text)
  from public, anon, authenticated;

revoke execute on function
  public.beboer_maal_hent(text), public.beboer_maal_saet(text, uuid, date, integer),
  public.beboer_maal_fortryd(text, uuid, date, integer), public.personale_maal_hent(text, date),
  public.personale_maal_gem(text, uuid, uuid, text, text, text, integer, integer, text[], text, text, date),
  public.personale_maal_slet(text, uuid, date), public.personale_maal_saet(text, uuid, date, integer, text),
  public.personale_maal_svar(text, uuid, date, boolean, text),
  public.personale_maal_fortryd(text, uuid, date, integer),
  public.personale_praemie_gem(text, uuid, uuid, text, text, text, integer, text),
  public.personale_praemie_givet(text, uuid, boolean, text), public.personale_praemie_slet(text, uuid)
  from public;
grant execute on function
  public.beboer_maal_hent(text), public.beboer_maal_saet(text, uuid, date, integer),
  public.beboer_maal_fortryd(text, uuid, date, integer), public.personale_maal_hent(text, date),
  public.personale_maal_gem(text, uuid, uuid, text, text, text, integer, integer, text[], text, text, date),
  public.personale_maal_slet(text, uuid, date), public.personale_maal_saet(text, uuid, date, integer, text),
  public.personale_maal_svar(text, uuid, date, boolean, text),
  public.personale_maal_fortryd(text, uuid, date, integer),
  public.personale_praemie_gem(text, uuid, uuid, text, text, text, integer, text),
  public.personale_praemie_givet(text, uuid, boolean, text), public.personale_praemie_slet(text, uuid)
  to anon, authenticated;
