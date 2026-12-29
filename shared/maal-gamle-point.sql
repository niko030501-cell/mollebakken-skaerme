-- ====================================================================
-- Gamle point fra måltider. DEL 2 AF 2 (del 1: maal-praemier-schema.sql).
-- Køres ÉN gang, samtidig med at den nye beboerapp lægges ud (den gamle app regner selv
-- point ud og ændres ikke af det her).
--
-- Gemmer hver beboers point fra måltider, regnet som kostStatistik i beboer-v2/app.js:
-- 10 pr. måltid + 5 for hver hel dag. Derefter giver måltider ikke flere point.
-- Køres den igen, røres point, der allerede er gemt, ikke.
-- ====================================================================

with idag as (select (now() at time zone 'Europe/Copenhagen')::date as d),
fra as (
  select borger_id, min(dato) as d, count(*) as antal
    from public.kost_afkrydsning where fulgt group by borger_id
),
dage as (
  select fra.borger_id, g::date as d
    from fra, idag, generate_series(fra.d, idag.d, interval '1 day') g
),
hele as (
  select borger_id, count(*) as antal from (
    select dage.borger_id, dage.d
      from dage
      join public.kost_regler r on r.borger_id = dage.borger_id
       and public._kost_gaelder(r.hvornaar_type, r.ugedage, r.dato, r.gyldig_fra, r.gyldig_til, dage.d)
      left join public.kost_afkrydsning a on a.regel_id = r.id and a.dato = dage.d and a.fulgt
     group by dage.borger_id, dage.d
    having count(r.id) = count(a.id)) x
   group by borger_id
)
insert into public.point_gamle (beboer_id, point)
select fra.borger_id, fra.antal * 10 + coalesce(hele.antal, 0) * 5
  from fra left join hele using (borger_id)
on conflict (beboer_id) do nothing;
