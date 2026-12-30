# Decisioni architetturali (ADR)

Ogni decisione importante ha una scheda: contesto, decisione, alternative scartate, conseguenze. Una decisione non si modifica: se cambia, una nuova ADR la sostituisce e la vecchia passa a "Sostituita da ADR NNN". Se cambiano solo alcuni punti, la vecchia resta valida e passa a "In parte modificata da ADR NNN", e la nuova elenca i punti modificati. Modello: [000-modello.md](000-modello.md).

| ADR | Decisione | Stato |
|---|---|---|
| [001](001-monolite-modulare.md) | Monolite modulare: web + worker | Accettata (Matteo, 2026-10-15) |
| [002](002-coda-su-postgres.md) | Coda di lavori su Postgres (pg-boss) | Accettata (Matteo, 2026-10-15) |
| [003](003-programmazione-gestita-dalla-piattaforma.md) | Programmazione gestita dalla piattaforma anche per Facebook | Accettata (Matteo, 2026-10-15) |
| [004](004-autorizzazione-e-rls.md) | Autorizzazione nell'applicazione più Row Level Security | Accettata (Matteo, 2026-10-15) |
| [005](005-host-pubblico-separato.md) | Host pubblico separato dal pannello | Accettata (Matteo, 2026-10-15) |
| [006](006-api-first.md) | API-first: ogni funzione è un caso d'uso esposto da /api/v1 | Accettata (Matteo, 2026-10-15) |
| [007](007-segreti-cifrati-nel-database.md) | Segreti delle integrazioni cifrati nel database | Accettata (Matteo, 2026-10-15) |
| [008](008-upload-a-pezzi.md) | Upload a pezzi da 20 MB | Accettata (Matteo, 2026-10-15); completata da ADR 021 |
| [009](009-organizzazioni-in-un-solo-database.md) | Più organizzazioni in un solo database | Accettata (Matteo, 2026-10-15) |
| [010](010-versioni-runtime.md) | Versioni di base: Node 24, Nuxt 4, TypeScript 6.0 | Accettata (Matteo, 2026-10-15) |
| [011](011-identificativi-neutri.md) | Identificativi tecnici neutri | Accettata (Matteo, 2026-10-15) |
| [012](012-better-auth.md) | Accesso e account con Better Auth | Accettata (Matteo, 2026-10-15) |
| [013](013-sito-pubblico-statico.md) | Sito pubblico statico separato dal pannello | Accettata (Matteo, 2026-10-15); in parte modificata da ADR 016 |
| [014](014-worker-impacchettato-con-esbuild.md) | Worker e migrazione impacchettati con esbuild | Accettata (Matteo, 2026-10-17) |
| [015](015-collegamenti-account-multipli.md) | Collegamenti account multipli (login Facebook, login Instagram, utente di sistema) | Accettata (Matteo, 2026-10-16); un punto sostituito da ADR 022 |
| [016](016-modulo-richiesta-demo.md) | Modulo "Richiedi una demo" sul sito pubblico (modifica due punti di ADR 013) | Accettata (Matteo, 2026-10-29) |
| [017](017-invio-email-via-smtp.md) | Invio email via SMTP della piattaforma (anticipato dalla tappa 3; modifica un punto di ADR 007) | Proposta |
| [018](018-niente-filtro-xss-sugli-input.md) | Niente filtro anti-XSS sugli input: la difesa sta in uscita | Accettata (Matteo, 2026-10-30) |
| [019](019-modulo-piattaforma.md) | Confini del modulo piattaforma: `accounts` generico e `platforms/meta` | Accettata (Matteo, 2026-11-03) |
| [020](020-accesso-unificato-meta.md) | Accesso unificato di Meta al posto dei login Facebook e Instagram (modifica alcuni punti di ADR 015 e 019) | Proposta |
| [021](021-storage-a-oggetti-e-caricamento-a-pezzi.md) | Storage a oggetti (client S3) e caricamento a pezzi: protocollo, pezzi sul disco del web, conversioni a turno tra le agenzie (completa ADR 008) | Accettata (Matteo, 2026-11-13) |
| [022](022-app-meta-in-live.md) | App Meta in Live con accesso standard; l'accesso avanzato prima del primo cliente vero (sostituisce un punto di ADR 015) | Proposta |
| [023](023-animazioni-della-landing.md) | Animazioni della landing con GSAP e three.js, impacchettate nel sito e caricate solo sulla pagina iniziale | Accettata |
| [024](024-pagina-del-cliente-sull-ingresso-pubblico.md) | La pagina del cliente scritta dal server sull'ingresso pubblico, con file, loghi e password sotto il token del link | Accettata (Matteo, 2026-12-01) |
| [025](025-sdk-mcp-v2.md) | Server MCP con l'SDK ufficiale v2 (`@modelcontextprotocol/server`) | Accettata (Matteo, 2026-12-01) |
| [026](026-server-di-autorizzazione-agenti.md) | Server di autorizzazione degli agenti con i plugin OAuth 2.1 Provider e CIMD di Better Auth (aggiorna ADR 012) | Accettata (Matteo, 2026-12-01) |
| [027](027-token-degli-agenti-letti-da-apps-mcp.md) | `apps/mcp` controlla i token degli agenti leggendo le tabelle del plugin OAuth, senza client di servizio (completa ADR 026) | Accettata (Matteo, 2026-12-01) |
| [028](028-backup-come-comando-dell-immagine.md) | Il backup come comando `backup` dell'immagine dell'app, con `pg_dump` come `postgres`, prova di ripristino e allarme dal web | Accettata |
| [029](029-dominio.md) | Feedway sul dominio: tunnel di Cloudflare per sito, pagine pubbliche e pannello con Access, ingressi per porta, video per Meta su Funnel e foto dal tunnel | Accettata (Matteo, 2026-12-04) |
| [030](030-video-mandati-a-meta.md) | I video si mandano a Meta dal worker, l'indirizzo pubblico resta di riserva (completa ADR 029) | Accettata |
