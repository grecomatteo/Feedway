# Piano generale di sviluppo (versione 1.0)

> **For agentic workers:** questo è il piano quadro. Ogni tappa ha il proprio piano eseguibile (`2026-10-15-NN-*.md`); per eseguirne uno usa superpowers:executing-plans, con le regole di `AGENTS.md` che prevalgono sulla skill: un solo agente per task, una PR per task, stop sulle differenze tra specifica, piano e codice, agente revisore separato per ogni PR. I passi usano le caselle (`- [ ]`).

**Obiettivo:** portare la piattaforma dalla specifica v9 alla versione 1.0 in uso quotidiano, in 12 tappe installabili e provabili sulla VPS.

**Architettura:** monolite modulare TypeScript (pannello Nuxt + worker Node) su PostgreSQL con coda pg-boss, a livelli `domain → application → infrastructure/apps` verificati in CI. Ogni tappa aggiunge casi d'uso, tabelle e schermate sopra le interfacce delle tappe precedenti.

**Stack:** Node 24 LTS, TypeScript 6.0, Nuxt 4 + Nuxt UI 4, PostgreSQL 18, Drizzle, pg-boss 12, Zod 4, Vitest, Testcontainers, Playwright, pnpm + Turborepo, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-10-15-feedway-design.md` (v9, con la predisposizione multi-agenzia di §6.5 e l'account personale con Better Auth di §10.5 e §15.1). Il piano argomenta dalla specifica: chi esegue legge entrambe.

---

## 1. Come sono organizzati i piani

| File | Contenuto | Stato |
|---|---|---|
| `00-piano-generale.md` | Questo documento: ordine, confini e interfacce tra tappe, regole comuni | Pronto |
| `01-fondamenta.md` | Tappa 1, eseguibile | Pronto |
| `02-identita.md` | Tappa 2, eseguibile | Pronto |
| `03-meta.md` | Tappa 3, formato leggero | Pronto (approvato da Matteo il 2026-11-03) |
| `04-media.md` | Tappa 4, formato leggero | Approvato da Matteo il 2026-11-13 |
| `05-regole.md` | Tappa 5, formato leggero, task più grandi (Matteo, 17/11) | Approvato da Matteo il 2026-11-17 |
| `06-post.md` | Tappa 6, formato leggero, task raggruppati in cinque thread (Matteo, 18/11) | Da approvare da Matteo |
| `07-pubblicazione.md` | Tappa 7, formato leggero, task raggruppati in otto thread più la revisione (il Task 10 sulle cartelle aggiunto il 2026-11-20) | Scritto il 2026-11-20, da approvare da Matteo (si parte dal Task 1 e dal dominio) |
| `08-notifiche.md` | Tappa 8, formato leggero, dodici task in otto thread più la revisione | Approvato da Matteo il 2026-11-23 |
| `09-pianificazione.md` | Tappa 9, formato leggero, quindici task in dieci thread più la revisione | Approvato da Matteo il 2026-11-24 |
| `10-condivisione.md` | Tappa 10, formato leggero, undici task in otto thread più la revisione | Approvato da Matteo il 2026-11-30 (scelte di D-136) |
| `11-operazioni.md` | Tappa 11, formato leggero, undici task in sei thread più la revisione | Approvato da Matteo il 2026-12-01 (scelte di D-148) |
| `12-produzione.md` | Tappa 12, formato leggero, otto task in sei thread (il Task 8, dominio, aggiunto il 2026-12-03) più la prova reale, la revisione e la 1.0 | Scritto il 2026-12-03, da approvare da Matteo (scelte di D-149) |
| `12b-statistiche.md` | Statistiche e report per account e cliente, prima della prova reale e della 1.0 (richiesta di Matteo, 3/12), sei task in quattro thread | Scritto il 2026-12-03, da approvare da Matteo (D-150) |

**Perché le tappe 3–12 non sono già dettagliate.** Un piano eseguibile fissa nomi di file, firme e test. Dalla tappa 3 queste scelte dipendono da cose che ancora non esistono: il codice reale delle tappe 1–2, le risposte vere di Meta (registrate nel primo contatto, tappa 3) e il prototipo grafico approvato. Scriverle oggi vorrebbe dire riscriverle. Questo documento fissa invece **ciò che non cambierà**: contenuto, confini, interfacce e criteri di fine di ogni tappa.

**Formato dei piani dalla tappa 3** (deciso con Matteo il 2026-11-02). I piani delle tappe 1–2 contengono il codice dei task, che poi viene riscritto e corretto nelle PR: lo stesso lavoro fatto due volte. Dalla tappa 3 un piano contiene, per ogni task: obiettivo e requisiti (RF, sezioni della specifica), file e moduli toccati, firme pubbliche (porte, casi d'uso, rotte), tabelle e migrazioni, **elenco dei test** con lo scenario in una riga e il livello (vedi `docs/convenzioni.md` §Test), criteri di fine. Il codice si scrive solo nella PR. Un frammento di codice nel piano resta ammesso solo per un'interfaccia tra moduli o un punto delicato (per esempio una query con lock). Il piano della tappa N+1 si scrive mentre si chiude la tappa N, non tutti insieme.

## 2. Aggiornamenti rispetto alla specifica

Scelte prese preparando il piano, già riportate nella specifica v9 (§6.3 ADR 010–011, §7.4, §13, §15.6, §16.2, §16.7, §19) e approvate con essa il 2026-10-15.

| # | Specifica v7 | Piano | Motivo |
|---|---|---|---|
| A1 | Nuxt 3 | **Nuxt 4** (4.6) e Nuxt UI 4 | Nuxt 3 non riceve più aggiornamenti di sicurezza. Stesso framework, struttura `app/` |
| A2 | Node 22 | **Node 24 LTS** | Node 22 esce dal supporto ad aprile 2027, Node 24 è supportato fino ad aprile 2028 |
| A3 | TypeScript strict | **TypeScript 6.0** fissato | TypeScript 7 (nuovo compilatore) non è ancora garantito con `vue-tsc`; Renovate proporrà il passaggio quando lo sarà |
| A4 | Ruoli DB `openmeta_owner` / `openmeta_app` | `app_migrator` / `app_runtime`, database `app`, pacchetti `@app/*` | Il nome non era ancora scelto (poi Feedway): gli identificativi tecnici restano neutri, il nome visibile sta in una sola costante (§3) |
| A5 | Battito del worker "in dashboard" | Tabella `system_heartbeats` (tappa 8) | Serve un posto dove il worker scrive e il web legge; `settings` è per la configurazione |

La predisposizione multi-agenzia (organizzazioni, isolamento con RLS, chiavi per organizzazione) è già nella specifica e non è un aggiornamento da approvare a parte.

## 3. Nome

La piattaforma si chiama **Feedway** (scelto da Matteo il 2026-10-15), repository `github.com/grecomatteo/Feedway`.
- Il nome visibile (titolo, email, bot, link cliente) viene da **una sola costante** `PRODUCT_NAME` in `packages/config/src/product.ts`, `"Feedway"`;
- nessun identificativo tecnico contiene il nome (pacchetti `@app/*`, ruoli DB, cookie, nomi dei container `app-*`), come deciso nell'ADR 011;
- l'immagine Docker è `ghcr.io/grecomatteo/feedway` (GHCR vuole nomi in minuscolo).

Se un giorno il nome cambiasse: si modifica `PRODUCT_NAME`, si cambiano i file del brand in `apps/web/public/brand/` (il brand della piattaforma resta nel repository, piano 10 P8), si aggiornano logo e testi in `apps/site`, si rinomina il repository. Nessuna migrazione.

## 4. Regole comuni a tutte le tappe

Ogni piano di tappa le include implicitamente.

- **Flusso di lavoro** (`docs/flusso-git.md`, scelto da Matteo il 2026-10-15): un ramo corto e una **PR piccola per task** (`<tipo>/<tappa>-<argomento>`), titolo in Conventional Commits, CI verde e revisione automatica, squash merge su `main`; a fine tappa Matteo prova e fonde la PR di rilascio di release-please (dalla tappa 4 una minor per tappa: tappa 4 → `0.10.0`, tappa 12 → `1.0.0`; `docs/flusso-git.md` §6); sulla VPS `./scripts/update.sh vX.Y.Z`. Ogni tappa è una milestone GitHub.
- **TDD:** per dominio e casi d'uso il test si scrive prima del codice e si vede fallire.
- **Livelli:** `domain` non importa nulla di esterno; `application` dipende solo da interfacce (porte); rotte API e gestori dei lavori sono sottili (validano, chiamano un caso d'uso, traducono). dependency-cruiser blocca la CI se un confine è violato.
- **Moduli (§7.3):** ogni area funzionale è un modulo con la stessa forma in `domain`, `application`, `infrastructure/db`, `contracts`, rotte e pagine; un modulo usa solo le proprie tabelle e parla con gli altri tramite le loro funzioni pubbliche (`application/<modulo>/index.ts`) o gli eventi; permessi, tipi di notifica, voci di menu, voci del calendario, sezioni del riepilogo e strumenti MCP si registrano dal modulo stesso. La tappa 2 fissa i permessi del nucleo come unione chiusa (`Permission`) e la sua tabella di prova copia solo le righe del nucleo di §10.2; un modulo successivo aggiunge i propri permessi estendendo l'interfaccia `ModulePermissions` (declaration merging di TypeScript) e le proprie righe della matrice, con i propri test. La ricetta sta in `docs/moduli.md` (scritta nella tappa 2).
- **Autorizzazione:** ogni caso d'uso chiama `can()` prima di agire; ogni elenco è filtrato sugli spazi visibili nel repository; una risorsa non visibile restituisce 404, non 403.
- **Errori:** errori di dominio tipizzati (`DomainError` con `code`), tradotti in HTTP in un solo punto.
- **Tempo:** date salvate in UTC (`timestamptz`); fuso di riferimento `Europe/Rome`; nessun `new Date()` nei casi d'uso: si usa la porta `Clock`.
- **ID:** UUID v7 generati dall'applicazione tramite la porta `IdGenerator`.
- **Segreti:** mai nei log, mai al browser, mai nel repository. Token Meta reali mai in chat né nei test.
- **Meta:** nessun test automatico contro account reali; si usa il finto Graph API (`tools/meta-mock`). Il primo contatto reale è manuale, con Matteo, sugli account di prova.
- **Interfaccia:** testi in italiano nei file di traduzione (`@nuxtjs/i18n`), mai scritti nei componenti; ogni schermata ha stato vuoto, caricamento, errore e successo; WCAG 2.2 AA verificato con axe in Playwright; viste telefono e computer, tema chiaro e scuro.
- **Versioni:** dipendenze fissate nel lockfile, `--frozen-lockfile` in CI, immagini Docker fissate per digest, Renovate per gli aggiornamenti.
- **Isolamento tra agenzie (§6.5):** ogni tabella con dati di un'organizzazione ha `organization_id` e RLS; ogni caso d'uso lavora dentro `uow.run({ organizationId, userId })`; ogni lavoro su dati di un'organizzazione porta `organizationId` nei dati e il gestore apre la transazione con quell'ambito; i lavori di un singolo utente (email di sicurezza, esportazione dei dati) portano `userId` e usano `uow.run({ userId })`; i lavori di sistema (riconciliatore, pulizia, battito, bot Telegram, avvio dei riepiloghi e delle sincronizzazioni) sono dichiarati tali nel registro delle code e usano `runAsSystem`; `runAsSystem` solo nei moduli autorizzati dalla regola ESLint; ogni nuova rotta di organizzazione entra automaticamente nella batteria di test di isolamento; chiavi di archiviazione dei file con prefisso `org/<id>/`.
- **Scalabilità (§6.4):** nessuno stato condiviso nella memoria dei processi (sessioni, limiti, cache vanno nel database); ogni query su dati di un'organizzazione filtra per `organization_id` e, dove serve, `workspace_id`, con un indice che inizia con uno dei due; i processi che devono girare una volta sola usano un lock consultivo di Postgres; i file passano solo da `Storage`.

## 5. Le tappe

Per ogni tappa: cosa costruisce, cosa introduce che le tappe successive useranno, cosa prova Matteo alla fine, cosa serve da lui.

### Tappa 1 · Fondamenta (piano `01-fondamenta.md`)
- **Costruisce:** monorepo, confini verificati, configurazione validata, log con oscuramento, database con ruoli separati e migrazioni, coda, worker e web avviabili, salute `/api/health` e `/api/ready`, design system con tema chiaro/scuro/automatico, immagine Docker irrobustita, `install.sh` e `update.sh` (con la coppia di chiavi `age` per i backup cifrati), CI completa.
- **Introduce:** porte `Clock`, `IdGenerator`, `Logger`, `JobQueue`; `loadConfig()`; `createDb()`; `runMigrations()`; helper di test `startTestDatabase()`; token del design system.
- **Matteo prova:** installa sulla VPS con un comando, apre il pannello via Tailscale, cambia tema, lancia `update.sh` e `update.sh --rollback`.
- **Serve da Matteo:** link del repository, chiave di autenticazione Tailscale, ispirazioni grafiche per il prototipo.
- **In parallelo:** progetto grafico in Pencil e prototipo cliccabile delle schermate principali (§14.1) appena arrivano ispirazioni e branding. Non blocca le tappe 1–5; va approvato prima della tappa 6.

### Tappa 2 · Identità, organizzazioni e permessi (piano `02-identita.md`)
- **Costruisce:** organizzazioni con isolamento a doppia barriera (RLS), amministratore della piattaforma con comandi `cli`, primo account con la prima agenzia, Better Auth (accesso con passkey o password, sessioni, 2FA con codici di recupero, reset, cambio email), account personale (soprannome, foto profilo, dispositivi collegati), privacy ("Scarica i miei dati", "Elimina il mio account", conservazione automatica, informativa), inviti, disattivazione, ruoli nell'agenzia e negli spazi, limiti per agenzia, spazi di lavoro e membri, riconferma per azioni delicate, registro attività, selettore dell'agenzia, selettore del contesto ("Tutti i clienti" o un cliente, specifica §14.6), barra in basso del telefono con il + al centro (§11.11; le voci compaiono man mano che i moduli le registrano), schermate relative. RF-04, RF-10–RF-15, RNF-14, CS5, CS11.
- **Introduce:** `can()`/`canPlatform()` e i permessi, `OrgActor`, `UnitOfWork` con ambito e `runAsSystem`, `KeyRing` (chiavi per organizzazione), `Auth` (adattatore di Better Auth), `PasswordHasher` (argon2id, usato da Better Auth), `Storage` su disco (per le foto profilo; la tappa 4 aggiunge i media e la prova su Garage), `Mailer` (email accodate; partono quando la tappa 3 configura l'SMTP), `AuditLog`, repository, middleware di sessione, CSRF e contesto dell'agenzia, mappatura errori → HTTP, OpenAPI `/api/v1`, batteria di test di isolamento tra agenzie.
- **Matteo prova:** crea il suo account con la sua agenzia, attiva la 2FA, invita un collaboratore come Publisher in uno spazio e verifica che non veda gli altri spazi; crea da comando una seconda agenzia di prova e verifica che i dati non si mescolino.

### Tappa 3 · Meta
- **Costruisce:** collegamenti account multipli (utente di sistema in 5 passi e accesso unificato di Meta con Facebook o Instagram, ADR 015 e 020, specifica §8.0), integrazione Meta cifrata dell'agenzia (Telegram e sorveglianza esterna passano alla tappa 8, decisione di Matteo del 2026-11-02; l'email della piattaforma è già nella tappa 2, ADR 017), "Aggiungi account", sincronizzazione, salute e quota, promemoria, assegnazione account agli spazi, **profili** (account IG + Pagina FB collegata da Meta, specifica §3) e il loro livello nel selettore del contesto, con l'estensione dei test di Task 23 della tappa 2 a `?profilo=` (account invisibile o fuori dallo spazio: stesso ritorno a "Tutti i clienti"). RF-02, RF-03, RF-05, RF-20, RF-21.
- **Introduce:** righe dell'agenzia in `IntegrationStore` (segreti cifrati con `KeyRing.forOrganization`), porta `PlatformConnector` e modulo `platforms/meta` (ADR 019) con il client della Graph API (live/mock/dry-run, `appsecret_proof`, classificazione errori, lettura dei limiti d'uso; il rallentamento si applica dalla tappa 7), `tools/meta-mock`, `JobQueue.schedule`, tabelle `account_connections`, `social_accounts` (unico per organizzazione), `workspace_accounts`, `connection_attempts`; limite `social_accounts`. Piano: `03-meta.md`.
- **Matteo prova:** crea l'app Meta (fatto il 2026-11-03), collega dal pannello con l'accesso unificato, entrando con Facebook (Pagina più IG) e con Instagram (solo IG), e verifica la scadenza reale dei token; l'utente di sistema con token incollato **nel pannello** resta il percorso principale. Le risposte reali di Meta vengono registrate (senza token) e diventano le risposte del finto Graph API.
- **Serve da Matteo:** app Meta con i ruoli del team (tester anche per Instagram), un account IG con Pagina FB e uno solo IG professionale, di prova; l'utente di sistema nel Business Manager di Trendy, che è il percorso principale.

### Tappa 4 · Media
- **Scalabilità:** la batteria di test di `Storage` gira anche contro Garage (S3 compatibile; MinIO Community non è più distribuito), così il passaggio a uno storage a oggetti (R2) sarà un cambio di configurazione.
- **Costruisce:** caricamento con "Scegli file", trascinamento e incolla (specifica §11.1), upload a pezzi da 20 MB con ripresa e barre di avanzamento per file e complessive (§14.2), analisi (ffprobe/sharp), correzioni automatiche, varianti per piattaforma, **copia di anteprima** dei video in MP4 H.264 720p creata per prima (specifica §11.1 punto 7: l'HEVC dell'iPhone non si vede in Chrome e Firefox), host pubblico separato (`/m/*`, solo JPEG e MP4, token non elencabili), libreria con cartelle e tag. RF-30, RF-31, RF-45. In apertura, le correzioni della prova della tappa 3: una sola schermata «Impostazioni» (account e agenzia), logo dell'agenzia, foto dei clienti copiate nello storage (la CSP torna stretta), «un cliente = un profilo» all'importazione, navigazione riordinata e home del cliente (D-5, D-6, D-7).
- **Introduce:** `Storage`, `MediaProbe`, `MediaTransformer`, separazione degli host nel web, lavoro `media.process`, tabelle `media`, `media_variants`, `library_*`, `upload_sessions`, `branding` (solo `logo_key`; la tappa 10 la completa), `social_accounts.avatar_key`; limite `storage_bytes` e limite di conversioni contemporanee per organizzazione (§6.5, equità tra agenzie).
- **Matteo prova:** carica da telefono un HEIC, un `.mov` HEVC e un video lungo su rete instabile, e li rivede nel pannello da Chrome; il file da `PUBLIC_URL/m/...` si apre da internet, il pannello no.
- **Serve da Matteo:** Tailscale Funnel attivo sulla VPS.

### Tappa 5 · Regole (piano `05-regole.md`)
- **Costruisce:** tutti i controlli di §9.1–9.2 come funzioni pure, valutati sul testo che ogni destinazione pubblica (comune o della sua piattaforma) con i limiti della sua piattaforma, con livelli blocco/avviso/correzione e riepilogo per destinazione. RF-32, RF-33, CS2.
- **Introduce:** `evaluatePost(draft, context): RuleReport`, usata identica da pannello, API e worker.
- **Matteo prova:** legge la tabella dei casi di test (generata dai test) e conferma che i messaggi sono chiari.

### Tappa 6 · Post
- **Costruisce:** pagina Nuovo post che parte dal contesto attivo, scelta "Dove pubblicare" per profili con ogni account deselezionabile (specifica §11.2), anteprima stile Meta con zone sicure su cui si possono trascinare i file, ordine del carosello trascinando (con alternativa a pulsanti), video riproducibili nell'editor, **copertina del reel** da fotogramma o da immagine caricata o trascinata (§11.2), bozze con salvataggio automatico, modifica e annullamento con blocco ottimistico, modelli, etichette, note, gruppi di account, reel nel feed, **caption per piattaforma** (specifica §11.2). RF-32 (caption), RF-34–RF-38, RF-44.
- **Introduce:** `PostRepository`; funzioni pubbliche del modulo `posts` in `application/posts/index.ts` che il modulo `plan` userà nella tappa 9 (la firma si fissa qui): `createDraft(tx, actor, input)` dentro la transazione del chiamante e `getStatuses(tx, postIds[])` in blocco, per non fare una query per scheda; colonna `workspaces.default_post_time` (orario predefinito del cliente, specifica §11.2); tabelle `posts` (con `caption_by_platform`), `post_media` (con la copertina), `post_targets` (solo stati `draft`/`scheduled`/`cancelled`), `labels`, `post_notes`, `caption_templates`, `account_groups`; limite `posts_per_day`; fuso predefinito dell'organizzazione per i nuovi post.
- **Prerequisito:** prototipo approvato.

### Tappa 7 · Pubblicazione
- **Costruisce:** macchina a stati completa, preparazione 15 minuti prima, pubblicazione IG e FB per tutti i tipi, tentativi, esito incerto e ricerca del post, riconciliatore ogni minuto, verifica a 3/10/30 minuti, "Riprova" senza doppioni, pausa se l'autore ha perso i permessi o se l'organizzazione è sospesa (in quel caso nessuna notifica verso i suoi canali). RF-50, RF-51, RF-52, CS1, CS3, CS4.
- **Introduce:** `PlatformPublisher` (implementata da `platforms/meta`, ADR 019), lavori `target.*` (con `organizationId` nei dati) e `scheduler.reconcile` (uno dei moduli di sistema, l'unico che legge le destinazioni di tutte le agenzie), limite di lavori pesanti contemporanei per organizzazione, tabelle `target_attempts` e `outbox_events` (gli eventi si scrivono da qui, le notifiche li leggeranno nella tappa 8).
- **Matteo prova:** con il finto Graph API, riavvia il worker a metà pubblicazione e controlla che non nascano doppioni; poi la prima pubblicazione reale, insieme, su ogni tipo.

### Tappa 8 · Notifiche (piano `08-notifiche.md`)
- **Scalabilità:** bot Telegram, battito e riconciliatore girano con lock consultivo: con più worker uno solo è attivo.
- **Dalla tappa 3** (decisione di Matteo, 2026-11-02): integrazione Telegram dell'agenzia con valore predefinito della piattaforma, e sorveglianza esterna nella sezione **Piattaforma → Integrazioni**.
- **Costruisce:** dispatcher dall'outbox, centro notifiche, Telegram (collegamento per utente, comandi `/oggi`, `/problemi`, `/stop`), email con modelli, preferenze, ore di silenzio, raggruppamento, riepilogo delle 8:00 con **sezioni registrabili dai moduli** (la prima esterna sarà quella del piano editoriale), battito del worker con avviso dal web, sorveglianza esterna. RF-60, RF-61, RF-62.
- **Introduce:** `NotificationChannel`, tabelle `notifications`, `notification_deliveries`, `notification_prefs`, `telegram_links`, `system_heartbeats`.
- **Serve da Matteo:** bot Telegram, SMTP, account healthchecks.io.

### Tappa 9 · Pianificazione (piano `09-pianificazione.md`)
- **Costruisce:** calendario mese (predefinita), settimana (dettagliata) ed elenco (predefinita da telefono), libreria apribile con un pulsante, filtri e contesto nell'indirizzo, trascinamento, griglia Instagram riordinabile, fasce orarie e "prossima fascia libera", programmazione in blocco da file, CSV/Excel e duplicazione, **piano editoriale** (specifica §11.12); bozze da eliminare anche più insieme, con gli «Eliminati» che si svuotano da soli (D-124), e l'invito in collaborazione su Instagram (D-125). RF-40, RF-41, RF-42, RF-43, RF-46.
- **Introduce:** tabelle `time_slots`, `bulk_imports`, `plan_items`; lavori `bulk.import` e `plan.due_scan` (al posto di un `plan.due_soon` per contenuto, piano 09 P3), `posts.drafts_cleanup` e `posts.collaborators_refresh`; colonne `posts.trashed_at`, `posts.trashed_by`, `posts.instagram_collaborators`, `post_targets.collaborators`, `workspaces.draft_retention_days` (piano 09 P8 e P9); **registro delle voci del calendario** dei moduli (§7.3), costruito insieme al calendario e usato per primo dal piano.
- **Ordine dentro la tappa** (perché il piano non rompa il calendario): prima il calendario con il registro delle voci e i filtri nell'indirizzo, poi il piano in sette PR piccole:
  1. dominio `plan` con le sei regole di §11.12, la funzione dell'istante di riferimento e lo stato calcolato con `Clock` (test prima del codice, compresi 2026-10-25 02:30, ora doppia, e 2027-03-28 02:30, ora inesistente);
  2. tabella `plan_items` con RLS, indice `(organization_id, workspace_id, local_date)`, repository, voce nella batteria di isolamento;
  3. casi d'uso e API `/api/v1/orgs/[org]/plan` con `plan.view`, `plan.edit` e `plan.prepare` (registrati dal modulo) e OpenAPI;
  4. "Prepara": caso d'uso del piano che crea la bozza con `createDraft(tx, …)` e salva il collegamento nella stessa transazione (chiave esterna `ON DELETE SET NULL (post_id)`); stato "preparato / annullato" letto dal post; regola di dependency-cruiser: `posts` non importa `plan`;
  5. nel calendario il "+" su ogni giorno che apre Nuovo post su quel giorno (specifica §11.4); sezione **Piano editoriale** (voce di menu, calendario del mese da riempire, finestra di scelta del cliente da "Tutti i clienti") e nel calendario principale schede tratteggiate con il selettore "Post · Piano · Entrambi" nell'indirizzo; telefono, tastiera, axe;
  6. editor: precompilazione e avviso sul tipo;
  7. notifica "da preparare entro domani" e sezione nel riepilogo, con la scansione di sistema `plan.due_scan` che legge ogni agenzia nel suo ambito (piano 09 P3).
  La stampa del Piano editoriale (schede piene) arriva nella tappa 10 con il foglio di stile di stampa del calendario cliente.
- **Matteo prova:** pianifica un mese per un cliente, prepara due contenuti dall'editor, ne annulla uno e lo vede tornare "Da preparare".

### Tappa 10 · Condivisione e brand
- **Anticipato (D-119, Matteo, 23/11):** il sito pubblico (`apps/site`) con la landing rivista, l'informativa privacy e la pagina della cancellazione dei dati si fa prima, in un thread a parte; qui resta ciò che quel thread non fa.
  Fatto nel thread del sito (PR `feat/10-sito-pubblico`): `apps/site` con la landing rivista (9 sezioni, solo le funzioni che ci sono, il resto in «In arrivo»), `/privacy`, `/cancellazione-dati`, il modulo «Richiedi una demo» con la funzione di Cloudflare, il controllo `site` nella CI e `site-deploy.yml`, la guida `docs/runbooks/sito-pubblico.md`. Restano qui: anteprime per PR, tema scuro, testi in `apps/site/i18n/`, note legali con la partita IVA, dati strutturati, Web Analytics se si vuole, e ciò che resta aperto in D-122.
- **Costruisce:** link cliente di sola visione (password, scadenza, revoca, conteggio) con mesi completi in scorrimento, loghi di Feedway, cliente e agenzia, contenuti in preparazione (campi esposti dichiarati uno per uno, con un test che la nota interna non esca mai) e **"Stampa o salva PDF"** con il foglio di stile di stampa (A4 orizzontale, un mese per pagina, solo da oggi in poi; prova automatica con il PDF generato da Playwright) (specifica §11.10), stesso foglio di stampa per il Piano editoriale con schede piene (§11.12), logo e colore nel pannello, email, bot e link cliente, PWA con Web Share Target su Android, sito pubblico statico (`apps/site`, specifica §14.5, ADR 013) con la landing del brief 04, "Richiedi una demo" (modulo con invio via email, ADR 016: funzione server, segreti Cloudflare, test) e "Accedi", pagine legali, SEO e pubblicazione su Cloudflare Pages. RF-63, RF-71–73, CS6.
- **Introduce:** tabelle `share_links`, completamento di `branding` (colore e piè delle email, per organizzazione; il brand della piattaforma per la pagina di accesso resta nei file del repository e il colore dell'agenzia non entra nel pannello, piano 10 P7 e P8); `apps/site` con regola di dependency-cruiser (importa solo `packages/ui` e `PRODUCT_NAME`), controllo obbligatorio `site` e workflow `site-deploy.yml`.
- **Prerequisito:** branding e progetto in Pencil del sito approvati.

### Tappa 11 · Operazioni
- **Prova di carico** di §6.4 con i suoi obiettivi, nella CI settimanale.
- **Costruisce:** pulizia notturna dei media, backup notturno con rotazione e copia della libreria, `restore-check.sh` e runbook, dashboard completa (spazio disco compreso), conservazione dei file per organizzazione, revisione di sicurezza e accessibilità su tutto. RNF-01…RNF-13, CS9.
- **Serve da Matteo:** cartella di backup inclusa nel suo rclone.

### Tappa 12 · Messa in produzione
- **Costruisce:** nessuna funzione nuova. Prova reale completa insieme (tutti i tipi, tutti i criteri §2.3), correzioni, collegamento degli account veri.
- **Fine della 1.0:** tutti i criteri CS1–CS11 verificati e annotati nella PR finale.

## 6. Interfacce tra le tappe

Le porte vivono in `packages/application/src/ports/`. Una tappa può aggiungerne, mai cambiarne la firma senza aggiornare chi la usa nella stessa PR.

| Porta | Tappa | Firma essenziale |
|---|---|---|
| `Clock` | 1 | `now(): Date` |
| `IdGenerator` | 1 | `newId(): string` (UUID v7) |
| `Logger` | 1 | `debug/info/warn/error(obj, msg?)`, `child(bindings): Logger` |
| `JobQueue` / `JobScheduler` | 1, 2 | `send(name, data, opts?)`, `work(name, handler, opts?)`, `stop()`; `JobScheduler.schedule(name, cron, data, { tz })` dalla tappa 2 (Task 29), separata perché la usa solo il worker: la usano `identity.retention` (03:30) e `accounts.daily` (04:00, tappa 3), ora di Roma |
| `UnitOfWork` | 2 | `run<T>(scope: { organizationId, userId } \| { userId }, fn)`, `runAsSystem<T>(reason, fn)`; dalla tappa 3 anche `{ organizationId, userId: null }` per i lavori di un'agenzia, che non agiscono per una persona |
| `AuditLog` | 2 | dentro la transazione: `tx.audit.record(entry: AuditEntry): Promise<void>` |
| `PasswordHasher` | 2 | `hash(plain)`, `verify(hash, plain)` |
| `KeyRing` / `SecretBox` | 2 | `platform()`, `forOrganization(tx, orgId)`; `seal(plain, aad)`, `open(sealed, aad)` |
| `RateLimiter` | 2 | `hit(key, limit, windowMs)`, più registrazione e azzeramento dei tentativi falliti (piano 02, Task 7) |
| `Auth` | 2 | adattatore di Better Auth: sessione della richiesta, account da invito, revoca delle sessioni, link di reset, verifica della riconferma; nessun altro modulo importa Better Auth |
| `IntegrationStore` | 2 (piattaforma), 3 (agenzia) | `getPlatform/replacePlatform/platformCredentials(tx, kind, …)`; `get/replace/credentials(tx, organizationId, kind, …)` dalla tappa 3; ricaduta sulla piattaforma per Telegram dalla tappa 8 |
| `PlatformConnector` | 3 | per tipo di collegamento: `verifyApp`, `loadAppCredentials`, `startLogin`, `completeLogin`, `connectWithToken`, `listAccounts`, `refresh`, `checkHealth` (ADR 019); il client della Graph API resta nell'infrastruttura di `platforms/meta` |
| `Storage` | 2 (disco), 4 (media, Garage) | `put`, `get`, `delete` dalla tappa 2; `getRange` dalla tappa 4 (nessun `publicUrl`: l'host `/m/*` serve i file per token); chiavi `org/<id>/…` e `users/<id>/…` |
| `Mailer` | 2 (in memoria, file, "non configurato", SMTP della piattaforma: ADR 017) | `isConfigured()`, `send(message)` |
| `AvatarProcessor` / `ZipWriter` | 2 | foto profilo (sharp, libheif-js) ed esportazione dei dati (fflate) |
| `MediaProbe` / `MediaTransformer` | 4 | analisi e conversioni |
| `PlatformPublisher` | 7 | passi `prepare`/`publish`/`verify` per piattaforma e tipo, implementata da `platforms/meta` (ADR 019); firma fissata nel Task 4 della tappa 7 in `application/src/ports/platform-publisher.ts` (D-105) |
| `NotificationChannel` | 8 | `deliver(notification, recipient)` |
| Sezioni del riepilogo | 8 | registro dei moduli: `section(tx, recipient, day)` dentro `uow.run({ organizationId, userId })` |
| Voci del calendario | 9 | registro dei moduli: `entries(tx, { workspaceIds, from, to })` |
| Funzioni pubbliche di `posts` | 6 | `createDraft(tx, actor, input)`, `getStatuses(tx, organizationId, postIds[])` |

Le tabelle seguono la tappa che le introduce (§5); nessuna tappa crea tabelle "per dopo", tranne `api_tokens` (tappa 2), predisposta dalla specifica per MCP.

## 7. Criteri di fine di ogni tappa

1. Tutti i task del piano completati, con test scritti prima del codice.
2. CI verde: tipi, lint, confini, unit, integrazione, E2E, accessibilità, sicurezza, immagine, prova di installazione.
3. Ogni PR rivista prima del merge; revisione complessiva della tappa prima della PR di rilascio.
4. Note di rilascio con "cosa provare" per Matteo.
5. Installata sulla VPS con `update.sh` e provata da Matteo.
6. Il piano della tappa successiva è scritto sul codice reale e approvato.

## 8. Punti d'attenzione trasversali

I casi che la specifica implica e che è più facile trascurare. Ogni piano di tappa li riprende nella propria sezione Review Focus.

1. **Riavvii a metà** (container, VPS, rete): nessun post perso o doppio; ogni lavoro rilegge lo stato dal database.
2. **Ora legale**: un post alle 02:30 del giorno del cambio d'ora, una fascia oraria ripetuta, la verifica che attraversa il cambio.
3. **Permessi che cambiano nel tempo**: un utente declassato o disattivato con post programmati, una sessione aperta durante il cambio di ruolo.
4. **Telefono**: rete che cade durante l'upload, scheda sospesa da iPhone, schermo stretto, HEIC.
5. **Reinstallazione e aggiornamento**: rilanciare `install.sh` su un'installazione esistente non deve rigenerare chiavi né password; un aggiornamento con migrazione fallita lascia attiva la versione precedente.
6. **Isolamento tra agenzie in ogni nuova funzione**: ogni tappa aggiunge le sue rotte e i suoi lavori alla batteria di test di isolamento; un lavoro su dati di un'organizzazione senza `organizationId` è un errore di tipo, e un lavoro di sistema non dichiarato nel registro delle code non può usare `runAsSystem`.
7. **Backup e Row Level Security**: con `FORCE ROW LEVEL SECURITY` (tappa 2) `pg_dump` come `app_migrator` fallisce ("query would be affected by row-level security policy"). I backup della tappa 11 usano il superutente `postgres` (il segreto `postgres_password` esiste già) e il ripristino si prova con una copia vera; non si toglie `FORCE` per far funzionare il backup.
8. **Piattaforme come moduli** (specifica §18.6): dalla tappa 3 il codice dei social è diviso per piattaforma (collegamento, regole, pubblicazione, anteprima) e Meta è la prima. Prima di scrivere il piano della tappa 3 serve una ADR sui confini del modulo; nessun modulo fuori da quello della piattaforma deve dipendere da Meta.
