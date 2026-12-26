# Kounz Dota League

**Dota 2 liga za drugare koji uveče igraju međusobno.**

Kounz Dota League skuplja ekipu za inhouse mečeve. Prijaviš se preko Steama, klikneš „Traži meč“ i čim se skupi deset igrača kreće draft. Bot pravi lobby u Doti, a posle igre se MMR sam upisuje u tabelu.

### Za igrače

- Prijava preko Steama, bez nove lozinke
- Red za meč uživo, sa zvukom kad je meč spreman
- Kapiteni su dvojica sa najvećim MMR-om, draft ide 1-2-2-2-1
- Poziv u lobby stiže pravo u Dotu
- Tabela i istorija odigranih mečeva

### Za admina

- Izbacivanje iz reda i banovi, od jednog sata do trajnog
- Presuda i poništavanje meča
- Ispravka starog rezultata, MMR se sam preračuna

MMR zavisi od proseka timova: slabiji tim za pobedu dobija više, jači manje.

---

Napravljeno sa Node.js, Express i SQLite. Objavljeno na Railwayu. [Uputstvo za pokretanje](UPUTSTVO.md)
