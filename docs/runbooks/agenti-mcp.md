# Runbook · Feedway dalle chat: servizio `mcp` e accesso degli agenti

Dalla 0.16.0 (tappa 10) Claude, ChatGPT, Claude Code e gli script parlano con Feedway. Questa pagina dice cosa gira sulla VPS, come si controlla e cosa fare quando qualcosa non va. La guida per chi usa le chat è [`docs/guide/collega-feedway-a-claude-e-chatgpt.md`](../guide/collega-feedway-a-claude-e-chatgpt.md); le scelte sono in [agenti e MCP](../superpowers/specs/2026-11-25-agenti-mcp.md) e nelle ADR 025–027.

## Cosa gira

| Pezzo | Dove | Cosa fa |
|---|---|---|
| Servizio `mcp` | container `mcp`, porta 3100, reti `internal` e `agents` | Il server MCP (`/mcp`) e i metadati della risorsa (`/.well-known/oauth-protected-resource[/mcp]`). Controlla il token a ogni chiamata leggendo le tabelle (ADR 027): una revoca vale dalla chiamata dopo. Non ha uscita su Internet e, dalla 0.17.0, non riceve la chiave di cifratura (solo `database_url`). |
| Server di autorizzazione | dentro `web`, porta 3001 (solo host pubblico) | `/api/auth/oauth2/{authorize,token,register,revoke}` e `/.well-known/oauth-authorization-server[/api/auth]`. Niente introspezione e niente `client_credentials` su Internet. |
| Pagina del consenso | pannello, `/agenti/collega` | Dove la persona accede e sceglie agenzia e permessi. È dietro Tailscale: chi collega una chat deve avere Tailscale acceso **in quel momento**. |
| Token personali e API REST | pannello, `/api/v1` | Per script e n8n. Solo dalla tailnet; da fuori (Make nel cloud) si usa `/mcp` con lo stesso token. |

Funnel (`docker/tailscale-public/serve.json`) manda `/mcp` e `/.well-known/oauth-protected-resource` a `mcp:3100`; `/api/auth/oauth2/` e `/.well-known/oauth-authorization-server` a `web:3001`. Gli altri percorsi pubblici sono in [media](media.md), «Cos'è».

**Con il dominio** (ADR 029, runbook [dominio](dominio.md)) le chat arrivano da `pub.dominio` attraverso il tunnel di Cloudflare: `docker/cloudflared/config.json` manda `/mcp` e `/.well-known/oauth-protected-resource…` a `mcp:3101`, i percorsi OAuth a `web:3003`. Funnel (`serve-media.json`) serve solo `/m/*`. La pagina del consenso è su `app.dominio`, dietro Access: chi collega una chat passa da Access e dall'accesso di Feedway, senza Tailscale.

Senza `PUBLIC_URL` il servizio `mcp` resta acceso per il controllo di salute ma risponde 503 a tutto, e il pannello dice «Manca l'indirizzo pubblico».

## Controlli

Dalla VPS:

```bash
./scripts/compose.sh ps mcp                     # healthy
./scripts/compose.sh logs --since 10m mcp | tail -20
```

Da un computer qualsiasi, anche senza Tailscale (`P` è il tuo `PUBLIC_URL`):

```bash
P=https://<nome>.ts.net
curl -s $P/.well-known/oauth-protected-resource/mcp; echo                       # 200, "resource":"<P>/mcp"
curl -s $P/.well-known/oauth-authorization-server/api/auth | head -c 300; echo  # 200, issuer <P>/api/auth
curl -s -o /dev/null -w '%{http_code}\n' -X POST -H 'content-type: application/json' -d '{}' $P/mcp  # 401
curl -s -o /dev/null -w '%{http_code}\n' -X POST $P/api/auth/oauth2/introspect                     # 405 (o 404): non risponde, va bene
curl -s -o /dev/null -w '%{http_code}\n' $P/accedi                                                  # 404: il pannello non è pubblico
```

Se i metadati o `/mcp` non rispondono, il problema è quasi sempre Funnel: `./scripts/compose.sh restart tailscale-public` rilegge `serve.json`; lo stato si vede con `docker exec feedway-tailscale-public-1 tailscale serve status --json`.

I log non contengono mai token: `./scripts/compose.sh logs --since 1h mcp | grep -c 'Bearer\|access_token'` deve dare 0.

## L'indirizzo di chi chiama

I limiti contro gli abusi contano per indirizzo IP: password del link del cliente (30 tentativi ogni 15 minuti), `/carica` (120 `PUT` e 300 aperture ogni 10 minuti), token sbagliati su `/mcp` (20 al minuto), endpoint OAuth. L'indirizzo viene dall'ultimo `X-Forwarded-For` che mette Funnel; con il dominio, sulle porte del tunnel, da `CF-Connecting-IP` che mette Cloudflare (le porte del tunnel le raggiunge solo `cloudflared`).

Per controllare che arrivi davvero:

```bash
./scripts/compose.sh exec -T postgres psql -U postgres -d app -c \
  "select client_name, last_ip, last_used_at from agent_connections order by last_used_at desc nulls last limit 5"
```

`last_ip` deve essere un indirizzo pubblico (il tuo, o quelli dei server di Anthropic e OpenAI). Provato nella prova della 0.16.0: Funnel passa l'indirizzo vero, anche IPv6. Un `100.x` è normale per un computer con Tailscale acceso (Claude Code sul PC raggiunge il nodo dentro la tailnet, senza passare da Funnel): con Tailscale spento lo stesso computer compare con il suo IP pubblico. Se invece vedi solo `172.x` o niente per tutte le chat, Funnel non passa l'indirizzo: tutti i visitatori contano come uno, e una persona che sbaglia 30 password blocca le password di tutti i link per 15 minuti. In quel caso si toglie il limite per indirizzo e si tengono quelli per link e per collegamento (revisione della tappa 10, punto 3, opzione b).

## Cambiare `PUBLIC_URL`

**Attenzione:** l'emittente dei token è `<PUBLIC_URL>/api/auth` (con il dominio `https://pub.dominio/api/auth`) e la risorsa è `<PUBLIC_URL>/mcp`. Se cambi `PUBLIC_URL` (un altro nome del nodo Funnel, poi il dominio), tutti i token esistenti non valgono più: **ogni chat collegata va ricollegata** e ogni comando `claude mcp add` va rifatto con l'indirizzo nuovo. I token personali (`fwp_…`) restano validi, ma gli script vanno puntati all'indirizzo nuovo. Prima di cambiarlo avvisa chi usa le chat.

## Spegnere gli agenti

- **Una persona:** Impostazioni → I miei agenti → Scollega o Revoca.
- **Un'agenzia:** l'Owner, in Impostazioni → Agenti dell'agenzia → Regole dell'agenzia, spegne gli agenti: tutti i collegamenti si chiudono subito.
- **Tutto il server, in fretta:** non togliere `PUBLIC_URL`, che serve anche a Meta per scaricare i file e ai link dei clienti. Togli invece da `docker/tailscale-public/serve.json` le voci `/mcp`, `/.well-known/oauth-protected-resource`, `/api/auth/oauth2/` e `/.well-known/oauth-authorization-server` e riavvia il nodo (`./scripts/compose.sh restart tailscale-public`): le chat non arrivano più a Feedway, il resto funziona. Per riaccendere, e prima di ogni `./scripts/update.sh` (che rifiuta file del repository cambiati), rimetti il file com'era con `git checkout docker/tailscale-public/serve.json` e riavvia il nodo.
- **Tutto il server, con il dominio:** togli da `.state/cloudflared/config.yml` (scritto da `install.sh` e `update.sh` dal modello `docker/cloudflared/config.json`) le regole con `^/mcp$`, `oauth-protected-resource`, `^/api/auth/oauth2/` e `oauth-authorization-server` e riavvia il tunnel (`./scripts/compose.sh restart cloudflared`): quei percorsi cadono nella regola finale e rispondono 404. Per riaccendere riesegui `./scripts/update.sh`, che riscrive il file dal modello.

Cambio password, «Esci da tutti i dispositivi», persona sospesa e permesso massimo abbassato chiudono da soli i collegamenti di chi è coinvolto.

## Nomi riservati delle agenzie

Le pagine del pannello e dell'app sul telefono usano questi primi pezzi dell'indirizzo, che un'agenzia non può più avere come nome: `agenti`, `share`, `condividi`, `installa`, `brand`, `fonts`, `stampa` (dalla 0.16.0). Un'agenzia creata prima con uno di questi nomi va rinominata:

```bash
./scripts/compose.sh exec -T postgres psql -U postgres -d app -c \
  "select id, name, slug from organizations where slug in ('agenti','share','condividi','installa','brand','fonts','stampa')"
```

Deve rispondere `(0 rows)`.
