# Uputstvo za pokretanje

Queue za 10 igrača (ili manje, za test), kapiteni po najvećem Dota MMR-u, draft 1-2-2-2-1, automatski lobby u Doti, MMR i tabela.

Treba ti samo [Node.js](https://nodejs.org) verzija 22.13 ili novija.

## 1. Probaj demo

U folderu projekta otvori terminal:

```
npm install
npm run demo
```

Otvori http://localhost:3000, klikni "Uđi u demo", pa "Traži meč" i "Dovedi ostale". Ostale igrače glumi program. Ništa se ne čuva i ne treba Steam.

## 2. Pokreni ligu

**Ovo je podešeno kao test: meč kreće sa 2 igrača.** Kad je po jedan igrač u timu nema biranja, pa posle glasanja ide pravo lobby. Za pravu ligu stavi `MATCH_SIZE=10`. Test mečevi imaju svoju bazu, pa prava liga kreće od nule.

1. Kopiraj `.env.example` u `.env`.
2. Upiši svoj SteamID64 u `ADMIN_STEAM_IDS` i smisli `JOIN_CODE` koji ćeš poslati drugarima.
3. `npm start`

Bez bota sve radi, samo prvi kapiten ručno pravi lobby, a posle igre oba kapitena kliknu ko je pobedio.

## 3. Uključi bota

Treba mu poseban Steam nalog. Dok je bot uključen, sa tog naloga niko ne može da igra.

1. Na telefonu, u Steam aplikaciji, prijavi se na nalog bota i uključi Steam Guard Authenticator.
2. Na svom kompjuteru, u folderu projekta, dvaput klikni `Ukljuci-bota.cmd` (ili pokreni `npm run bot-login`). Otvoriće se QR kod.
3. Skeniraj ga i potvrdi. Ključ bota se sam kopira.
4. Na sajtu, kao admin, klikni **Uključi bota**, nalepi ključ i sačuvaj.

Ključ se pravi kod kuće jer Steam odbija QR prijavu kad su server i telefon u različitim gradovima. Lozinka nigde nije potrebna. Ključ nikom ne šalji: ko ga ima, može da uđe na taj nalog.

Bot napravi lobby, pozove sve igrače, vrati igrača koji sedne u pogrešan tim, izbaci strance, pokrene igru čim svi sednu i upiše rezultat. Ako bilo šta zapne, meč sam prelazi na ručni način, a dugme **Neka bot napravi lobby** ga vraća botu. Bot vodi jedan meč odjednom, a drugi u isto vreme ide ručno.

## 4. Stavi na internet (Railway)

Vercel nije za ovo: bot mora stalno da radi, a baza je fajl na disku. Railway može oba.

U folderu projekta otvori `cmd` i redom pokreni:

```
npm i -g @railway/cli
railway up
railway volume add --mount-path /data
railway domain
railway up
```

Prvi `railway up` otvara browser da napraviš nalog i pravi projekat. `volume` je trajni disk, bez njega se MMR briše pri svakom postavljanju. `domain` daje javnu adresu. Drugi `railway up` je potreban da sajt vidi disk i adresu.

Ako prijava preko Steama ne prolazi, potvrdi nalog na https://railway.com/verify. Nepotvrđenim nalozima Railway ograničava izlaz na internet.

Podešavanja upisuješ na Railwayu, u kartici **Variables**. Imena su ista kao u `.env.example`, a `BASE_URL` i `PORT` preskoči.

Ako je servis na Railwayu povezan sa GitHub repoom, svaka izmena na grani `main` sama osveži sajt. Bez toga ponovo pokreni `railway up`.

## Kako se računa MMR lige

Svi kreću sa 1000. Dota MMR je odvojen broj, koji potvrđuje admin, i služi samo za kapitene i podelu timova. Posle meča se uporede proseci MMR-a lige dva tima:

| Prosek pobednika u odnosu na protivnika | Promena |
|---|---|
| 200 manje | 38 |
| 100 manje | 32 |
| isti | 25 |
| 100 više | 18 |
| 200 više | 12 |

Koliko pobednici dobiju, toliko gubitnici izgube. Najmanje je 10, najviše 40. Ako ipak hoćete uvek 25, stavi `MMR_MODE=fiksno`.

## Admin

Admin je onaj čiji je SteamID64 u `ADMIN_STEAM_IDS`. Na sajtu može da izbaci nekog iz reda (×), da banuje igrača (Upravljaj, u tabeli) na sat, dan, 2 dana, 7 dana ili zauvek, da skine ban, poništi meč, presudi i ispravi rezultat. Kad se rezultat ispravi, MMR se sam preračuna za taj meč.

Testovi: `npm test`
