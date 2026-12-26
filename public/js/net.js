// Veza sa serverom. Server je jedini izvor istine: ovde se stanje samo prima i šalju se zahtevi.
let onState = () => {};
let onLink = () => {};
let lastSeen = 0;
let stream;

export function connect({ state, link }) {
  onState = state;
  onLink = link;
  open();
  // Rezerva: ako stream ne prolazi (stroga mreža, uspavan telefon), pitaj svakih 5 sekundi.
  setInterval(async () => {
    if (stream.readyState === EventSource.OPEN) return;
    try {
      const res = await fetch('/api/state');
      if (!res.ok) throw new Error();
      receive(await res.json());
    } catch {
      onLink(false);
    }
    if (stream.readyState === EventSource.CLOSED) open();
  }, 5000);
}

function open() {
  stream?.close();
  stream = new EventSource('/api/stream');
  stream.onmessage = (e) => receive(JSON.parse(e.data));
}

function receive(state) {
  if (state.now < lastSeen) return; // stiglo starije stanje posle novijeg
  lastSeen = state.now;
  onLink(true);
  onState(state);
}

// Vraća { ok, error }.
export async function send(path, body = {}) {
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-liga': '1' },
      body: JSON.stringify(body),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, error: res.ok ? null : data.error ?? 'Nije uspelo. Pokušaj ponovo.' };
  } catch {
    return { ok: false, error: 'Nema veze sa serverom. Proveri internet.' };
  }
}

export async function loadPlayer(id, before) {
  const res = await fetch(`/api/players/${encodeURIComponent(id)}${before ? `?before=${before}` : ''}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? 'Profil trenutno ne može da se učita.');
  return data;
}
