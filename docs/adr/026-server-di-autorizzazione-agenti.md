# ADR 026 · Server di autorizzazione degli agenti con i plugin di Better Auth

| | |
|---|---|
| **Stato** | Accettata (Matteo, 2026-12-01: scelte tecniche delegate, confermate alla chiusura della tappa 10) |
| **Data** | 2026-11-30 |
| **Specifica** | [Agenti e MCP](../superpowers/specs/2026-11-25-agenti-mcp.md) §4.6, §7, §8; D-132 punto 2; ex D-141 |
| **Modifica** | [ADR 012](012-better-auth.md) (plugin attivi) |

## Contesto
Un agente (Claude, ChatGPT, Claude Code) entra in Feedway con OAuth 2.1: registra il client, apre il browser per il consenso, riceve token legati al server MCP. Servono metadati RFC 8414, PKCE S256, `resource` (RFC 8707), `iss` nel ritorno (RFC 9207), CIMD e la registrazione dinamica (RFC 7591), introspezione (RFC 7662), revoca, rinnovo ruotato con la revoca della famiglia al riuso. Matteo ha deciso il 30/11 (D-132) di usare i plugin di Better Auth, provati nel task F0.

## Decisione
**`@better-auth/oauth-provider` e `@better-auth/cimd`**, alla stessa versione di `better-auth` (1.7.28), in una **seconda istanza di Better Auth** solo per gli agenti (`packages/infrastructure/src/auth/oauth-server.ts`):

- **Dove risponde:** solo sull'ingresso pubblico (`PUBLIC_URL`, ADR 005): `/api/auth/oauth2/{authorize,token,register,revoke}` e i metadati in `/.well-known/oauth-authorization-server[/api/auth]`. L'introspezione non è servita né annunciata nei metadati, perché `apps/mcp` legge i token dalle tabelle (ADR 027), e i token si danno solo con `authorization_code` e `refresh_token`, mai con `client_credentials` (revisione di fine tappa, punto 5). Nient'altro di Better Auth risponde lì; il pannello non serve questi percorsi. Senza `PUBLIC_URL` il server è spento e il pannello lo dice.
- **Il consenso è nel pannello:** `/oauth2/authorize` manda il browser a `/agenti/collega` sul pannello (dietro Tailscale), dove la persona, con la sua sessione di sempre, sceglie l'agenzia e i permessi. La seconda istanza condivide database, segreto e tabelle delle sessioni, ma non mette mai cookie sull'indirizzo pubblico.
- **Agenzia nel token:** l'agenzia scelta è il `referenceId` del consenso ed è il claim `org` del token.
- **Token opachi** salvati come hash (`storeTokens: 'hashed'`): accesso 1 ora, rinnovo 30 giorni ruotato; nessuna chiave JWT da ruotare.
- **Registrazione:** CIMD preferito (Claude Code); la registrazione dinamica resta, con un controllo nostro davanti che ammette solo `redirect_uri` di client noti o su `localhost`. Limiti di frequenza per percorso.
- **Collegamenti nostri:** la tabella `agent_connections` (migrazione 0037, con RLS) tiene chi ha collegato cosa, in quale agenzia e con quali ambiti; la revoca chiude insieme collegamento, consenso, token e codici in sospeso, e scrive nel registro attività.
- **Revoche automatiche:** cambio password, «Esci da tutti i dispositivi», blocco di sicurezza, persona sospesa o eliminata, agenti spenti dall'Owner, permesso massimo abbassato.

## Scelte confermate da Matteo (30/11/2026, ex D-141)
1. Una seconda istanza di Better Auth solo per gli agenti, sull'ingresso pubblico.
2. Agenti accesi di base in ogni agenzia; l'interruttore è nelle regole dell'Owner (`settings.agents`), non tra i moduli facoltativi. Ogni collegamento chiede il consenso di una persona.
3. Permesso massimo di base: programmare. «Pubblicare subito» va permesso dall'Owner e poi spuntato da chi collega.
4. Owner e Admin vedono e scollegano i collegamenti di tutti in «Agenti collegati»; ognuno vede i suoi in «I miei agenti».
5. Conferma dell'identità al consenso se la sessione ha più di 10 minuti e non c'è una conferma recente; per le regole dell'agenzia sempre.
6. Persona sospesa: i collegamenti si chiudono subito dopo la sospensione, in una transazione a parte.
7. Agenzia e permessi su una sola pagina di consenso (l'agenzia saltata se è una), non una pagina «Scegli l'agenzia» prima come nella prova F0.

## Alternative scartate
- **`oidc-provider` di panva:** completo e maturo, ma un secondo sistema di sessioni e utenti da tenere allineato con Better Auth.
- **Servizio esterno** (WorkOS, Cloudflare Access): dati e accesso fuori da Feedway, costi, e il consenso con l'agenzia andrebbe comunque scritto da noi.
- **Plugin nella stessa istanza del pannello:** più semplice, ma le rotte OAuth starebbero anche dietro Tailscale e i metadati avrebbero l'indirizzo del pannello come `issuer`. Due istanze tengono separati i due indirizzi.

## Conseguenze
- `pnpm test:auth-contract` comprende i test OAuth su Postgres (`packages/infrastructure/src/auth/agents.int.test.ts`): un aggiornamento di Better Auth che cambia PKCE, riuso dei codici, rotazione, `iss`, CIMD o revoche fa fallire la CI.
- Comportamenti della libreria da sapere: `/oauth2/authorize` risponde JSON a una richiesta con `Sec-Fetch-Mode: cors`, quindi l'ingresso pubblico toglie quell'intestazione e risponde sempre con un reindirizzamento; lo scambio del codice vuole che la sessione del pannello esista ancora, quindi chiudere le sessioni annulla anche i codici in sospeso.
- `apps/mcp` autorizza ogni chiamata dalla riga di `agent_connections` (persona, agenzia, client, ambiti), non solo dal claim `org` e dagli ambiti del token: un collegamento chiuso o ridotto vale subito.
- I consensi di una stessa sessione passano uno alla volta, perché l'agenzia viaggia sulla riga della sessione che il plugin rilegge. L'attesa è nel processo del web, che è uno solo: con più processi web servirà un lock in Postgres preso prima della transazione del caso d'uso.
- Come `apps/mcp` controlla i token l'ha deciso il task M3: li legge dalle tabelle del plugin, senza client di servizio ([ADR 027](027-token-degli-agenti-letti-da-apps-mcp.md)).
- ChatGPT e Claude web: **non verificati** finché `apps/mcp` non è sulla VPS (task M3).
