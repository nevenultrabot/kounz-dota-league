# Arhitektura

Jedan Node.js proces drži sve: sajt, pravila lige i Dota bota. Za ligu od dvadesetak ljudi to je dovoljno, a nema šta da se raziđe između više servera.

## Ko o čemu odlučuje

| Server (`src/`) | Klijent (`public/js/`) |
|---|---|
| red, ko je u meču, ko je prihvatio | koja stranica je otvorena |
| brojanje glasova, žreb, podela timova | jačina zvuka, dozvola za obaveštenja |
| rokovi (svi se mere serverskim satom) | crtanje odbrojavanja |
| rezultat i promena MMR-a | ništa od rezultata |

Klijent šalje samo nameru („prihvatam“, „glasam za All Pick“). Server proveri ko je, da li sme i da li je meč još u toj fazi, promeni stanje i svima pošalje novo.

## Veza uživo

- **Od servera:** Server-Sent Events na `/api/stream`. Uz svaku promenu stiže celo stanje, pa propuštena poruka ne može da napravi razliku. Saobraćaj je skoro sav u jednom smeru, zato nije WebSocket.
- **Ka serveru:** običan `POST`.
- **Rezerva:** ako stream padne, klijent pita `/api/state` svakih 5 sekundi.

## Tok meča

`red` → `ready` (prihvatanje) → `vote` (glasanje) → `draft` samo za Captains Draft → `lobby` → `live` → `finished` ili `cancelled`

Pravila su u `src/league.js`, podela timova u `src/teams.js`, formula za MMR u `src/mmr.js`.

## Baza (SQLite)

| Tabela | Šta čuva |
|---|---|
| `players` | SteamID, ime, slika, MMR lige, Dota MMR (`mmr_claim`) i status potvrde, pobede, porazi, ban |
| `queue` | ko čeka i kojim redom |
| `matches` | faza, pobednik, promena MMR-a i `state` (JSON): ko je prihvatio, glasovi, mod, timovi, rok |
| `match_players` | po jedan red za svakog igrača u završenom meču: tim, ishod, promena MMR-a. Iz ovoga se crta profil. |
| `sessions` | prijave (čuva se samo heš tokena) |

Glasovi žive u `matches.state`, jer važe samo dok meč traje i menjaju se zajedno sa njim. Rezultat, MMR i `match_players` se upisuju u jednoj transakciji.

## Granični slučajevi

| Situacija | Šta se desi |
|---|---|
| Neko odbije meč | Ispada samo on. Ostali se odmah vraćaju na početak reda, istim redosledom. |
| Neko ne klikne na vreme | Ispada iz reda. Vraćaju se oni koji su prihvatili. |
| Nerešeno glasanje | Žreb samo između izjednačenih modova. |
| Neko ne glasa | Broje se pristigli glasovi. Ako niko ne glasa, igra se All Pick. |
| Kapiten ne bira | Posle isteka vremena ide slobodan igrač sa najvećim Dota MMR-om. |
| Neko zatvori tab | Mesto mu ostaje, a rokovi teku. Kad se vrati, vidi trenutno stanje. |
| Klik stigne prekasno ili dvaput | Server ga odbije ili ignoriše. |
| Server se restartuje usred meča | Stanje se učita iz baze, a rok se produži na bar 20 sekundi. |
| Rezultat upisan dvaput ili pogrešno | Stara promena MMR-a se prvo poništi. |
| Bot zakaže | Meč prelazi na ručni lobby i potvrdu oba tima. |
