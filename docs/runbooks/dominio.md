# Feedway sul dominio: tunnel, Access e porta di servizio

Come funziona Feedway sul dominio (ADR 029) e cosa fare quando qualcosa cambia o si rompe. Il passaggio la prima volta è nella guida della 0.19.0; la preparazione dell'account Cloudflare in `PASSI-dominio.md`. Qui `dominio` sta per il nome vero (per esempio `esempio.it`).

I passi segnati **(non verificato)** vengono dalla documentazione di Cloudflare e non sono ancora stati provati: se un menu ha un altro nome, cerca la voce più simile e scrivilo in `docs/decisioni-aperte.md`, D-149.

## Gli ingressi

| Nome | Da dove | Verso | Cosa serve | Chi lo usa |
|---|---|---|---|---|
| `dominio`, `www` (rimanda) | Cloudflare Pages | nessuna VPS | il sito | chiunque |
| `pub.dominio` | tunnel `cloudflared` | `web:3003`, `mcp:3101` | `/share/`, `/carica/`, `/robots.txt`, `/mcp`, l'accesso degli agenti e le foto per Meta (`/m/*.jpg`) | clienti, chat, Meta |
| `app.dominio` | tunnel `cloudflared` + Cloudflare Access | `web:3002` | il pannello | Matteo e i soci |
| `*.ts.net` di Funnel | Tailscale Funnel | `web:3001` | solo `/m/*` e `/robots.txt`: foto e video di riserva | Meta |
| `*.ts.net` del pannello | tailnet | `web:3000` | il pannello senza Access (**porta di servizio**), `/api/v1` con i token `fwp_` | Matteo se Cloudflare è giù, script |

- Le regole del tunnel sono in `docker/cloudflared/config.json`. `install.sh` e `update.sh` scrivono da lì `.state/cloudflared/config.yml` con l'id del tunnel e i nomi presi da `PANEL_URL` e `PUBLIC_URL`, e lo fanno controllare a `cloudflared tunnel ingress validate`. Tutto ciò che non è in elenco risponde 404.
- Il web distingue gli ingressi dalla porta, non dal nome. Sulla porta 3002 controlla il gettone di Access su ogni richiesta: senza gettone valido risponde 403.
- Variabili in `.env` (le scrive `install.sh`): `FEEDWAY_DOMAIN`, `CLOUDFLARED_TUNNEL_ID`, `PANEL_URL=https://app.dominio`, `PANEL_SERVICE_URL` (il `*.ts.net` del pannello), `PUBLIC_URL=https://pub.dominio`, `MEDIA_URL` (il `*.ts.net` di Funnel), `PANEL_ACCESS_TEAM`, `PANEL_ACCESS_AUD`, `REQUIRE_2FA=all`, `TS_PUBLIC_SERVE=serve-media.json`, `COMPOSE_PROFILES=public,tunnel`. Le credenziali del tunnel sono in `secrets/cloudflared_credentials` (mai in `.env`, mai in chat).

## Record DNS attesi

Cloudflare → il dominio → DNS → Record. Devono esserci solo questi (più quelli di Sweego):

| Tipo | Nome | Valore | Proxy |
|---|---|---|---|
| CNAME | `@` e `www` | `feedway.pages.dev` (li crea Pages) | arancione |
| CNAME | `app` e `pub` | `<id-del-tunnel>.cfargotunnel.com` (li crea `cloudflared tunnel route dns`) | arancione |
| MX e TXT SPF | `@` | quelli di Email Routing (un solo record `v=spf1`) | — |
| TXT | `_dmarc` | `v=DMARC1; p=none; rua=mailto:dmarc@dominio` (poi `p=quarantine`) | — |
| CAA | `@` | `0 issue "letsencrypt.org"`, `0 issue "pki.goog"`, `0 issue "ssl.com"`, `0 iodef "mailto:privacy@dominio"` (le autorità che oggi usa Cloudflare per i certificati universali; se ne cambia, Cloudflare aggiunge da sé i record che gli servono). **Niente `issuewild ";"`**: il certificato edge vale per `dominio` e `*.dominio`, e quel record ne bloccherebbe il rinnovo (prova della 0.19.0, 7/12) | — |
| record di Sweego | come li mostra Sweego (DKIM ed eventuale ritorno) | | grigio |

**Nessun record A o AAAA** con l'indirizzo della VPS: la VPS non ha porte aperte, il tunnel parte da lei.

## Impostazioni della zona

- SSL/TLS: **Completo (rigoroso)**, «Usa sempre HTTPS», TLS minimo **1.2**, TLS 1.3 acceso.
- **HSTS dalla zona:** SSL/TLS → Certificati edge → HTTP Strict Transport Security (HSTS): acceso, 12 mesi, `includeSubDomains` sì, **preload no**, «No-Sniff» com'è. Con `includeSubDomains` vale per il dominio e per tutti i sottodomini: va bene, perché la zona ha solo i record della tabella qui sopra. Il web lo manda già sulle sue risposte, ma i percorsi di `pub.dominio` che il tunnel non porta alla VPS (per esempio `/`) hanno il 404 di `cloudflared`, senza intestazioni: senza HSTS della zona SSL Labs dà A invece di A+ (prova della 0.19.0, 7/12).
- **Bot Fight Mode spento** per tutta la zona: sul piano gratuito non si esclude per percorso e sfiderebbe le chat collegate, l'anteprima dei link di Meta e le foto che Meta scarica per pubblicarle.
- **Niente blocchi per Meta su `pub.dominio`:** spenti «Blocca i bot AI» (Sicurezza → Bot), le regole di AI Crawl Control per `meta-externalagent` e `facebookexternalhit`, e «Protezione hotlink» (Scrape Shield). Fermerebbero Meta mentre scarica una foto: il post uscirebbe comunque, da Funnel, ma la riserva resterebbe sola. **(non verificato: i nomi dei menu)**
- **Cache spenta sul tunnel:** Regole → Regole di cache → Crea: se il nome host è `app.dominio` o `pub.dominio`, «Ignora la cache». **(non verificato: i nomi dei menu)**
- **Limite per indirizzo** su `pub.dominio`: Sicurezza → WAF → Regole di limitazione della frequenza → Crea: se il nome host è `pub.dominio`, al massimo 100 richieste ogni 10 secondi per IP, azione «Blocca» per 10 secondi (il piano gratuito ha una regola sola e periodi fissi; il modulo del sito ha già la sua, se le regole gratuite non bastano per tutte e due tieni quella di `pub.dominio`, il web ha comunque i suoi limiti per indirizzo). **(non verificato: quante regole dà il piano gratuito)**

## Creare il tunnel (una volta, sulla VPS)

```bash
cd /opt/feedway
docker run --rm -it -v "$PWD/.state/cloudflared-login:/home/nonroot/.cloudflared" \
  cloudflare/cloudflared:2026.12.0 tunnel login          # apre un link: scegli il dominio
docker run --rm -v "$PWD/.state/cloudflared-login:/home/nonroot/.cloudflared" \
  cloudflare/cloudflared:2026.12.0 tunnel create feedway  # scrive <id>.json
docker run --rm -v "$PWD/.state/cloudflared-login:/home/nonroot/.cloudflared" \
  cloudflare/cloudflared:2026.12.0 tunnel route dns feedway app.dominio
docker run --rm -v "$PWD/.state/cloudflared-login:/home/nonroot/.cloudflared" \
  cloudflare/cloudflared:2026.12.0 tunnel route dns feedway pub.dominio
sudo ./scripts/install.sh   # alla domanda sul dominio: il dominio, il file <id>.json, team e AUD
rm -rf .state/cloudflared-login   # cert.pem dà il permesso di creare tunnel: non serve tenerlo
```

Se `docker run` non scrive nella cartella, creala prima con `mkdir -p .state/cloudflared-login && sudo chown 65532 .state/cloudflared-login`. `install.sh` copia le credenziali in `secrets/cloudflared_credentials` (dell'utente 65532, solo lettura) e avvia `cloudflared`; il file `<id>.json` di partenza si cancella dopo.

## Controlli

```bash
./scripts/compose.sh ps cloudflared                       # running
./scripts/compose.sh logs --since 10m cloudflared | grep -i "registered tunnel connection"   # 4 righe
./scripts/compose.sh logs --since 10m web | grep -E "panel tunnel listening|public host listening"
curl -s -o /dev/null -w '%{http_code}\n' https://pub.dominio/accedi       # 404
curl -s -o /dev/null -w '%{http_code}\n' https://pub.dominio/robots.txt   # 200
curl -s -o /dev/null -w '%{http_code}\n' https://pub.dominio/m/$(printf 'a%.0s' $(seq 32)).mp4   # 404: i video mai da qui
curl -s -o /dev/null -w '%{http_code}\n' -I https://app.dominio/           # 302 verso Access
```

**I log di `cloudflared` sono riservati:** quando una richiesta non riesce (per esempio il web che si riavvia) possono contenere l'indirizzo intero, con il token di `/m/`, `/share/` o `/carica/`. Non incollarli in chat o in un ticket.

Dalla VPS, il pannello dal tunnel senza gettone deve rispondere 403:

```bash
./scripts/compose.sh exec -T web node -e "fetch('http://127.0.0.1:3002/').then(r=>console.log(r.status))"   # 403
```

## Aggiungere o togliere un socio

- **Aggiungere:** Zero Trust → Accesso → Applicazioni → `Feedway pannello` → criterio `Persone di Feedway` → aggiungi la sua email. Poi l'invito dal pannello di Feedway (Impostazioni → Persone). Al primo accesso fa password, secondo fattore e, se vuole, la passkey.
- **Togliere:** prima in Feedway (Impostazioni → Persone → Sospendi o Togli: chiude le sue sessioni e i suoi agenti), poi togli l'email dal criterio di Access e **revoca le sue sessioni di Access** (Zero Trust → Utenti → la persona → Revoca sessioni), altrimenti Access la fa passare fino alla fine del mese. **(non verificato: il nome del menu)**

## Cambiare le credenziali del tunnel

Se il file delle credenziali è uscito dalla VPS, o per una rotazione:

1. Crea un tunnel nuovo come in «Creare il tunnel» (nome diverso, per esempio `feedway-2`), con `tunnel route dns --overwrite-dns` per `app.dominio` e `pub.dominio`.
2. `sudo ./scripts/install.sh`, alla domanda sulle credenziali il file nuovo: scrive `CLOUDFLARED_TUNNEL_ID` e il segreto, rifà la configurazione e ricrea il container di `cloudflared`.
3. Cancella il tunnel vecchio: `tunnel delete <nome-vecchio>` (con il `cert.pem` del login) o da Zero Trust → Reti → Tunnel.

## Cloudflare giù

- Fermi: il sito, `pub.dominio` (link dei clienti, link di caricamento, chat) e `app.dominio`.
- Funzionano: la pubblicazione dei post (i video li manda il worker, con Funnel di riserva; le foto non trovate su `pub.dominio` le riprova subito da Funnel), il worker, i backup.
- Si entra dalla **porta di servizio**: con Tailscale acceso, `https://<nome-del-pannello>.<tailnet>.ts.net`, con password e secondo fattore (le passkey valgono solo su `app.dominio`).
- Quando Cloudflare torna, `cloudflared` si ricollega da solo; controlla con i comandi di «Controlli».

## Access scaduto e «Condividi verso Feedway»

La sessione di Access dura un mese. Se scade, la condivisione dal telefono verso Feedway (la PWA) arriva alla pagina di Access invece che al pannello e il file si perde. Si apre l'app di Feedway, si rifà l'accesso di Access (un clic con Google) e si ricondivide.

## Tornare a Funnel (senza dominio)

`sudo ./scripts/install.sh` e alla domanda sul dominio scrivi `-`: toglie le variabili del dominio, ferma `cloudflared`, rimette Funnel su tutti i percorsi pubblici (`serve.json`) e il pannello sulla tailnet. Poi:

- i link mandati sul dominio non funzionano più: si rimandano;
- le chat collegate si ricollegano (l'emittente torna `<PUBLIC_URL>/api/auth`, runbook [agenti-mcp](agenti-mcp.md));
- le passkey fatte su `app.dominio` non valgono sulla tailnet: si entra con password e secondo fattore e si rifanno;
- `REQUIRE_2FA` resta `all` finché non lo cambi in `.env`.
