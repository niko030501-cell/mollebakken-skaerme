-- ==================================================================
-- Piktogram: kategori-kontakt "Vis for beboeren" + hurtigt valg med kamera.
-- STATUS: SKAL KØRES i Supabase (SQL Editor) før den nye personale-app og iPad-app virker fuldt ud.
--
-- Hvad filen gør, i almindeligt sprog:
--   1. Giver hver kategori en kontakt "vises_for_beboer" (standard: ja). Er den slået fra,
--      sender iPad-funktionen hele kategorien IKKE med. Billedernes egne til/fra-indstillinger
--      røres ikke, og intet slettes.
--   2. beboer_pik_forside (iPad) sender kun kategorier, hvor kontakten er slået til.
--      Billeder fra en skjult kategori kan stadig bruges i valg og som Ja/Nej/Mere (alle_billeder).
--   3. personale_pik_hent (personale-appen) får kategoriens kontakt med i svaret ("vises").
--   4. personale_pik_kategori_vis: slår kontakten til/fra for én kategori.
--   5. personale_pik_foto_valg: "Tag billeder til et valg". Opretter kategorien "Fotos til valg"
--      (skjult for iPad'en), lægger 2-4 nye fotos i den som SKJULTE billeder og starter valget
--      på iPad'en med det samme. Fotos hedder "Foto 14.32 nr. 1" osv.; iPad'en siger og viser
--      ikke navne, der starter med "Foto", så Leyla hører ikke "Foto 1".
--
-- Kræver: piktogram-leyla-schema.sql, piktogram-admin-schema.sql, piktogram-med-schema.sql,
--         piktogram-valg-schema.sql. Kan køres flere gange uden skade.
-- ==================================================================

-- ---------- 1. Kontakten på kategorier ----------
alter table public.piktogram_kategorier
  add column if not exists vises_for_beboer boolean not null default true;

-- ---------- 2. iPad: kun kategorier, der må vises (ellers uændret) ----------
create or replace function public.beboer_pik_forside(p_token text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_beboer uuid := _beboer_fra_token(p_token);   -- afviser ugyldig token
  v_navn text;
  v_idag date := (now() at time zone 'Europe/Copenhagen')::date;
  v_ind piktogram_beboer_indstillinger%rowtype;
begin
  select navn into v_navn from beboere where id = v_beboer;
  select * into v_ind from piktogram_beboer_indstillinger where beboer_id = v_beboer;

  return jsonb_build_object(
    'navn', v_navn,
    'dato', v_idag,
    'kategorier', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', k.id, 'navn', k.navn, 'farve', k.farve,
               'piktogrammer', coalesce((
                 select jsonb_agg(jsonb_build_object('id', p.id, 'navn', p.navn, 'sti', p.billede_path)
                                  order by p.raekkefolge, p.navn)
                   from piktogram_piktogrammer p
                  where p.kategori_id = k.id and p.beboer_id = v_beboer and p.slettet is null
                    and p.vises_for_beboer and p.billede_path is not null), '[]'::jsonb))
             order by k.raekkefolge, k.navn)
        from piktogram_kategorier k
       where k.beboer_id = v_beboer and k.slettet is null and k.vises_for_beboer), '[]'::jsonb),
    'ugeplan', coalesce((
      select jsonb_agg(jsonb_build_object('ugedag', ugedag, 'tid', tid, 'aktivitet', aktivitet))
        from ugeplaner where beboer = v_navn), '[]'::jsonb),
    'koblinger', coalesce((
      select jsonb_object_agg(aktivitet, jsonb_build_object('piktogram_id', piktogram_id, 'fast_valg_id', fast_valg_id))
        from piktogram_aktivitet_kobling where beboer_id = v_beboer), '{}'::jsonb),
    'faste_valg', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'sporgsmaal', sporgsmaal, 'piktogram_ids', piktogram_ids))
        from piktogram_faste_valg where beboer_id = v_beboer and slettet is null), '[]'::jsonb),
    -- billeder brugt af valg/Ja-Nej-Mere, også hvis de er skjult i gitteret eller ligger i en skjult kategori
    'alle_billeder', coalesce((
      select jsonb_object_agg(p.id, jsonb_build_object('navn', p.navn, 'sti', p.billede_path,
               'farve', (select farve from piktogram_kategorier k where k.id = p.kategori_id)))
        from piktogram_piktogrammer p
       where p.beboer_id = v_beboer and p.slettet is null and p.billede_path is not null), '{}'::jsonb),
    'ja_nej_mere', jsonb_build_object(
      'ja', v_ind.ja_piktogram_id, 'nej', v_ind.nej_piktogram_id, 'mere', v_ind.mere_piktogram_id),
    'med_dig', coalesce((
      select jsonb_agg(jsonb_build_object('navn', navn, 'billede', billede,
               'start', to_char(start_tid, 'HH24:MI'), 'slut', to_char(slut_tid, 'HH24:MI'))
               order by start_tid)
        from piktogram_med_beboer where beboer_id = v_beboer and dato = v_idag), '[]'::jsonb)
  );
end;
$$;

-- ---------- 3. Personale-appen: kategoriens kontakt med i svaret ----------
create or replace function public.personale_pik_hent(p_token text, p_beboer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_navn text;
  v_idag date := (now() at time zone 'Europe/Copenhagen')::date;
begin
  perform _personale_tjek_token(p_token);
  select navn into v_navn from beboere where id = p_beboer_id;
  return jsonb_build_object(
    'beboer_navn', v_navn,
    'idag', v_idag,
    'kategorier', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'farve', farve, 'vises', vises_for_beboer)
               order by raekkefolge, navn)
        from piktogram_kategorier where beboer_id = p_beboer_id and slettet is null), '[]'::jsonb),
    'piktogrammer', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'kategori_id', kategori_id,
               'sti', billede_path, 'vises', vises_for_beboer) order by raekkefolge, navn)
        from piktogram_piktogrammer where beboer_id = p_beboer_id and slettet is null), '[]'::jsonb),
    'aktiviteter', coalesce((
      select jsonb_agg(jsonb_build_object('aktivitet', u.aktivitet, 'antal', u.antal,
               'piktogram_id', k.piktogram_id, 'fast_valg_id', k.fast_valg_id) order by u.foerste, u.aktivitet)
        from (select aktivitet, count(*) antal,
                     min((split_part(tid, ':', 1)::int * 60) + split_part(tid, ':', 2)::int) foerste
                from ugeplaner where beboer = v_navn group by aktivitet) u
        left join piktogram_aktivitet_kobling k on k.beboer_id = p_beboer_id and k.aktivitet = u.aktivitet), '[]'::jsonb),
    'ugeplan', coalesce((
      select jsonb_agg(jsonb_build_object('ugedag', ugedag, 'tid', tid, 'aktivitet', aktivitet))
        from ugeplaner where beboer = v_navn), '[]'::jsonb),
    'faste_valg', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'sporgsmaal', sporgsmaal, 'piktogram_ids', piktogram_ids)
               order by raekkefolge, navn)
        from piktogram_faste_valg where beboer_id = p_beboer_id and slettet is null), '[]'::jsonb),
    'vagter_idag', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', id,
               'navn', regexp_replace(navn, '^[^:]+:\s*', ''),
               'rolle', rolle, 'billede', billede,
               'start', to_char(start at time zone 'Europe/Copenhagen', 'HH24:MI'),
               'slut', to_char(slut at time zone 'Europe/Copenhagen', 'HH24:MI'),
               'slut_naeste_dag', (slut at time zone 'Europe/Copenhagen')::date > v_idag)
             order by start)
        from personaleskaerm_vagter where dag = v_idag), '[]'::jsonb),
    'med_idag', coalesce((
      select jsonb_agg(jsonb_build_object('id', id, 'navn', navn, 'billede', billede,
               'start', to_char(start_tid, 'HH24:MI'), 'slut', to_char(slut_tid, 'HH24:MI'))
               order by start_tid)
        from piktogram_med_beboer where beboer_id = p_beboer_id and dato = v_idag), '[]'::jsonb)
  );
end;
$$;

-- ---------- 4. Slå en kategori til/fra for beboeren ----------
create or replace function public.personale_pik_kategori_vis(
  p_token text, p_beboer_id uuid, p_id uuid, p_vises boolean)
returns void
language plpgsql security definer
set search_path = public, pg_temp
as $$
begin
  perform _personale_tjek_token(p_token);
  update piktogram_kategorier set vises_for_beboer = coalesce(p_vises, true)
   where id = p_id and beboer_id = p_beboer_id and slettet is null;
  if not found then raise exception 'kategorien findes ikke'; end if;
end;
$$;

-- ---------- 5. Hurtigt valg med kamera ----------
-- p_stier = 2-4 uploadede billedstier (som fra edge-funktionen piktogram-billede).
-- Fotos lægges som SKJULTE billeder i kategorien "Fotos til valg" (skjult for iPad'ens gitter),
-- og valget startes på iPad'en med det samme. Et valg, der allerede er i gang, erstattes.
create or replace function public.personale_pik_foto_valg(
  p_token text, p_beboer_id uuid, p_stier text[], p_spoergsmaal text)
returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_kat uuid;
  v_ider uuid[] := '{}';
  v_id uuid;
  v_sti text;
  v_n integer := 0;
  v_tid text := to_char(now() at time zone 'Europe/Copenhagen', 'HH24.MI');
  sp text := btrim(coalesce(p_spoergsmaal, ''));
begin
  perform _personale_tjek_token(p_token);
  if sp = '' then sp := 'Hvad vil du?'; end if;
  if length(sp) > 120 then raise exception 'spørgsmålet er for langt'; end if;
  if cardinality(p_stier) not between 2 and 4 then raise exception 'tag 2-4 billeder'; end if;

  foreach v_sti in array p_stier loop
    if v_sti !~ '^piktogrammer/[0-9a-f-]{36}\.jpg$' then raise exception 'ugyldigt billede'; end if;
  end loop;

  select id into v_kat from piktogram_kategorier
   where beboer_id = p_beboer_id and slettet is null and navn = 'Fotos til valg'
   order by raekkefolge limit 1;
  if v_kat is null then
    v_kat := gen_random_uuid();
    insert into piktogram_kategorier (id, navn, farve, raekkefolge, beboer_id, vises_for_beboer)
    values (v_kat, 'Fotos til valg', '#6B7B86',
            coalesce((select max(raekkefolge) + 1 from piktogram_kategorier where beboer_id = p_beboer_id and slettet is null), 0),
            p_beboer_id, false);
  end if;

  foreach v_sti in array p_stier loop
    v_n := v_n + 1;
    v_id := gen_random_uuid();
    insert into piktogram_piktogrammer (id, navn, kategori_id, billede_path, raekkefolge, oprettet, beboer_id, vises_for_beboer)
    values (v_id, 'Foto ' || v_tid || ' nr. ' || v_n, v_kat, v_sti,
            coalesce((select max(raekkefolge) + 1 from piktogram_piktogrammer where kategori_id = v_kat and slettet is null), 0),
            (extract(epoch from now()) * 1000)::bigint, p_beboer_id, false);
    v_ider := v_ider || v_id;
  end loop;

  insert into piktogram_aktivt_valg (beboer_id, fast_valg_id, fast_valg_navn, spoergsmaal, piktogram_ids, startet)
  values (p_beboer_id, null, null, sp, v_ider, (extract(epoch from now()) * 1000)::bigint)
  on conflict (beboer_id) do update
    set fast_valg_id = null, fast_valg_navn = null, spoergsmaal = excluded.spoergsmaal,
        piktogram_ids = excluded.piktogram_ids, valgt_id = null, valgt_tidspunkt = null, startet = excluded.startet;
  return _pik_aktivt_json(p_beboer_id);
end;
$$;

revoke execute on function
  public.personale_pik_kategori_vis(text, uuid, uuid, boolean),
  public.personale_pik_foto_valg(text, uuid, text[], text)
  from public;
grant execute on function
  public.personale_pik_kategori_vis(text, uuid, uuid, boolean),
  public.personale_pik_foto_valg(text, uuid, text[], text)
  to anon, authenticated;
