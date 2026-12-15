// Edge-funktion `piktogram-billede` (verify_jwt: true — anon-nøglen er et gyldigt JWT).
// Lader personalet uploade piktogram-billeder til bucket'en `piktogram-billeder`
// UDEN at bucket'en har insert-policies. Samme mønster som `ovelse-billede`.
//
// Adgang: enten en personale-token (gammel måde), eller et beboer_id der står i
// piktogram_aaben_adgang (piktogram-appen uden kode, se shared/piktogram-uden-kode.sql).
// Filnavnet laves altid af serveren: piktogrammer/<uuid>.jpg
//
// Handlinger (POST, JSON):
//   upload  { beboer_id }        -> { sti, token, url }
//   slet    { beboer_id, sti }   -> { ok }   (kun hvis ingen billeder eller kategorier bruger filen)
//   (token i stedet for beboer_id virker stadig)
import { createClient } from 'npm:@supabase/supabase-js@2';

const BUCKET = 'piktogram-billeder';
const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
};
const STI = /^piktogrammer\/[0-9a-f-]{36}\.jpg$/;

const sb = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);

const svar = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function adgangOk(token: unknown, beboerId: unknown): Promise<boolean> {
  if (typeof beboerId === 'string' && UUID.test(beboerId)) {
    const { count } = await sb.from('piktogram_aaben_adgang')
      .select('beboer_id', { head: true, count: 'exact' }).eq('beboer_id', beboerId);
    if ((count ?? 0) > 0) return true;
  }
  if (typeof token !== 'string' || token.length !== 64) return false;
  const { error } = await sb.rpc('_personale_tjek_token', { p_token: token });
  return !error;
}

async function erIBrug(sti: string): Promise<boolean> {
  const a = await sb.from('piktogram_piktogrammer').select('id', { head: true, count: 'exact' }).eq('billede_path', sti);
  const b = await sb.from('piktogram_kategorier').select('id', { head: true, count: 'exact' }).eq('billede_path', sti);
  return (a.count ?? 0) > 0 || (b.count ?? 0) > 0;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  try {
    const { action, token, sti, beboer_id } = await req.json();

    if (action === 'upload') {
      if (!(await adgangOk(token, beboer_id))) return svar({ fejl: 'Ingen adgang' }, 401);
      const navn = 'piktogrammer/' + crypto.randomUUID() + '.jpg';
      const { data, error } = await sb.storage.from(BUCKET).createSignedUploadUrl(navn);
      if (error) return svar({ fejl: 'Kunne ikke starte upload' }, 500);
      const { data: pub } = sb.storage.from(BUCKET).getPublicUrl(navn);
      return svar({ sti: navn, token: data.token, url: pub.publicUrl });
    }

    if (action === 'slet') {
      if (!(await adgangOk(token, beboer_id))) return svar({ fejl: 'Ingen adgang' }, 401);
      if (typeof sti !== 'string' || !STI.test(sti)) return svar({ ok: false });
      if (await erIBrug(sti)) return svar({ ok: false });
      await sb.storage.from(BUCKET).remove([sti]);
      return svar({ ok: true });
    }

    return svar({ fejl: 'Ukendt handling' }, 400);
  } catch (_e) {
    return svar({ fejl: 'Noget gik galt' }, 500);
  }
});
