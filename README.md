# Kounzliga

**Dota 2 liga za drugare koji uveče igraju međusobno.**

Kounzliga skuplja ekipu za inhouse mečeve. Prijaviš se preko Steama, klikneš „Traži meč“ i čim se skupi deset igrača svi prihvate meč i glasaju za mod. Bot pravi lobby u Doti, a posle igre se MMR lige sam upisuje u tabelu.

### Za igrače

- Prijava preko Steama, bez nove lozinke
- Red za meč uživo, sa zvukom i obaveštenjem kad je meč spreman
- Glasanje za mod: Captains Draft, Single Draft ili All Pick
- Captains Draft: biraju dvojica sa najvećim Dota MMR-om, redom 1-2-2-2-1
- Single Draft i All Pick: ravnopravni timovi, žrebom
- Poziv u lobby stiže pravo u Dotu
- Tabela i profil svakog igrača sa istorijom mečeva

### Za admina

- Izbacivanje iz reda i banovi, od jednog sata do trajnog
- Presuda i poništavanje meča
- Ispravka starog rezultata, MMR se sam preračuna
- Potvrda Dota MMR-a koji igrač prijavi pri prvom ulasku

Postoje dva broja. Dota MMR služi za izbor kapitena i podelu timova. MMR lige svima kreće sa 1000 i pravi tabelu: slabiji tim za pobedu dobija više, jači manje.

---

Napravljeno sa Node.js, Express i SQLite. Objavljeno na Railwayu. [Uputstvo za pokretanje](UPUTSTVO.md), [arhitektura](ARHITEKTURA.md)
