# ADR 027 · `apps/mcp` controlla i token degli agenti leggendo le tabelle del plugin OAuth

| | |
|---|---|
| **Stato** | Accettata (Matteo, 2026-12-01: scelte tecniche delegate, confermate alla chiusura della tappa 10) |
| **Data** | 2026-11-30 |
| **Specifica** | [Agenti e MCP](../superpowers/specs/2026-11-25-agenti-mcp.md) §4.6 punto 3, §5.1; piano 10 Task M3 |
| **Completa** | [ADR 026](026-server-di-autorizzazione-agenti.md) (il client di introspezione lasciato al task M3) |

## Contesto
Il server MCP (`apps/mcp`) deve controllare il token a **ogni** chiamata: una revoca nel pannello vale dalla chiamata dopo, senza cache. La specifica lasciava al task M3 due strade: l'introspezione RFC 7662 sul web (`/api/auth/oauth2/introspect`) con un client di servizio riservato, oppure una lettura stretta delle tabelle del plugin.

L'introspezione avrebbe chiesto:
- un client `client_credentials` creato all'avvio e il suo segreto da far arrivare ad `apps/mcp` (un segreto in più da generare, ruotare e tenere fuori dai log), oppure il segreto di Better Auth anche nel contenitore MCP, che oggi solo il web conosce;
- un passaggio HTTP verso il web a ogni chiamata, con il web che diventa una dipendenza di disponibilità del server MCP e il limite di frequenza dell'introspezione da tarare.

## Decisione
**`apps/mcp` legge il token dalle tabelle del plugin, nel suo processo, con le stesse regole dell'introspezione** (`packages/infrastructure/src/auth/agent-tokens.ts`, `createAgentTokenVerifier`):

- calcola l'hash del token come lo salva il plugin (`storeTokens: 'hashed'`: SHA-256, base64url senza riempimento) e cerca la riga in `oauth_access_tokens`;
- il token vale solo se: non è scaduto né revocato, il client esiste e non è disattivato, la sessione a cui è legato (se c'è) non è scaduta, l'indirizzo `<PUBLIC_URL>/mcp` è tra i suoi `resources`, e persona e agenzia (`reference_id`) ci sono. È la stessa sequenza di `validateOpaqueAccessToken` del plugin;
- un token di rinnovo usato come token di accesso non esiste in quella tabella, quindi non vale;
- il risultato è solo `{ userId, organizationId, clientId, scopes, expiresAt }`. L'autorizzazione vera arriva dopo, dalla riga di `agent_connections` (ADR 026, Conseguenze).

La lettura sta in `infrastructure/src/auth/`, l'unico posto dove le regole dell'architettura ammettono le tabelle di Better Auth. Il ruolo del database è quello di sempre (`app_runtime`): le tabelle del plugin sono fuori da RLS come quelle delle sessioni.

## Come resta allineata alla libreria
`pnpm test:auth-contract` (`packages/infrastructure/src/auth/agents.int.test.ts`) confronta, per ogni token dei test OAuth, la risposta dell'introspezione del plugin con quella di `createAgentTokenVerifier`: attivo o no, agenzia, persona, client, ambiti, scadenza. Ci sono anche le prove che il lettore rifiuta un token per un'altra risorsa, un token di rinnovo, un token revocato o scaduto. Un aggiornamento di Better Auth che cambia come salva o controlla i token fa fallire la CI prima di arrivare in produzione.

## Alternative scartate
- **Introspezione con un client di servizio:** per i motivi del Contesto. Resta possibile senza toccare il resto: `AgentTokenVerifier` è una porta, e un'implementazione via HTTP la sostituirebbe.
- **Funzione `SECURITY DEFINER`:** avrebbe senso con un ruolo del database separato per l'identità, che oggi non c'è. Aggiungerebbe una migrazione da tenere allineata a mano allo schema del plugin, senza togliere il bisogno del test di contratto.
- **JWT firmati verificati in locale:** ADR 026 ha scelto token opachi proprio per avere la revoca immediata senza chiavi da ruotare.

## Conseguenze
- Il contenitore `mcp` ha solo `database_url` e la chiave di cifratura; non vede il segreto di Better Auth. Sta solo su reti interne (`internal` e `agents`, quest'ultima condivisa con il nodo pubblico), quindi non esce su internet: la prova della pila lo controlla.
- Una query indicizzata (sull'unicità di `token`) per chiamata, nella stessa connessione del resto: niente HTTP in più.
- Chi aggiorna `better-auth` o `@better-auth/oauth-provider` deve far girare `pnpm test:auth-contract`; la CI lo fa già.
