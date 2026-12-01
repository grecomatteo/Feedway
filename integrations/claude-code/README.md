# Feedway per Claude Code

Il plugin collega Claude Code al server MCP della tua agenzia e aggiunge la skill «Feedway»: come trovare il cliente, caricare le foto di una cartella, preparare il mese e chiedere conferma prima di programmare.

## Installazione

Serve Claude Code 2.1 o successivo e l'indirizzo del server MCP, che trovi nel pannello in **Impostazioni → Agenti dell'agenzia → Collega una chat** (finisce con `/mcp`).

```sh
claude plugin marketplace add grecomatteo/feedway
claude plugin install feedway@feedway --config mcp_url=https://<indirizzo-pubblico>/mcp
```

Il repository è privato: il primo comando usa le credenziali Git del computer. In alternativa, da una copia del repository: `claude plugin marketplace add ./feedway`.

Poi, dentro Claude Code, scrivi `/mcp`, scegli **feedway** e accedi: si apre la pagina di Feedway dove scegli l'agenzia e i permessi.

## Cosa contiene

- `.mcp.json`: il server `feedway` sull'indirizzo che hai dato (`mcp_url`).
- `skills/feedway/SKILL.md`: le regole di lavoro con Feedway.

Per cambiare indirizzo: `claude plugin configure feedway@feedway`. Per togliere il collegamento: in Feedway, **Impostazioni → Agenti dell'agenzia → Revoca**, poi `claude plugin uninstall feedway@feedway`.

La guida completa è in [docs/guide/collega-feedway-a-claude-e-chatgpt.md](../../docs/guide/collega-feedway-a-claude-e-chatgpt.md).
