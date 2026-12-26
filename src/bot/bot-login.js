// Prijava bota sa sajta: admin skenira QR kod Steam aplikacijom. Lozinka nigde ne prolazi kroz sajt.
import { EventEmitter } from 'node:events';
import { EAuthTokenPlatformType, LoginSession } from 'steam-session';
import { renderSVG } from 'uqr';

const QR_MS = 180_000;

export class BotLogin extends EventEmitter {
  constructor(gc, { isPlayer, onAccount, makeSession = () => new LoginSession(EAuthTokenPlatformType.SteamClient) } = {}) {
    super();
    Object.assign(this, { gc, isPlayer, onAccount, makeSession });
    this.session = null;
    this.qr = null;
    this.error = null;
    this.scanned = false;
    gc.on('status', () => this.emit('change'));
  }

  // Šta admin vidi na početnoj.
  get view() {
    const state = this.session ? 'qr' : this.gc.ready ? 'online' : this.gc.hasToken ? 'connecting' : 'none';
    return { state, qr: this.qr, scanned: this.scanned, problem: this.error ?? this.gc.problem };
  }

  async start() {
    this.cancel();
    const session = this.makeSession();
    session.loginTimeout = QR_MS;
    this.session = session;
    const finish = (error = null) => {
      if (this.session !== session) return;
      this.session = null;
      this.qr = null;
      this.scanned = false;
      this.error = error;
      this.emit('change');
    };
    session.on('remoteInteraction', () => { this.scanned = true; this.emit('change'); });
    session.on('timeout', () => finish('QR kod je istekao. Pokreni ponovo.'));
    session.on('error', (err) => finish(`Steam nije prihvatio prijavu (${err.message}). Pokreni ponovo.`));
    session.on('authenticated', () => {
      if (this.session !== session) return;
      const steamId = session.steamID.getSteamID64();
      const player = this.isPlayer?.(steamId);
      if (player) {
        finish(`To je nalog igrača ${player}. Bot mora da ima svoj nalog, jer sa njega niko ne može da igra.`);
        return;
      }
      const token = session.refreshToken;
      finish();
      this.onAccount?.(steamId);
      this.gc.login(token);
    });
    try {
      const { qrChallengeUrl } = await session.startWithQR();
      if (this.session !== session) return;
      this.qr = renderSVG(qrChallengeUrl, { border: 1, blackColor: '#07263c', whiteColor: '#ffffff' });
      this.emit('change');
    } catch (err) {
      finish(`Steam trenutno ne odgovara (${err.message}).`);
    }
  }

  // Provera pri paljenju servera: da li se odavde uopšte stiže do Steama.
  async check() {
    const session = this.makeSession();
    session.on('error', () => {});
    try {
      await session.startWithQR();
      return 'Steam je dostupan, bot može da se uključi.';
    } catch (err) {
      return `Steam nije dostupan sa ovog servera: ${err.message}`;
    } finally {
      session.cancelLoginAttempt();
    }
  }

  cancel() {
    const old = this.session;
    Object.assign(this, { session: null, qr: null, error: null, scanned: false });
    old?.cancelLoginAttempt();
    this.emit('change');
  }
}
