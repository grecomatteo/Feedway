# Statistiche e report per account e cliente (prima della 1.0)

> **Per chi esegue:** usa superpowers:executing-plans. Le regole di `AGENTS.md` prevalgono: un solo agente per task, un revisore separato per ogni PR, stop sulle differenze tra specifica, piano e codice. Formato leggero (piano generale §1): obiettivo, file, firme, tabelle, test e criteri di fine; il codice si scrive nella PR. Ogni thread finisce con un handoff in `/mnt/project-files/handoff/statistiche/`.

**Obiettivo:** per ogni account collegato (Instagram e Pagina Facebook) e per ogni cliente, Feedway mostra come vanno i profili e i post: follower e loro andamento, visualizzazioni, copertura, mi piace, commenti, condivisioni, salvataggi, interazioni, i post migliori; con grafici chiari nello stile della nuova tela, sul computer e sul telefono. Da ogni cliente si scarica un **report in PDF** curato, pronto da mandare.

**Origine:** richiesta di Matteo del 3/12/2026, prima della 1.0 («report di status di follower, mi piace, visualizzazioni… per ogni account, con statistiche grafiche fatte bene, ed esportare PDF fatti bene anche graficamente»). La specifica metteva statistiche e modelli di report nella 1.3 (§18.2, §18.5): qui entra nella 1.0 una **parte** di quel lavoro (vedi «Fuori»). Le scelte hanno la voce **D-150** in `docs/decisioni-aperte.md`.

**Dove sta nel percorso verso la 1.0** (piano della tappa 12): dopo il dominio (Task 8, 0.19.0) e prima della prova reale, che lo prova insieme al resto. **La raccolta dei dati (Task S2) va fusa il prima possibile**, anche prima delle pagine: Meta dà poco storico dei numeri del profilo (vedi «Meta»), quindi ogni giorno senza raccolta è un giorno che il primo report non avrà. Rilasci: la raccolta entra nella 0.19.0 se è pronta, le pagine e il report nella **0.20.0**; la prova reale si fa sulla 0.20.0, poi la 1.0.

## Meta: cosa si può leggere oggi

Dalla documentazione di Meta letta il 3/12/2026 (Graph API v27.0): [insight dell'account Instagram](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights), [insight dei post Instagram](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights), [aggiornamenti dei Page Insights](https://developers.facebook.com/blog/post/2025/08/15/page-insights-api-updates/). **Tutto da verificare con una chiamata vera nel Task S1**: la documentazione stessa è incoerente in qualche nome.

- **Permessi in più:** `instagram_manage_insights` per Instagram e `read_insights` per le Pagine (oltre a `pages_read_engagement`, che c'è già). Con l'app in **Live con accesso standard** valgono per i profili del Business di Matteo, senza App Review (D-149 punto 3, uso privato): **non verificato**. Matteo rigenera il token dell'utente di sistema con i permessi nuovi e lo incolla nel pannello (Integrazioni → Meta), mai in chat; il controllo del passo 4 della prima configurazione segnala i permessi che mancano.
- **Profilo Instagram** (`/<ig-user>/insights`): `views`, `reach`, `accounts_engaged`, `total_interactions`, `likes`, `comments`, `shares`, `saves`, `replies`, `reposts`, `profile_links_taps`, `follows_and_unfollows` (con `period=day`, molte solo come `total_value` su un intervallo); suddivisioni per tipo (`media_product_type`: post, carosello, reel, storia) e follower/non follower. `impressions` è tolta dal 21/4/2025. Il **numero dei follower** si legge dal campo `followers_count` del profilo: Meta non dà lo storico, quindi l'andamento dei follower nasce dalla foto che Feedway fa ogni giorno. Sotto i 100 follower Meta non dà `follows_and_unfollows` né i dati demografici. Dati in ritardo fino a 48 ore.
- **Post Instagram** (`/<media>/insights`): `views`, `reach`, `likes`, `comments`, `shares`, `saved`, `total_interactions`, `profile_visits`, `follows`; per i reel `ig_reels_avg_watch_time`; per le storie `navigation`, `replies`, `link_clicks`. Conservati 2 anni. **Storie: solo per 24 ore**, e sotto 5 spettatori Meta risponde con un errore. Niente insight per i singoli elementi di un carosello. `impressions` tolta per i post dopo il 2/7/2024.
- **Pagina Facebook:** dal 15/11/2025 `impressions` e i «fan» della Pagina sono tolti; al loro posto le visualizzazioni (`page_media_view`, `post_media_view` secondo fonti terze, da verificare sul changelog e con una chiamata) e i follower (`page_follows`, campo `followers_count`). Reazioni, commenti e condivisioni dei post dai campi del post.
- **Limiti d'uso:** le letture passano dal rallentamento per account e per app che c'è già (§8.6); una raccolta al giorno per account più i post recenti sta molto sotto i limiti.
- **Privacy** (specifica §15.7, «niente dati dei follower»): si salvano solo numeri aggregati dell'account e dei post, mai chi segue o chi ha interagito. I dati demografici (età, città, paese) restano fuori dalla 1.0 (D-150, scelta 6).

## Aggiornamenti rispetto alla specifica

| # | Specifica | Piano | Motivo |
|---|---|---|---|
| S-P1 | §18.2 e §18.5: statistiche e report nella 1.3 | Nella 1.0: statistiche per account e cliente, post migliori, report PDF mensile con logo; nella 1.3 restano modelli personalizzabili, invio automatico, concorrenti, orario migliore | Richiesta di Matteo (3/12) |
| S-P2 | §8.1: permessi richiesti | Più `instagram_manage_insights` e `read_insights`; il controllo dei permessi li segnala come «servono per le statistiche», non come blocco della pubblicazione | Senza statistiche Feedway pubblica lo stesso |
| S-P3 | §13 modello dati | Tabelle nuove `account_stats_daily` e `post_stats` (sotto) | Lo storico lo tiene Feedway |
| S-P4 | §11.10 stampa | Il report usa lo stesso metodo di «Stampa o salva PDF» della tappa 10: pagina con foglio di stampa A4, PDF dal browser; prova automatica con il PDF di Playwright | Nessuna dipendenza nuova, stesso aspetto del pannello, grafici in SVG nitidi nel PDF |

## Regole

- **Modulo nuovo `insights`** (`docs/moduli.md`): dominio (metriche, periodi, confronti, scelta dei post migliori), application (casi d'uso di lettura e raccolta), infrastruttura (tabelle e lettore Meta dentro `platforms/meta`), rotte `/api/v1/insights/…`, pagine. Le metriche sono di piattaforma: il modulo parla con Meta solo tramite una porta (`InsightsReader`), come la pubblicazione (§18.6).
- **Permesso nuovo** `insights.read` (registrato dal modulo, `ModulePermissions`): chi vede il cliente vede le sue statistiche (proposta D-150 scelta 4). Il report è una lettura: stesso permesso.
- **Isolamento:** le due tabelle hanno `organization_id`, `workspace_id` e RLS; la raccolta è un lavoro di sistema che apre per ogni agenzia `uow.run({ organizationId, userId: null })`, come la sincronizzazione degli account; le rotte nuove entrano nella batteria d'isolamento.
- **Interfaccia:** ogni pagina segue `DESIGN.md` («Regole del ridisegno per ogni pagina», «Revisione prima della 1.0») e le tavole approvate nel Task S0; grafici accessibili (titolo, tabella dei dati nascosta per i lettori, contrasto, non solo colore); stati vuoto, caricamento, errore e «dati in arrivo» (le 48 ore di Meta); telefono 390 px; chiaro e scuro. Matteo vede prima e dopo.
- **Grafici senza librerie nuove:** componenti SVG in `packages/ui` (linea, barre, numero con variazione), con le regole della skill `dataviz` e i colori della tela; si stampano nitidi. Una libreria di grafici richiederebbe un'ADR e peserebbe sul telefono.
- **Meta vera:** mai nei test; risposte registrate nel Task S1 e riprodotte da `tools/meta-mock`.
- **Migrazioni:** il numero lo dà il coordinatore.
- **Revisione di sicurezza dedicata** nel Task S2 (lavoro di sistema su tutte le agenzie, token).

## Scelte (D-150)

**Servono da Matteo** (le ho chieste il 3/12; vale la proposta finché non risponde):
1. **Per chi è il report PDF:** (a) per il cliente, con il logo dell'agenzia e del cliente, un mese per volta, testi semplici (proposta); (b) per uso interno.
2. **Il cliente vede le statistiche dal suo link:** (a) no nella 1.0, il report gli arriva in PDF (proposta); (b) sì, una sezione nel link di sola visione.
3. **Numeri del report e della pagina** (proposta): follower e variazione, visualizzazioni, copertura, interazioni (mi piace, commenti, condivisioni, salvataggi), visite al profilo e clic sul link, post pubblicati, i 5 post migliori per interazioni, andamento giorno per giorno, confronto con il mese prima; Instagram e Facebook separati e insieme.
4. **Chi vede le statistiche:** chi vede il cliente, tutti i ruoli (proposta), oppure solo Owner, Admin e Manager.
5. **Una riga di commento dell'agenzia nel report** («Questo mese…»): sì, un testo libero facoltativo prima della stampa (proposta).
6. **Dati demografici** (età, città, paese dei follower): fuori dalla 1.0 (proposta): Meta li dà solo sopra i 100 follower e chiedono più attenzione alla privacy.

**Scelte tecniche (provvisorie):**
7. Raccolta ogni notte alle 05:00 di Roma (dopo backup e pulizie), più il recupero dello storico che Meta concede al primo giro (post fino a 2 anni; numeri del profilo per gli ultimi 30 giorni, a finestre).
8. I numeri di un post si rileggono 1 ora, 1 giorno, 7 e 28 giorni dopo la pubblicazione, poi si fermano; una **storia si legge a 20 ore**, prima che Meta li cancelli.
9. Contano anche i post usciti fuori da Feedway (pubblicati dall'app di Instagram): si leggono dall'elenco dei post dell'account, così il report dice tutto il mese.
10. Report con il foglio di stampa (S-P4); «Scarica PDF» apre la stampa del browser con il nome del file già pronto.

## Tabelle

- `account_stats_daily` (`organization_id`, `workspace_id`, `social_account_id`, `day` in fuso dell'agenzia, `followers`, `metrics jsonb` con i nomi di Meta, `fetched_at`), chiave unica (`social_account_id`, `day`).
- `post_stats` (`organization_id`, `workspace_id`, `social_account_id`, `external_media_id`, `post_target_id` facoltativo se il post è di Feedway, `media_type`, `published_at`, `permalink`, `thumbnail_key`, `metrics jsonb`, `fetched_at`, `next_fetch_at`), chiave unica (`social_account_id`, `external_media_id`).
- Le metriche in `jsonb` con i nomi di Meta, perché Meta li cambia (impressions → views): il dominio le traduce in numeri del pannello in un posto solo, con un test per ogni nome.
- Conservazione: finché c'è l'account; un account scollegato e cancellato (runbook di cancellazione) toglie anche le sue righe (il file SQL `erase-social-account.sql` si aggiorna con il suo test).

## Come si divide il lavoro

| Thread | Task | Area | Parte | PR |
|---|---|---|---|---|
| S-A · Design | S0 · Tavole su `design/feedway-ui-v2.pen` | `design/` | subito | una (solo design) |
| S-B · Dati | S1 · Lettore Meta e permessi; S2 · Raccolta e tabelle | `platforms/meta`, `tools/meta-mock`, `application/src/insights`, worker, migrazione | subito, in parallelo a S0 | due: S1 prima |
| S-C · Pagine | S3 · Statistiche nel pannello | `apps/web` (cliente, account, esito del post), `packages/ui` (grafici) | dopo S0 approvato e S2 fuso | una |
| S-D · Report | S4 · Report PDF; S5 · API, MCP, README e landing | `apps/web` (pagina del report e stampa), `apps/mcp`, `apps/site/app/features.ts` | dopo S3 | una |

Il dominio (Task 8 della tappa 12) tocca `docker/`, l'ingresso pubblico e `apps/site`; questi thread no, tranne S5 su `features.ts` (dopo il dominio).

## Task S0 · Tavole

**Obiettivo:** Matteo approva come appaiono le statistiche prima del codice.

**Cosa fa** (Pencil con le istruzioni di `read_skill()`, `03-BRIEF-APP.md`, `DESIGN.md`): scheda **«Statistiche»** del cliente (computer e telefono, chiaro e scuro): periodo (7, 28, 90 giorni, mese), filtro per account, numeri principali con la variazione, grafico dei follower, grafico di visualizzazioni e copertura, interazioni per tipo, post migliori con anteprima; le statistiche di un post nella pagina dell'esito; gli stati (dati in arrivo, meno di 100 follower, permesso mancante, nessun post); il **report A4** (copertina con i loghi, numeri del mese, grafici, post migliori, commento dell'agenzia, piè di pagina). Immagini in `handoff/statistiche/tavole/`.

**Fine:** «ok» di Matteo sulle tavole; scelte di disegno in D-150.

## Task S1 · Lettore Meta e permessi

**Obiettivo:** Feedway legge le statistiche di un account e di un post su Meta vera, e i test le riproducono.

**Cosa fa:** porta `InsightsReader` (`application/src/ports/insights-reader.ts`): `accountDaily(account, day)`, `accountFollowers(account)`, `recentMedia(account, since)`, `mediaInsights(account, media)`; implementazione in `platforms/meta` con le metriche per tipo di post e piattaforma; errori di Meta classificati (permesso mancante, metrica non disponibile, storia scaduta, meno di 5 spettatori, sotto i 100 follower) in errori di dominio; il controllo dei permessi del collegamento aggiunge i due nuovi come «per le statistiche»; **prima chiamata vera** con Matteo (un profilo Instagram, una Pagina, un post, una storia, un reel), con le risposte registrate e ripulite dei dati in `tools/meta-mock`.

**Test:** unitari della traduzione dei nomi e degli errori; integrazione con il finto Graph API su ogni tipo; il controllo dei permessi con e senza i due nuovi.

**Fine:** risposte vere registrate, nomi delle metriche confermati (o corretti qui e nel piano); permessi nella guida del collegamento.

## Task S2 · Raccolta e tabelle

**Obiettivo:** ogni notte Feedway salva i numeri di ogni account e dei post recenti di ogni agenzia.

**Cosa fa:** migrazione delle due tabelle con RLS; lavoro di sistema `insights.collect` (05:00 di Roma, lucchetto, registrato in `known-queues`) che per ogni agenzia accoda `insights.account` per account attivo; `insights.post` per le riletture (scelta 8) e le storie a 20 ore; recupero dello storico al primo giro; rallentamento §8.6; un account con il permesso mancante non fa fallire gli altri e lo dice nella pagina; nessun avviso a nessuno per le statistiche che mancano (non è un problema di pubblicazione).

**Test:** unitari del calendario delle riletture e del fuso (giorno dell'agenzia, cambio d'ora); integrazione: raccolta con il finto Graph API, ripetuta senza doppioni, storia letta prima delle 24 ore, account senza permesso, isolamento tra due agenzie (`isolation.int.test.ts`), lavoro nella lista dei lavori di sistema; cancellazione di un account che toglie le sue righe.

**Fine:** fuso e sulla VPS il prima possibile (scelta 7); revisione di sicurezza dedicata fatta.

## Task S3 · Statistiche nel pannello

**Obiettivo:** le tavole approvate, con i dati veri.

**Cosa fa:** caso d'uso `getClientInsights(tx, actor, { workspaceId, accountIds?, from, to })` (numeri, serie giornaliere, confronto col periodo prima, post migliori) e `getPostInsights`; rotte `GET /api/v1/workspaces/:id/insights` e `GET /api/v1/posts/:id/insights` (OpenAPI); scheda «Statistiche» del cliente, statistiche nella pagina dell'esito del post, componenti dei grafici in `packages/ui`; testi in `it.json`.

**Test:** unitari del dominio (variazioni, periodi, post migliori, metriche mancanti); integrazione delle rotte e matrice degli accessi; E2E della scheda sui quattro progetti con axe; prima e dopo per Matteo.

**Fine:** pagina uguale alle tavole su telefono e computer; nessuna regressione nelle pagine del cliente.

## Task S4 · Report PDF

**Obiettivo:** dal cliente, «Report del mese» → anteprima → «Scarica PDF», con un risultato che si manda al cliente così com'è.

**Cosa fa:** pagina del report (`/[org]/clienti/[slug]/report?mese=AAAA-MM`) con il foglio di stampa A4 verticale, come la tavola: copertina (logo dell'agenzia e del cliente, mese), numeri del mese col confronto, grafici, post migliori con anteprime, commento dell'agenzia (scelta 5, testo salvato per cliente e mese, nella stessa tabella o in una piccola tabella `insights_report_notes`), piè di pagina; nome del file `Report-<cliente>-<mese>.pdf`; da telefono la condivisione del PDF.

**Test:** PDF generato da Playwright (pagine, testi, immagini presenti, niente pezzi tagliati tra le pagine), axe sull'anteprima, isolamento della rotta.

**Fine:** Matteo apre un report vero di un suo cliente e lo trova da mandare.

## Task S5 · API, MCP, README e landing

**Cosa fa:** strumento MCP di sola lettura `get_insights` (cliente, periodo) con l'anteprima in chat come gli altri; ambito di lettura esistente; README; in `apps/site/app/features.ts` `reports: true` e il testo delle statistiche; ciò che resta della 1.3 in `docs/dopo-la-1.0.md`.

**Test:** integrazione dello strumento MCP; test `site`.

**Fine:** criteri del piano generale §7 per questa parte; voce D-150 aggiornata.

## Review Focus

1. **Numeri giusti:** stesso numero nella scheda, nel report e (dove Meta lo mostra) nell'app di Instagram per lo stesso periodo; i giorni sono quelli del fuso dell'agenzia.
2. **Meta cambia i nomi:** una metrica sparita non rompe la pagina; la riga dice «non disponibile».
3. **Nessun dato personale:** solo numeri aggregati.
4. **Isolamento:** la raccolta per agenzia nel suo ambito; nessuna statistica di un'altra agenzia con un id indovinato.
5. **Telefono:** grafici leggibili a 390 px, numeri non tagliati, report scaricabile da iPhone.

## Fuori da questa parte (restano nella 1.3, §18.5)

Modelli di report personalizzabili e il loro invio automatico, analisi dei concorrenti, orario migliore per pubblicare, dati demografici dei follower (salvo scelta diversa di Matteo), statistiche dei profili collegati solo con il login di Instagram se diversi da quelli del Business.
