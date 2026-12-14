/**
 * appelEdge.js — appel d'une edge par une page ouverte au client sans compte (PV de réception,
 * accord d'un devis, mensualisation). La page ne parle qu'à son edge, avec le jeton du lien : jamais le client
 * Supabase de l'application, jamais une session.
 */

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * @param {string} nomEdge nom de l'edge (`chantier-pv`, `devis-accord`)
 * @param {{ method?: 'GET' | 'POST', token?: string, body?: object, binaire?: boolean }} appel GET : le jeton part en
 *   paramètre. `binaire` : une réponse réussie est lue comme un fichier (`blob`, et l'en-tête `Content-Disposition`
 *   dans `disposition`) ; un refus reste lu en JSON.
 * @returns {Promise<{ ok: boolean, status: number, json: any, blob?: Blob, disposition?: string | null }>}
 *   `status: 0` = le réseau n'a pas répondu
 */
export async function appelerEdge(nomEdge, { method = 'GET', token, body, binaire = false } = {}) {
  const edge = `${BASE}/${nomEdge}`;
  const url = method === 'GET' ? `${edge}?token=${encodeURIComponent(token || '')}` : edge;
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(ANON_KEY ? { apikey: ANON_KEY } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    if (binaire && res.ok) {
      const blob = await res.blob();
      return { ok: true, status: res.status, json: null, blob, disposition: res.headers.get('Content-Disposition') };
    }
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { ok: res.ok, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}
