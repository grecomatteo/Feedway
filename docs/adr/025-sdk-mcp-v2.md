# ADR 025 · Server MCP con l'SDK ufficiale v2

| | |
|---|---|
| **Stato** | Accettata (Matteo, 2026-12-01: scelte tecniche delegate, confermate alla chiusura della tappa 10) |
| **Data** | 2026-11-30 |
| **Specifica** | [Agenti e MCP](../superpowers/specs/2026-11-25-agenti-mcp.md) §4.1, §4.6, §5; D-132 |

## Contesto
Feedway si usa anche dalle chat (Claude, ChatGPT, altri agenti) con un server MCP remoto, `apps/mcp` (D-132, task M3 del piano della tappa 10). Il protocollo cambia in fretta: la versione stabile è la 2026-07-28, con il trasporto HTTP senza stato, l'autorizzazione OAuth 2.1 (risorsa protetta, RFC 9728) e risultati strutturati. Scrivere il protocollo a mano vorrebbe dire seguirne ogni revisione.

## Decisione
**SDK ufficiale TypeScript di MCP, linea v2**: `@modelcontextprotocol/server` in `apps/mcp` e `@modelcontextprotocol/client` solo nei test di integrazione, alla stessa versione fissata (2.4.0 o successiva della linea 2, provata nel task F0).

- Si usa `createMcpHandler` senza stato: un server per richiesta, nessuna sessione in memoria, così `apps/mcp` si riavvia o si replica senza perdere nulla.
- Il controllo del token è nostro (introspezione verso il server di autorizzazione dell'[ADR 026](026-server-di-autorizzazione-agenti.md)), passato all'SDK come verificatore di `requireBearerAuth`, con `expectedResource` uguale a `<PUBLIC_URL>/mcp`.
- Non si usa il vecchio pacchetto `@modelcontextprotocol/sdk` (linea 1.x).

## Alternative scartate
- **`@modelcontextprotocol/sdk` 1.x**: ancora diffuso, ma è la linea vecchia; la 2026-07-28 arriva prima e meglio nella v2.
- **Protocollo scritto da noi** sopra il listener Node: meno dipendenze, ma JSON-RPC, negoziazione delle versioni, risposta 401 con `WWW-Authenticate` e metadati RFC 9728 andrebbero scritti e tenuti al passo a mano.
- **Framework di terzi** (FastMCP e simili): un livello in più sopra l'SDK ufficiale, senza vantaggi per un server senza stato.

## Conseguenze
- Due dipendenze nuove, aggiornate insieme da Renovate; a ogni aggiornamento passano i test di integrazione di `apps/mcp` con il client ufficiale.
- Il server segue il protocollo senza codice nostro; le estensioni (MCP Apps, Tasks) si accendono solo dove i client le supportano.
- Prova fatta nel task F0 con Claude Code vero; ChatGPT e Claude web restano **non verificati** fino al task M3 sulla VPS.
