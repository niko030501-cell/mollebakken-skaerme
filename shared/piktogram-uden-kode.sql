-- ==================================================================
-- Piktogram-appen uden kode (Leylas iPad og personale-appen)
-- ==================================================================
-- Kør hele filen én gang i Supabase → SQL Editor. Den kan køres igen uden skade.
--
-- Hvad den gør:
--   * Leylas iPad (leyla-v2) og personale-appen (piktogram-v2) skal ikke have kode.
--   * Appene kalder nye funktioner uden token:
--       pik_ipad_*   = de gamle beboer_pik_*     (Leylas iPad)
--       pik_admin_*  = de gamle personale_pik_*  (personale-appen)
--   * De nye funktioner virker KUN for beboere i tabellen piktogram_aaben_adgang (kun Leyla).
--   * Inde i databasen laves en intern login-token, som de gamle funktioner får.
--     Tokenen forlader aldrig databasen. Appene ser den aldrig.
--
-- Hvad den IKKE gør:
--   * Personalekoden under Beboerapp og beboernes koder er uændrede.
--   * Beboerapp, træning, kostplan osv. bliver ikke åbnet. De nye funktioner kan kun
--     det samme som piktogram-funktionerne, og kun for Leyla.
--   * De gamle beboer_pik_* og personale_pik_* virker stadig med kode som før.
--
-- Bemærk: Leylas interne login tæller som én "enhed" under Beboerapp → Beboere.
-- Hvis nogen logger alle Leylas enheder ud, laves der bare en ny intern token automatisk.

-- ---------- 1. Hvem må bruges uden kode ----------
create table if not exists public.piktogram_aaben_adgang (
  beboer_id        uuid primary key references public.beboere(id) on delete cascade,
  beboer_token     text,   -- intern, kun til _pik_aaben_beboer_token
  personale_token  text,   -- intern, kun til _pik_aaben_personale_token
  oprettet         timestamptz not null default now()
);
alter table public.piktogram_aaben_adgang enable row level security;
revoke all on public.piktogram_aaben_adgang from public, anon, authenticated;

insert into public.piktogram_aaben_adgang (beboer_id)
values ('0bd80a40-4dd9-4567-bc5b-b0f510620aea')   -- Leyla
on conflict (beboer_id) do nothing;

-- ---------- 2. Interne hjælpere (kan ikke kaldes udefra) ----------

-- Giver en gyldig beboer-token for beboeren. Laver en ny, hvis den gamle er udløbet eller logget ud.
create or replace function public._pik_aaben_beboer_token(p_beboer_id uuid)
returns text
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_token text;
  v_ok boolean := false;
begin
  select beboer_token into v_token from piktogram_aaben_adgang where beboer_id = p_beboer_id;
  if not found then
    raise exception 'ingen adgang' using errcode = '42501';
  end if;
  if v_token is not null then
    begin
      v_ok := (_beboer_fra_token(v_token) = p_beboer_id);
    exception when sqlstate '28000' then
      v_ok := false;
    end;
  end if;
  if not v_ok then
    v_token := encode(gen_random_bytes(32), 'hex');
    insert into beboer_sessions (beboer_id, token_hash)
      values (p_beboer_id, encode(sha256(convert_to(v_token, 'UTF8')), 'hex'));
    update piktogram_aaben_adgang set beboer_token = v_token where beboer_id = p_beboer_id;
  end if;
  return v_token;
end;
$$;

-- Giver en gyldig personale-token, men kun når beboeren står i piktogram_aaben_adgang.
-- Tokenen bruges kun inde i pik_admin_*-funktionerne og kommer aldrig ud til appen.
create or replace function public._pik_aaben_personale_token(p_beboer_id uuid)
returns text
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_token text;
  v_ok boolean := false;
begin
  select personale_token into v_token from piktogram_aaben_adgang where beboer_id = p_beboer_id;
  if not found then
    raise exception 'ingen adgang' using errcode = '42501';
  end if;
  if v_token is not null then
    begin
      perform _personale_tjek_token(v_token);
      v_ok := true;
    exception when sqlstate '28000' then
      v_ok := false;
    end;
  end if;
  if not v_ok then
    v_token := encode(gen_random_bytes(32), 'hex');
    insert into personale_sessions (token_hash)
      values (encode(sha256(convert_to(v_token, 'UTF8')), 'hex'));
    update piktogram_aaben_adgang set personale_token = v_token where beboer_id = p_beboer_id;
  end if;
  return v_token;
end;
$$;

-- ---------- 3. Funktioner uden kode (samme som de gamle, bare uden token) ----------

create or replace function public.pik_ipad_forside(p_beboer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return beboer_pik_forside(_pik_aaben_beboer_token(p_beboer_id));
end;
$$;

create or replace function public.pik_ipad_registrer(p_beboer_id uuid, p_type text, p_tidspunkt bigint)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform beboer_pik_registrer(_pik_aaben_beboer_token(p_beboer_id), p_type, p_tidspunkt);
end;
$$;

create or replace function public.pik_ipad_aktivt(p_beboer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return beboer_pik_aktivt(_pik_aaben_beboer_token(p_beboer_id));
end;
$$;

create or replace function public.pik_ipad_valg_aabn(p_beboer_id uuid, p_fast_valg_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return beboer_pik_valg_aabn(_pik_aaben_beboer_token(p_beboer_id), p_fast_valg_id);
end;
$$;

create or replace function public.pik_ipad_valg_start(p_beboer_id uuid, p_piktogram_ids uuid[], p_spoergsmaal text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return beboer_pik_valg_start(_pik_aaben_beboer_token(p_beboer_id), p_piktogram_ids, p_spoergsmaal);
end;
$$;

create or replace function public.pik_ipad_valg_tryk(p_beboer_id uuid, p_piktogram_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return beboer_pik_valg_tryk(_pik_aaben_beboer_token(p_beboer_id), p_piktogram_id);
end;
$$;

create or replace function public.pik_ipad_valg_luk(p_beboer_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform beboer_pik_valg_luk(_pik_aaben_beboer_token(p_beboer_id));
end;
$$;

create or replace function public.pik_admin_hent(p_beboer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_hent(_pik_aaben_personale_token(p_beboer_id), p_beboer_id);
end;
$$;

create or replace function public.pik_admin_kategori_gem(p_beboer_id uuid, p_id uuid, p_navn text, p_farve text)
returns uuid
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_kategori_gem(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id, p_navn, p_farve);
end;
$$;

create or replace function public.pik_admin_kategori_slet(p_beboer_id uuid, p_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_kategori_slet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id);
end;
$$;

create or replace function public.pik_admin_kategori_vis(p_beboer_id uuid, p_id uuid, p_vises boolean)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_kategori_vis(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id, p_vises);
end;
$$;

create or replace function public.pik_admin_tilfoej(p_beboer_id uuid, p_liste jsonb)
returns integer
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_tilfoej(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_liste);
end;
$$;

create or replace function public.pik_admin_ret(p_beboer_id uuid, p_id uuid, p_navn text, p_kategori_id uuid, p_billede_path text, p_vises boolean)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_ret(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id, p_navn, p_kategori_id, p_billede_path, p_vises);
end;
$$;

create or replace function public.pik_admin_slet(p_beboer_id uuid, p_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_slet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id);
end;
$$;

create or replace function public.pik_admin_raekkefoelge(p_beboer_id uuid, p_hvad text, p_ider uuid[])
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_raekkefoelge(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_hvad, p_ider);
end;
$$;

create or replace function public.pik_admin_kobling_saet(p_beboer_id uuid, p_aktivitet text, p_piktogram_id uuid, p_fast_valg_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_kobling_saet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_aktivitet, p_piktogram_id, p_fast_valg_id);
end;
$$;

create or replace function public.pik_admin_med_gem(p_beboer_id uuid, p_id uuid, p_vagt_id uuid, p_start text, p_slut text)
returns uuid
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_med_gem(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id, p_vagt_id, p_start, p_slut);
end;
$$;

create or replace function public.pik_admin_med_slet(p_beboer_id uuid, p_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_med_slet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id);
end;
$$;

create or replace function public.pik_admin_foto_valg(p_beboer_id uuid, p_stier text[], p_spoergsmaal text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_foto_valg(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_stier, p_spoergsmaal);
end;
$$;

create or replace function public.pik_admin_valg_gem(p_beboer_id uuid, p_id uuid, p_navn text, p_sporgsmaal text, p_piktogram_ids uuid[])
returns uuid
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_valg_gem(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id, p_navn, p_sporgsmaal, p_piktogram_ids);
end;
$$;

create or replace function public.pik_admin_valg_slet(p_beboer_id uuid, p_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_valg_slet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_id);
end;
$$;

create or replace function public.pik_admin_jnm_saet(p_beboer_id uuid, p_ja uuid, p_nej uuid, p_mere uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_jnm_saet(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_ja, p_nej, p_mere);
end;
$$;

create or replace function public.pik_admin_valg_hent(p_beboer_id uuid)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_valg_hent(_pik_aaben_personale_token(p_beboer_id), p_beboer_id);
end;
$$;

create or replace function public.pik_admin_valg_start(p_beboer_id uuid, p_fast_valg_id uuid, p_piktogram_ids uuid[], p_spoergsmaal text)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_valg_start(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_fast_valg_id, p_piktogram_ids, p_spoergsmaal);
end;
$$;

create or replace function public.pik_admin_valg_afslut(p_beboer_id uuid, p_type text, p_valgt_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_valg_afslut(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_type, p_valgt_id);
end;
$$;

create or replace function public.pik_admin_valg_annuller(p_beboer_id uuid)
returns void
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  perform personale_pik_valg_annuller(_pik_aaben_personale_token(p_beboer_id), p_beboer_id);
end;
$$;

create or replace function public.pik_admin_noter(p_beboer_id uuid, p_antal integer default 100)
returns jsonb
language plpgsql security definer
set search_path = public, extensions, pg_temp
as $$
begin
  return personale_pik_noter(_pik_aaben_personale_token(p_beboer_id), p_beboer_id, p_antal);
end;
$$;

-- ---------- 4. Rettigheder ----------
-- Supabase giver som standard alle nye funktioner til anon. Derfor tages det væk her først.
revoke execute on function
  public._pik_aaben_beboer_token(uuid),
  public._pik_aaben_personale_token(uuid)
  from public, anon, authenticated;

-- Hærdning: to gamle interne hjælpefunktioner kunne kaldes udefra. Det lukkes her.
-- (De bruges kun inde i andre funktioner, så intet holder op med at virke.)
revoke execute on function
  public._pik_fjern_brug(uuid, uuid[]),
  public._pik_aktivt_json(uuid)
  from public, anon, authenticated;

revoke execute on function
  public.pik_ipad_forside(uuid),
  public.pik_ipad_registrer(uuid, text, bigint),
  public.pik_ipad_aktivt(uuid),
  public.pik_ipad_valg_aabn(uuid, uuid),
  public.pik_ipad_valg_start(uuid, uuid[], text),
  public.pik_ipad_valg_tryk(uuid, uuid),
  public.pik_ipad_valg_luk(uuid),
  public.pik_admin_hent(uuid),
  public.pik_admin_kategori_gem(uuid, uuid, text, text),
  public.pik_admin_kategori_slet(uuid, uuid),
  public.pik_admin_kategori_vis(uuid, uuid, boolean),
  public.pik_admin_tilfoej(uuid, jsonb),
  public.pik_admin_ret(uuid, uuid, text, uuid, text, boolean),
  public.pik_admin_slet(uuid, uuid),
  public.pik_admin_raekkefoelge(uuid, text, uuid[]),
  public.pik_admin_kobling_saet(uuid, text, uuid, uuid),
  public.pik_admin_med_gem(uuid, uuid, uuid, text, text),
  public.pik_admin_med_slet(uuid, uuid),
  public.pik_admin_foto_valg(uuid, text[], text),
  public.pik_admin_valg_gem(uuid, uuid, text, text, uuid[]),
  public.pik_admin_valg_slet(uuid, uuid),
  public.pik_admin_jnm_saet(uuid, uuid, uuid, uuid),
  public.pik_admin_valg_hent(uuid),
  public.pik_admin_valg_start(uuid, uuid, uuid[], text),
  public.pik_admin_valg_afslut(uuid, text, uuid),
  public.pik_admin_valg_annuller(uuid),
  public.pik_admin_noter(uuid, integer)
  from public;
grant execute on function
  public.pik_ipad_forside(uuid),
  public.pik_ipad_registrer(uuid, text, bigint),
  public.pik_ipad_aktivt(uuid),
  public.pik_ipad_valg_aabn(uuid, uuid),
  public.pik_ipad_valg_start(uuid, uuid[], text),
  public.pik_ipad_valg_tryk(uuid, uuid),
  public.pik_ipad_valg_luk(uuid),
  public.pik_admin_hent(uuid),
  public.pik_admin_kategori_gem(uuid, uuid, text, text),
  public.pik_admin_kategori_slet(uuid, uuid),
  public.pik_admin_kategori_vis(uuid, uuid, boolean),
  public.pik_admin_tilfoej(uuid, jsonb),
  public.pik_admin_ret(uuid, uuid, text, uuid, text, boolean),
  public.pik_admin_slet(uuid, uuid),
  public.pik_admin_raekkefoelge(uuid, text, uuid[]),
  public.pik_admin_kobling_saet(uuid, text, uuid, uuid),
  public.pik_admin_med_gem(uuid, uuid, uuid, text, text),
  public.pik_admin_med_slet(uuid, uuid),
  public.pik_admin_foto_valg(uuid, text[], text),
  public.pik_admin_valg_gem(uuid, uuid, text, text, uuid[]),
  public.pik_admin_valg_slet(uuid, uuid),
  public.pik_admin_jnm_saet(uuid, uuid, uuid, uuid),
  public.pik_admin_valg_hent(uuid),
  public.pik_admin_valg_start(uuid, uuid, uuid[], text),
  public.pik_admin_valg_afslut(uuid, text, uuid),
  public.pik_admin_valg_annuller(uuid),
  public.pik_admin_noter(uuid, integer)
  to anon, authenticated;

-- Skal koden tilbage senere: slet rækken for Leyla. Så virker pik_ipad_* og pik_admin_* ikke mere.
--   delete from public.piktogram_aaben_adgang where beboer_id = '0bd80a40-4dd9-4567-bc5b-b0f510620aea';
