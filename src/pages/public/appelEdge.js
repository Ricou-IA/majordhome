/**
 * appelEdge.js — appel d'une edge par une page ouverte au client sans compte (PV de réception,
 * accord d'un devis). La page ne parle qu'à son edge, avec le jeton du lien : jamais le client
 * Supabase de l'application, jamais une session.
 */

const BASE = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1`;
const ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY;

/**
 * @param {string} nomEdge nom de l'edge (`chantier-pv`, `devis-accord`)
 * @param {{ method?: 'GET' | 'POST', token?: string, body?: object }} appel GET : le jeton part en paramètre
 * @returns {Promise<{ ok: boolean, status: number, json: any }>} `status: 0` = le réseau n'a pas répondu
 */
export async function appelerEdge(nomEdge, { method = 'GET', token, body } = {}) {
  const edge = `${BASE}/${nomEdge}`;
  const url = method === 'GET' ? `${edge}?token=${encodeURIComponent(token || '')}` : edge;
  try {
    const res = await fetch(url, {
      method,
      headers: { 'Content-Type': 'application/json', ...(ANON_KEY ? { apikey: ANON_KEY } : {}) },
      body: method === 'GET' ? undefined : JSON.stringify(body),
    });
    let json = null;
    try { json = await res.json(); } catch { json = null; }
    return { ok: res.ok, status: res.status, json };
  } catch {
    return { ok: false, status: 0, json: null };
  }
}
