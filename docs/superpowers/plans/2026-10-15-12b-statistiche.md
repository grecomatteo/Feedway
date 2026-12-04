# Statistiche e report per account e cliente (prima della prova reale e della 1.0)

> **Per chi esegue:** usa superpowers:executing-plans. Le regole di `AGENTS.md` prevalgono: un solo agente per task, un revisore separato per ogni PR, stop sulle differenze tra specifica, piano e codice. Formato leggero (piano generale §1): obiettivo, file, firme, tabelle, test e criteri di fine; il codice si scrive nella PR. Ogni thread finisce con un handoff in `/mnt/project-files/handoff/statistiche/`.

**Obiettivo:** per ogni account collegato (Instagram e Pagina Facebook) e per ogni cliente, Feedway mostra come vanno i profili e i post: follower e loro andamento, visualizzazioni, copertura, mi piace, commenti, condivisioni, salvataggi, interazioni, i post migliori; con grafici chiari nello stile della nuova tela, sul computer e sul telefono. Da ogni cliente si scarica un **report in PDF** curato, pronto da mandare.

**Origine:** richiesta di Matteo del 3/12/2026 («report di status di follower, mi piace, visualizzazioni… per ogni account, con statistiche grafiche fatte bene, ed esportare PDF fatti bene anche graficamente»), da avere **prima della prova reale** con tutti i suoi profili. La specifica metteva statistiche e modelli di report nella 1.3 (§18.2, §18.5): qui entra nella 1.0 una **parte** di quel lavoro (vedi «Fuori»). Le scelte hanno la voce **D-150** in `docs/decisioni-aperte.md`. Scritto il 3/12/2026.

**Dove sta nel percorso verso la 1.0** (piano della tappa 12, `12-produzione.md`):

1. **0.19.0** · dominio (Task 8) e statistiche complete (S1–S5): la versione esce quando sono fusi tutti. Su questa si fa la **prova reale completa** (Matteo, 4/12): Matteo passa al dominio e collega i clienti veri, prima **1 o 2 profili** e poi tutti. La raccolta parte con il primo profilo collegato; le pagine e il report all'inizio hanno pochi giorni di dati (più lo storico che Meta concede).
2. **0.20.0** · correzioni della prova e un controllo delle statistiche dopo qualche settimana di dati veri.
3. **1.0.0** · solo le correzioni della prova e i documenti.

**S1 e S2 vanno fusi presto**, anche prima delle pagine, per non far slittare la 0.19.0: la raccolta parte solo quando Matteo collega il primo profilo sulla 0.19.0, e Meta dà poco storico dei numeri del profilo (vedi «Meta»).

## Meta: cosa si può leggere oggi

Dalla documentazione di Meta letta il 3/12/2026, scritta per la Graph API v27.0: [insight dell'account Instagram](https://developers.facebook.com/documentation/instagram-platform/api-reference/instagram-user/insights), [insight dei post Instagram](https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights), [aggiornamenti dei Page Insights](https://developers.facebook.com/blog/post/2025/08/15/page-insights-api-updates/). Feedway chiama la versione di `META_GRAPH_VERSION` (oggi `v25.0`, `.env.example`): **ogni nome va verificato con una chiamata vera su quella versione nel Task S1**. Questo lavoro non cambia la versione.

- **Permessi in più:** `instagram_manage_insights` per Instagram e `read_insights` per le Pagine (oltre a `pages_read_engagement`, che c'è già). Con l'app in **Live con accesso standard** valgono per i profili del Business di Matteo, senza App Review (D-149 punto 3, uso privato): **non verificato**. Matteo rigenera il token dell'utente di sistema con i permessi nuovi e lo incolla nel pannello (Integrazioni → Meta), mai in chat.
- **Profili collegati con l'accesso di Instagram** (senza `business_management`): il permesso equivalente è `instagram_business_manage_insights`. S1 verifica quali permessi ha davvero un profilo collegato così; se manca, la pagina dice «permesso mancante» e come ricollegarlo.
- **Profilo Instagram** (`/<ig-user>/insights`): `views`, `reach`, `accounts_engaged`, `total_interactions`, `likes`, `comments`, `shares`, `saves`, `replies`, `reposts`, `profile_links_taps`, `follows_and_unfollows`, con `period=day`, molte solo come `total_value` su un intervallo `since`/`until` (Meta limita la lunghezza dell'intervallo: S1 la misura). Suddivisioni per tipo (`media_product_type`) e follower/non follower. `impressions` è tolta dal 21/4/2025. Il **numero dei follower** viene dal campo `followers_count`: Meta non dà lo storico, quindi l'andamento dei follower nasce dalla foto che Feedway fa ogni giorno. Sotto i 100 follower Meta non dà `follows_and_unfollows` né i dati demografici.
- **Copertura e persone raggiunte non si sommano:** la copertura di 7 giorni non è la somma delle coperture giornaliere (la stessa persona conta una volta). Per questi numeri Feedway salva il totale che dà Meta per ogni periodo mostrato (tabella `account_stats_period`).
- **Giorni e ritardo:** i valori `period=day` hanno giorni tagliati nel fuso di Meta (Pacifico), non in quello dell'agenzia, e arrivano con un ritardo fino a 48 ore. Feedway salva il giorno come lo dà Meta e rilegge ogni notte gli ultimi 3 giorni. S1 verifica se `since`/`until` con la mezzanotte di Roma spostano davvero il taglio: se no, la pagina e il report dicono in una nota che i giorni sono quelli di Meta (fino a 9 ore di differenza).
- **Post Instagram** (`/<media>/insights`): `views`, `reach`, `likes`, `comments`, `shares`, `saved`, `total_interactions`, `profile_visits`, `follows`; per i reel `ig_reels_avg_watch_time`; per le storie `navigation`, `replies`, `link_clicks`. Conservati 2 anni. **Storie: solo per 24 ore**, sotto 5 spettatori Meta risponde con un errore; le storie pubblicate fuori da Feedway si vedono solo da `/<ig-user>/stories` mentre sono attive. Niente insight per i singoli elementi di un carosello.
- **Pagina Facebook:** dal 15/11/2025 `impressions` e i «fan» della Pagina sono tolti; al loro posto le visualizzazioni (`page_media_view`, `post_media_view` secondo fonti terze, da verificare) e i follower (`page_follows`, campo `followers_count`). Reazioni, commenti e condivisioni dei post dai campi del post.
- **Limiti d'uso:** le letture consumano lo stesso uso per account della pubblicazione (`X-Business-Use-Case-Usage`, §8.6), e sopra l'80% i passi di pubblicazione aspettano. Il giro quotidiano pesa poco; lo **storico** del primo giro no (una chiamata per post, fino a 2 anni). Per questo lo storico ha un tetto per notte e cede il passo alla pubblicazione (scelta 9).
- **Privacy** (specifica §15.7, «niente dati dei follower»): si salvano solo numeri aggregati dell'account e dei post e l'anteprima dei post, mai chi segue o chi ha interagito. I dati demografici restano fuori dalla 1.0 (scelta 6).

## Aggiornamenti rispetto alla specifica

| # | Specifica | Piano | Motivo |
|---|---|---|---|
| S-P1 | §18.2 e §18.5: statistiche e report nella 1.3 | Nella 1.0: statistiche per account e cliente su qualunque periodo, post migliori, report PDF personalizzabile con i loghi, CSV, statistiche nel link del cliente (interruttore); nella 1.3 restano i modelli di report salvati con nome, l'invio automatico, i concorrenti, l'orario migliore | Richiesta di Matteo (3/12) |
| S-P2 | §8.1: permessi richiesti | Più `instagram_manage_insights` e `read_insights` come permessi **facoltativi**, sul modello di `META_COVER_PERMISSIONS`: senza, la pubblicazione funziona e la pagina delle statistiche lo dice | Senza statistiche Feedway pubblica lo stesso |
| S-P3 | §13 modello dati | Tabelle nuove per account (`account_stats_daily`, `account_stats_period`), per post (`post_stats`) e per le scelte del report di ogni cliente (`insights_report_settings`) | Lo storico lo tiene Feedway |
| S-P4 | §11.10 stampa | Il report è una rotta del server come «Stampa o salva PDF» della tappa 10 (`/stampa/[org]/[slug]/report?da=…&a=…`): HTML senza framework, CSP a hash, foglio A4, PDF dal browser. I grafici sono SVG generati come testo da un modulo condiviso con la pagina del pannello | Nessuna dipendenza nuova, grafici nitidi nel PDF, stessi grafici nel pannello e nel report |
| S-P5 | §7.3 moduli spegnibili | `insights` si aggiunge a `TOGGLEABLE_MODULES` (oggi solo `plan`): spento, niente raccolta e le rotte rispondono 404 | Un'agenzia che non le usa non consuma l'uso di Meta |

## Regole

- **Modulo nuovo `insights`** (`docs/moduli.md`): dominio (metriche, periodi, confronti, post migliori), application (`packages/application/src/insights/`: casi d'uso di lettura e raccolta, `module.ts` con permessi e code), infrastruttura (tabelle, lettore Meta dentro `platforms/meta`), rotte, pagine. Il modulo parla con Meta solo tramite una porta (`InsightsReader`), come la pubblicazione (§18.6).
- **Dati per account, viste per cliente:** le tabelle dei numeri hanno `organization_id` e `social_account_id`, non `workspace_id`, perché un account può stare in più spazi. Le letture partono dallo spazio: account collegati allo spazio (`workspace_accounts`) e spazi visibili alla persona. Un account tolto da uno spazio sparisce dalle sue statistiche.
- **Permessi** (`packages/domain/src/authz/permissions.ts`, `roles.ts`, `matrix.fixture.ts`, `permissions:` del `module.ts`; matrice §10.2 aggiornata): `insights.read` a manager, publisher, editor e viewer, più Owner e Admin come tutti i permessi (scelta 4); `insights.report.manage` (scelte del report e commento) a manager e publisher (scelta 5); l'interruttore e le sezioni del link del cliente chiedono `share_link.manage`, che oggi ha solo il manager (scelta 2).
- **Isolamento:** ogni tabella ha `organization_id` e RLS; i lavori di sistema aprono per ogni agenzia `uow.run({ organizationId, userId: null })`, come `accounts/daily.ts`, e i loro file vanno in `RUN_AS_SYSTEM_ALLOWED` di `eslint.config.mjs`; le rotte nuove entrano nella batteria d'isolamento.
- **Code** (S2): registrate in `packages/infrastructure/src/queue/queues.ts`, `packages/application/src/ports/job-queue.ts`, `KNOWN_QUEUES` di `packages/config/src/env.ts` e `queues` del `module.ts` (`known-queues.test.ts` controlla che coincidano).
- **Interfaccia:** ogni pagina segue `DESIGN.md` («Regole del ridisegno per ogni pagina», «Revisione prima della 1.0») e le tavole approvate nel Task S0; grafici accessibili (titolo, tabella dei dati per i lettori di schermo, contrasto, non solo colore); stati vuoto, caricamento, errore e «dati in arrivo» (le 48 ore di Meta); telefono 390 px; chiaro e scuro. Matteo vede prima e dopo.
- **Grafici senza librerie nuove:** un modulo TypeScript puro `apps/web/shared/charts/` (linea, barre, numero con variazione) che dai numeri produce SVG come testo, con le regole della skill `dataviz` e i colori della tela. Lo usano la pagina del pannello (con un piccolo componente) e la rotta del report. Ogni etichetta passa dall'escape; il modulo non riceve HTML. Una libreria di grafici richiederebbe un'ADR e peserebbe sul telefono.
- **Meta vera:** mai nei test; risposte registrate nel Task S1 e riprodotte da `tools/meta-mock`.
- **Migrazioni:** il numero lo dà il coordinatore.
- **Revisione di sicurezza dedicata** nei Task S2 (lavori di sistema su tutte le agenzie, token, file) e S4 (rotta di stampa con dati di più account, CSV, statistiche e anteprime nel link pubblico del cliente).

## Scelte (D-150)

**Decise da Matteo (4/12):**
1. **Statistiche sempre consultabili, con il periodo a scelta:** 7, 28, 90 giorni, mese, anno o un intervallo «da… a…» qualsiasi (dal primo giorno raccolto). Il **report** si esporta per qualunque periodo, **personalizzabile**: si scelgono gli account e le sezioni (numeri, grafici, post migliori, commento), e Feedway ricorda l'ultima scelta per cliente. Porta tre loghi: dell'agenzia, del cliente e, piccolo nel piè di pagina, di Feedway. Oltre al PDF, i numeri giorno per giorno si scaricano in **CSV**.
2. **Statistiche nel link del cliente:** un interruttore per cliente, **spento di serie**; acceso, il link di sola visione mostra gli account e le sezioni scelti per il link, separati da quelli dell'ultimo report, così un'esportazione interna non cambia ciò che vede il cliente.
3. **Numeri:** follower e variazione, visualizzazioni, copertura, interazioni (mi piace, commenti, condivisioni, salvataggi), visite al profilo e clic sul link, post pubblicati, i post migliori, andamento giorno per giorno, confronto con il periodo prima. Instagram e Facebook separati; «insieme» somma solo follower, interazioni e post, perché visualizzazioni e copertura hanno definizioni diverse e la stessa persona conterebbe due volte.
4. **Chi vede le statistiche:** chi vede il cliente, tutti i ruoli.
5. **Commento dell'agenzia nel report:** facoltativo, scritto da manager e publisher.
6. **Dati demografici:** no.

**Scelte tecniche (provvisorie):**
7. **Giro notturno alle 05:00 di Roma** (`insights.collect`, dopo backup 03:10, retention 03:30, pulizia bozze 03:45, `accounts.daily` 04:00, `maintenance.cleanup` 04:15, pulizia copie 04:30): per ogni account follower del giorno, numeri giornalieri degli ultimi 3 giorni (il ritardo di Meta), totali dei periodi (ultimi 7 e 28 giorni; il mese chiuso, riletto per 3 notti dopo la fine), elenco dei post nuovi, anche usciti fuori da Feedway.
8. **Scansione frequente** (`insights.scan`, ogni 15 minuti, come `plan.due_scan`): legge i post con `next_fetch_at` scaduto. Un post si rilegge 1 ora, 1 giorno, 7 e 28 giorni dopo la pubblicazione, poi si ferma. Le **storie**: una volta all'ora la scansione chiede `/<ig-user>/stories` per ogni profilo, così vede anche quelle uscite fuori da Feedway, e le legge a 20 ore e un'ultima volta a 23 ore.
9. **Storico al primo giro:** post fino a 2 anni e numeri giornalieri fino a dove Meta li dà, con un **tetto di 150 chiamate per account per notte**, su più notti; ogni lettura (storico, scansione, notte) si ferma se l'uso dell'account supera il 50%, così la pubblicazione (che aspetta all'80%) ha sempre la precedenza.
10. **Anteprime dei post:** il lavoro che legge il post scarica l'anteprima (gli URL di Meta scadono), la riduce e la salva in `insights/<org>/<account>/<media>.jpg`; la pulizia notturna la conta tra i file in uso (`mediaKeysInUse`, `orphanCandidate`) e la toglie con la riga.
11. **Report:** rotta di stampa (S-P4); «Scarica PDF» apre la stampa del browser con il nome del file già pronto.
12. **Copertura su un periodo libero:** non si somma (vedi «Meta»). Per un periodo che non è tra quelli salvati, Feedway chiede a Meta il totale di quel periodo quando la pagina o il report lo chiedono, se rientra nella lunghezza massima di Meta (misurata in S1) e se c'è uso libero sotto il 50%, e lo salva in `account_stats_period` (`period = custom`). Altrimenti la copertura dice «non disponibile per questo periodo» e il resto si mostra.
13. **«Aggiorna ora»** nelle statistiche del cliente e del post (tavole, PR 456): legge subito da Meta gli account del cliente o il post, al massimo una volta ogni 5 minuti per cliente e per post (oltre, il pulsante dice quando si può di nuovo), solo con l'uso dell'account sotto il 50%; la pagina mostra «aggiornato alle…» con l'ora dell'ultima lettura (`fetched_at`). Permesso `insights.read`.

## Tabelle

- `account_stats_daily` (`organization_id`, `social_account_id`, `day` come lo dà Meta, `followers`, `metrics jsonb` con i nomi di Meta, `fetched_at`), chiave unica (`social_account_id`, `day`).
- `account_stats_period` (`organization_id`, `social_account_id`, `period` tra `last_7`, `last_28`, `month`, `custom`, `from_day`, `to_day`, `metrics jsonb` con i totali di Meta, `fetched_at`), chiave unica (`social_account_id`, `period`, `from_day`, `to_day`). Un periodo più lungo di quanto Meta concede mostra solo i numeri sommabili (scelta 12).
- `post_stats` (`organization_id`, `social_account_id`, `external_media_id`, `post_target_id` facoltativo se il post è di Feedway con **`ON DELETE SET NULL`**, `media_type`, `published_at`, `permalink`, `thumbnail_key`, `metrics jsonb`, `fetched_at`, `next_fetch_at`), chiave unica (`social_account_id`, `external_media_id`), indice su `next_fetch_at`.
- `insights_report_settings` (`organization_id`, `workspace_id`, `report_accounts` e `report_sections` dell'ultimo report, `note` fino a 1000 caratteri, `share_in_link` spento di serie, `link_accounts` e `link_sections` per il link, `updated_by`, `updated_at`), una riga per cliente. Il commento va solo nel report, mai nel link.
- Le metriche in `jsonb` con i nomi di Meta, perché Meta li cambia (impressions → views): il dominio le traduce in numeri del pannello in un posto solo, con un test per ogni nome. Una metrica sparita diventa «non disponibile», non un errore.
- **Conservazione e cancellazione:** finché c'è l'account. Lo script `erase-social-account.sql` toglie le righe dell'account e il runbook `cancellazione-dati.md` aggiunge le anteprime `insights/<org>/<account>/` all'elenco dei file da togliere (con il test dello script).
- **Privacy:** `docs/privacy/registro-trattamenti.md` (nuovo trattamento: statistiche aggregate e anteprime prese da Meta), l'informativa dell'agenzia e `cancellazione-dati.md` aggiornati nel Task S2.

## Come si divide il lavoro

| Thread | Task | Area | Parte | PR |
|---|---|---|---|---|
| S-A · Design | S0 · Tavole su `design/feedway-ui-v2.pen` | `design/` | subito | una (solo design) |
| S-B · Dati | S1 · Lettore Meta e permessi; S2 · Raccolta, tabelle, privacy | `platforms/meta`, `tools/meta-mock`, `application/src/insights`, code, worker, migrazione, `docs/privacy`, runbook | subito, in parallelo a S0 | due: S1 prima |
| S-C · Pagine | S3 · Statistiche nel pannello | `apps/web` (pagine di `[org]/spazi/[slug]/`, esito del post, rotte), `apps/web/shared/charts/` | dopo S0 approvato e S2 fuso | una |
| S-D · Report e guida | S4 · Report PDF; S5 · MCP, README, landing, sezione della guida | `apps/web/server/routes/stampa/`, `apps/web/server/public-host/share/`, `packages/application/src/sharing/`, `apps/mcp`, `README.md`, `apps/site/app/features.ts`, sezione della guida | dopo S3 e dopo la PR del codice del Task 8 | una |

Il dominio (Task 8 della tappa 12) tocca `docker/`, l'ingresso pubblico (`apps/web/server/public-host/`) e `apps/site`; S-B e S-C no. S-D tocca `public-host/share/` **dopo** la PR del codice del thread F (non dopo il rilascio, che aspetta S-D), e `README.md` e `features.ts` uno alla volta con F (tabella delle sovrapposizioni di `12-produzione.md`); la versione e la guida le fa F con la 0.19.0.

## Task S0 · Tavole

**Obiettivo:** Matteo approva come appaiono le statistiche prima del codice.

**Cosa fa** (Pencil con le istruzioni di `read_skill()`, `03-BRIEF-APP.md`, `DESIGN.md`): scheda **«Statistiche»** del cliente (computer e telefono, chiaro e scuro): periodo (7, 28, 90 giorni, mese, anno, da… a…), filtro per account, numeri principali con la variazione, grafico dei follower, grafico di visualizzazioni e copertura, interazioni per tipo, post migliori con anteprima; le statistiche di un post nella pagina dell'esito; gli stati (dati in arrivo, meno di 100 follower, permesso mancante, modulo spento, nessun post); la finestra «Esporta» (periodo, account, sezioni, commento, PDF o CSV); il **report A4** (copertina con il logo dell'agenzia e del cliente, numeri del periodo, grafici, post migliori, commento dell'agenzia, piè di pagina con il logo di Feedway e la nota sui giorni di Meta se serve); la sezione delle statistiche nel link del cliente e il suo interruttore. Dove stanno oggi i loghi dell'agenzia e del cliente lo dice il codice: se uno manca, la tavola mostra dove si carica. Immagini in `handoff/statistiche/tavole/`.

**Fine:** «ok» di Matteo sulle tavole; scelte di disegno in D-150.

## Task S1 · Lettore Meta e permessi

**Obiettivo:** Feedway legge le statistiche di un account e di un post su Meta vera, sulla versione che usa, e i test le riproducono.

**Cosa fa:**
- Porta `InsightsReader` (`packages/application/src/ports/insights-reader.ts`): `accountDaily(account, fromDay, toDay)`, `accountPeriodTotals(account, from, to)`, `accountFollowers(account)`, `recentMedia(account, since)`, `activeStories(account)`, `mediaInsights(account, media)`; implementazione in `platforms/meta` con le metriche per tipo di post e piattaforma.
- Le letture si usano anche su richiesta («Aggiorna ora», scelta 13), con lo stesso controllo dell'uso.
- Errori di Meta classificati in errori di dominio: permesso mancante, metrica non disponibile, storia scaduta, meno di 5 spettatori (codice 10), sotto i 100 follower, intervallo troppo lungo.
- Permessi facoltativi `META_INSIGHTS_PERMISSIONS` e `hasInsightsPermissions` in `packages/domain/src/platforms/meta/permissions.ts`, controllati in `infrastructure/src/platforms/meta/system-user-connector.ts` come quelli delle copertine; **mai** in `META_REQUIRED_PERMISSIONS`, che bloccherebbe la pubblicazione. Il controllo del passo 4 della prima configurazione li mostra come «servono per le statistiche».
- **Prima chiamata vera** con Matteo sulla `META_GRAPH_VERSION` della VPS (un profilo Instagram del Business, se c'è uno collegato con l'accesso di Instagram, una Pagina, un post, una storia, un reel): nomi delle metriche, lunghezza massima di `since`/`until`, taglio dei giorni, permessi del profilo con l'accesso di Instagram. Risposte registrate e ripulite in `tools/meta-mock`.

**Test:** unitari della traduzione dei nomi e degli errori; integrazione con il finto Graph API su ogni tipo; il controllo dei permessi con e senza i due nuovi (la pubblicazione resta possibile).

**Fine:** risposte vere registrate; nomi, intervallo e taglio dei giorni confermati, o corretti qui e nel piano; permessi nel runbook `meta-collegamento-account.md`.

## Task S2 · Raccolta, tabelle, privacy

**Obiettivo:** Feedway salva ogni giorno i numeri di ogni account e dei suoi post, senza rubare uso alla pubblicazione.

**Cosa fa:**
- Migrazione delle quattro tabelle con RLS e la FK `ON DELETE SET NULL`.
- Lavori: `insights.collect` (05:00 di Roma, lucchetto, scelta 7) e `insights.scan` (ogni 15 minuti, scelta 8), di sistema, che accodano per agenzia e account `insights.account` e `insights.post`; storico al primo giro col tetto e la soglia del 50% (scelta 9); anteprime (scelta 10); modulo spento = niente raccolta.
- Registrazioni: code (Regole), `RUN_AS_SYSTEM_ALLOWED`, `TOGGLEABLE_MODULES`, `mediaKeysInUse`/`orphanCandidate`.
- Un account con il permesso mancante non fa fallire gli altri e lo dice nella pagina; nessun avviso a nessuno per le statistiche che mancano (non è un problema di pubblicazione).
- Privacy e cancellazione (sezione «Tabelle»): registro, informativa, runbook, `erase-social-account.sql`.

**Test:** unitari del calendario delle riletture, delle storie (20 e 23 ore), del tetto e della soglia; integrazione con il finto Graph API: raccolta ripetuta senza doppioni, ultimi 3 giorni riletti e corretti, storia esterna vista da `/stories` e letta prima delle 24 ore, storico distribuito su più notti, lettura ferma con l'uso al 50% mentre la pubblicazione passa, account senza permesso, modulo spento, anteprima salvata e tolta, post di Feedway cancellato (riga che resta con `post_target_id` vuoto), isolamento tra due agenzie (`isolation.int.test.ts`), lavori nella lista dei lavori di sistema, cancellazione di un account che toglie righe e file.

**Fine:** fuso presto (la 0.19.0 lo aspetta); revisione di sicurezza dedicata fatta.

## Task S3 · Statistiche nel pannello

**Obiettivo:** le tavole approvate, con i dati veri.

**Cosa fa:**
- Casi d'uso `getClientInsights(tx, actor, { workspaceId, accountIds?, from, to })` (numeri, serie giornaliere, totali del periodo, confronto col periodo prima, post migliori) e `getPostInsights(tx, actor, { workspaceId, postId })`.
- Rotte (OpenAPI): `apps/web/server/api/v1/orgs/[org]/workspaces/[id]/insights/index.get.ts` e `…/posts/[postId]/insights.get.ts`; 404 con il modulo spento.
- «Aggiorna ora» (scelta 13): `…/workspaces/[id]/insights/refresh.post.ts` e `…/posts/[postId]/insights/refresh.post.ts`, con il limite di 5 minuti salvato nel database (vale anche con più processi web) e la risposta 429 con l'ora in cui si può riprovare; «aggiornato alle…» sulla pagina.
- Pagina `apps/web/app/pages/[org]/spazi/[slug]/statistiche.vue` (voce nel menu del cliente), statistiche nella pagina dell'esito del post, modulo dei grafici `apps/web/shared/charts/`; testi in `it.json`.

**Test:** unitari del dominio (variazioni, periodi, totali non sommabili, post migliori, metriche mancanti) e del modulo dei grafici (SVG atteso, escape delle etichette); integrazione delle rotte, matrice degli accessi e isolamento; «Aggiorna ora» due volte in 5 minuti (429), con l'uso sopra il 50% (nessuna chiamata a Meta), su un post di un altro spazio (404); E2E della pagina con axe; prima e dopo per Matteo.

**Fine:** pagina uguale alle tavole su telefono e computer; nessuna regressione nelle pagine del cliente.

## Task S4 · Report PDF

**Obiettivo:** dal cliente, «Esporta» → periodo, account e sezioni → anteprima → «Scarica PDF» (o CSV), con un risultato che si manda al cliente così com'è; e, se l'interruttore è acceso, le statistiche nel suo link.

**Cosa fa:**
- Rotta `apps/web/server/routes/stampa/[org]/[slug]/report.get.ts` (`?da=AAAA-MM-GG&a=AAAA-MM-GG&account=…&sezioni=…`), resa come la stampa della tappa 10 (HTML senza framework, CSP a hash, stesse intestazioni), con i grafici di `apps/web/shared/charts/`: copertina (logo dell'agenzia e del cliente, periodo), numeri col confronto, grafici, post migliori con le anteprime, commento dell'agenzia, piè di pagina con il logo di Feedway; titolo del documento `Report-<cliente>-<periodo>` per il nome del file; dal telefono la condivisione del PDF.
- CSV: `…/workspaces/[id]/insights/export.csv.get.ts`, un giorno per riga e una colonna per numero, con i nomi in italiano; le celle di testo (nomi, date scritte) che iniziano con `=`, `+`, `-`, `@`, tab o a capo neutralizzate, i numeri (anche negativi) restano numeri; permesso `insights.read`.
- Scelte del report e commento: `…/workspaces/[id]/insights/settings.put.ts` con `insights.report.manage`; interruttore e sezioni del link: `…/workspaces/[id]/insights/link.put.ts` con `share_link.manage`. Gli `account=` del report si filtrano sugli account dello spazio.
- **Link del cliente:** con l'interruttore acceso, la pagina pubblica del link aggiunge gli account e le sezioni scelti per il link, con gli stessi grafici, per i periodi 28 giorni e mese precedente, già salvati: dal link non parte nessuna chiamata a Meta. Spento, nessun numero esce. File: `packages/application/src/sharing/view.ts` (i numeri nella `ClientView`), `public-host/share/handler.ts` e `render.ts`. Le anteprime dei post migliori hanno una via propria nel link, controllata a ogni richiesta come `/f/<mediaId>` (link valido, non revocato, account dello spazio). Tra i post migliori ci possono essere post usciti fuori da Feedway: il cliente li vede, e la tavola di S0 lo mostra. Niente CSV né scelte dal link.
- Anteprime dei post servite dalla rotta stessa, solo per gli account dello spazio.

**Test:** PDF generato da Playwright con sezioni diverse (pagine, testi, immagini presenti, niente pezzi tagliati tra le pagine), axe sull'anteprima, isolamento delle rotte, permesso delle scelte, testo del commento con HTML che resta testo, CSV con le celle di testo neutralizzate e i numeri negativi intatti, link del cliente con l'interruttore spento (nessun numero) e acceso, publisher che non può accenderlo, report interno che non cambia il link, anteprime dietro un link scaduto o revocato (404), `account=` di un altro spazio ignorato.

**Fine:** Matteo apre un report vero di un suo cliente e lo trova da mandare; revisione di sicurezza dedicata fatta.

## Task S5 · MCP, README, landing, sezione della guida

**Cosa fa:**
- **Strumenti MCP** (Matteo, 4/12), tutti nell'ambito `read` che c'è già e con gli stessi permessi del pannello (`insights.read`, spazi visibili, 404 con il modulo spento):
  - `get_insights` (cliente, account facoltativi, periodo libero): numeri, variazione sul periodo prima, serie giornaliere, con l'anteprima in chat come gli altri strumenti;
  - `get_top_posts` (cliente, periodo, ordine per interazioni, visualizzazioni o copertura, quanti);
  - `get_post_insights` (post di Feedway o post esterno dell'account);
  - `refresh_insights` (cliente o post): «Aggiorna ora» con le stesse regole della scelta 13 (5 minuti, 50% dell'uso), che restituisce l'ora in cui si può riprovare;
  - `export_insights` (cliente, periodo, account, sezioni): il CSV nel risultato e il link del pannello al report PDF (si apre con l'accesso di Feedway).
  Ognuno nella batteria di `apps/mcp/src/server.int.test.ts`, nello snapshot `tools-list.json` e nell'isolamento; le istruzioni del server MCP dicono che i numeri sono di Meta e possono arrivare con 48 ore di ritardo.
- `README.md`; in `apps/site/app/features.ts` `reports: true` e il testo delle statistiche; ciò che resta della 1.3 in `docs/dopo-la-1.0.md`.
- **Sezione delle statistiche per la guida della 0.19.0** (in `handoff/statistiche/NOTE-guida.md`, la usa il thread F): token con i permessi nuovi, controllo del passo 4, pagina delle statistiche, numeri da confrontare con l'app di Instagram, «Aggiorna ora», report PDF e CSV, statistiche nel link del cliente. Il rilascio lo fa il thread F con la 0.19.0.

**Test:** integrazione dei cinque strumenti MCP: risultati attesi, utente senza `insights.read`, modulo spento (404), cliente o post di un altro spazio o di un'altra agenzia, `refresh_insights` due volte in 5 minuti (ora in cui si può riprovare) e con l'uso sopra il 50% (nessuna chiamata a Meta), `export_insights` con le celle di testo del CSV neutralizzate; snapshot `tools-list.json`; test `site`.

**Fine:** criteri del piano generale §7 per questa parte; voce D-150 aggiornata; sezione della guida pronta.

## Review Focus

1. **Numeri giusti:** stesso numero nella pagina, nel report e (dove Meta lo mostra) nell'app di Instagram per lo stesso periodo; copertura mai sommata tra giorni o piattaforme; la nota sui giorni di Meta dove serve.
2. **La pubblicazione viene prima:** nessuna lettura delle statistiche con l'uso dell'account sopra il 50%; lo storico non fa aspettare un post.
3. **Meta cambia i nomi:** una metrica sparita non rompe la pagina; la riga dice «non disponibile».
4. **Nessun dato personale:** solo numeri aggregati e anteprime; le anteprime si cancellano con l'account.
5. **Isolamento:** la raccolta per agenzia nel suo ambito; nessuna statistica o anteprima di un'altra agenzia o di un account fuori dallo spazio con un id indovinato.
6. **Telefono:** grafici leggibili a 390 px, numeri non tagliati, report scaricabile da iPhone.
7. **«Aggiorna ora» e MCP:** il limite di 5 minuti sta nel database e vale con più processi; gli strumenti MCP hanno gli stessi permessi e lo stesso isolamento del pannello. `refresh_insights` sta nell'ambito `read` pur consumando uso di Meta e scrivendo nel database (come «Aggiorna ora» con `insights.read`): la revisione di sicurezza lo controlla.

## Fuori da questa parte (restano nella 1.3, §18.5)

Modelli di report salvati con nome e il loro invio automatico, analisi dei concorrenti, orario migliore per pubblicare, dati demografici dei follower (salvo scelta diversa di Matteo), copertura di 90 giorni.
