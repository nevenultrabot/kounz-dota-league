// Admin daje botu nalog tako što na sajt nalepi ključ koji je napravio na svom kompjuteru (scripts/bot-login.js).
// Sa samog servera QR prijava ne ide: Steam je odbija kad su server i telefon u različitim gradovima.
import { EventEmitter } from 'node:events';
import { RuleError } from '../league.js';

// Čita SteamID iz Steam ključa (JWT). Potpis proverava sam Steam pri prijavi.
export function readToken(token, now = Date.now()) {
  let data;
  try {
    data = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
  } catch {
    throw new RuleError('To nije ključ bota. Pokreni ponovo Ukljuci-bota i nalepi ono što on kopira.');
  }
  const forClient = Array.isArray(data?.aud) && data.aud.includes('client') && data.aud.includes('derive');
  if (!forClient || !/^\d{17}$/.test(data.sub ?? '')) throw new RuleError('Taj ključ nije za Steam prijavu bota.');
  if (data.exp * 1000 < now) throw new RuleError('Taj ključ je istekao. Napravi nov.');
  return data.sub;
}

export class BotLogin extends EventEmitter {
  constructor(gc, { isPlayer, onAccount } = {}) {
    super();
    Object.assign(this, { gc, isPlayer, onAccount });
    gc.on('status', () => this.emit('change'));
  }

  // Šta admin vidi na početnoj. Ključ se nikad ne šalje nazad.
  get view() {
    return { state: this.gc.ready ? 'online' : this.gc.hasToken ? 'connecting' : 'none', problem: this.gc.problem };
  }

  accept(token) {
    const steamId = readToken(token);
    const player = this.isPlayer?.(steamId);
    if (player) throw new RuleError(`To je nalog igrača ${player}. Bot mora da ima svoj nalog, jer sa njega niko ne može da igra.`);
    this.onAccount?.(steamId);
    this.gc.login(token);
  }
}
