// Prijava preko Steama (OpenID). Steam nam javi samo SteamID, lozinku nikad ne vidimo.
const ENDPOINT = 'https://steamcommunity.com/openid/login';
const NS = 'http://specs.openid.net/auth/2.0';

export function loginUrl(baseUrl, state) {
  const params = new URLSearchParams({
    'openid.ns': NS,
    'openid.mode': 'checkid_setup',
    'openid.return_to': `${baseUrl}/auth/steam/return?state=${state}`,
    'openid.realm': baseUrl,
    'openid.identity': `${NS}/identifier_select`,
    'openid.claimed_id': `${NS}/identifier_select`,
  });
  return `${ENDPOINT}?${params}`;
}

// Vraća SteamID64 ili null ako odgovor nije potvrđen od Steama.
export async function verifyLogin(query, baseUrl, state, fetchFn = fetch) {
  const id = /^https:\/\/steamcommunity\.com\/openid\/id\/(\d{17})$/.exec(query.get('openid.claimed_id') ?? '')?.[1];
  const signed = (query.get('openid.signed') ?? '').split(',');
  if (!id || !state
    || query.get('openid.mode') !== 'id_res'
    || query.get('openid.op_endpoint') !== ENDPOINT
    || query.get('openid.return_to') !== `${baseUrl}/auth/steam/return?state=${state}`
    || !['claimed_id', 'identity', 'return_to', 'op_endpoint', 'response_nonce'].every((f) => signed.includes(f))) return null;
  const body = new URLSearchParams([...query].filter(([k]) => k.startsWith('openid.')));
  body.set('openid.mode', 'check_authentication');
  const res = await fetchFn(ENDPOINT, { method: 'POST', body, signal: AbortSignal.timeout(10_000) });
  return res.ok && /^is_valid:true$/m.test(await res.text()) ? id : null;
}

// Ime i slika sa javnog Steam profila. Ne treba API ključ.
export async function fetchProfile(steamId, fetchFn = fetch) {
  try {
    const res = await fetchFn(`https://steamcommunity.com/profiles/${steamId}/?xml=1`, { signal: AbortSignal.timeout(8000) });
    const xml = await res.text();
    const tag = (t) => new RegExp(`<${t}><!\\[CDATA\\[([\\s\\S]*?)\\]\\]></${t}>`).exec(xml)?.[1]?.trim() ?? '';
    const avatar = tag('avatarMedium');
    return { name: tag('steamID').slice(0, 40), avatar: /^https:\/\//.test(avatar) ? avatar : '' };
  } catch {
    return { name: '', avatar: '' };
  }
}
