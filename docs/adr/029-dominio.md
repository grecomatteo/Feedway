# ADR 029 · Feedway sul dominio: tunnel di Cloudflare, Access davanti al pannello, `/m/*` su Funnel

| | |
|---|---|
| **Stato** | Accettata (Matteo, 2026-12-04); **aggiornata il 2026-12-29**: foto e copertine per Meta anche da `pub.dominio` («Aggiornamento del 29/12») |
| **Data** | 2026-12-04 |
| **Specifica** | §16.1 (fase «Con dominio»), §16.2, §21; piano 12 P4 e Task 8; D-149 punti 1, 6 e 13 |

## Contesto
Fino alla 0.18.0 tutto ciò che una persona vede di Feedway sta su nomi `*.ts.net`: il pannello dentro la tailnet, le pagine dei clienti, i link di caricamento, `/mcp` e i file per Meta su Tailscale Funnel. Matteo ha deciso (3/12 e 4/12) di passare a un dominio suo prima della 1.0, «in maniera perfetta e sicura»: sito su `dominio`, pagine pubbliche su `pub.dominio`, pannello su `app.dominio` raggiungibile da internet con due accessi (Cloudflare Access con Google e l'accesso di Feedway con il secondo fattore), nessuna porta aperta sulla VPS.

## Decisione

### Ingressi
Ogni ingresso ha la **sua porta**: il web e `mcp` distinguono da dove arriva una richiesta dalla porta del socket (`localPort`), mai dall'intestazione `Host`, che chiunque scrive.

| Nome | Da dove | Verso (porta) | Cosa serve | Chi lo usa |
|---|---|---|---|---|
| `dominio`, `www` (rimanda) | Cloudflare Pages | nessuna VPS | il sito | chiunque |
| `pub.dominio` | tunnel `cloudflared` | `web:3003` | `/share/`, `/carica/`, `/robots.txt`, percorsi OAuth degli agenti (`/api/auth/oauth2/…`, `/.well-known/oauth-authorization-server…`), dal 29/12 `/m/*.jpg` | clienti, chat, Meta |
| `pub.dominio` | tunnel `cloudflared` | `mcp:3101` | `/mcp`, `/.well-known/oauth-protected-resource…` | chat |
| `app.dominio` | tunnel `cloudflared` + Access | `web:3002` | il pannello, con il gettone di Access controllato su ogni richiesta | Matteo e i soci |
| `*.ts.net` di Funnel | Tailscale Funnel (`serve-media.json`) | `web:3001` | **solo** `/m/*` e `/robots.txt` | Meta |
| `*.ts.net` del pannello | tailnet | `web:3000` | il pannello senza Access (**porta di servizio**) e `/api/v1` con i token `fwp_` | Matteo se Cloudflare è giù, script |

Ogni altro nome o percorso del tunnel risponde `404` da `cloudflared` (`http_status:404`). La porta 3003 di `/m/` serve solo i `.jpg` (dal 29/12), mai i video; la 3001 con il dominio serve solo `/m/` e `robots.txt`.

### Chi termina TLS
- **Cloudflare** per `dominio`, `pub.dominio` e `app.dominio`: il traffico del pannello (compreso un token Meta incollato e i dati delle agenzie) e quello delle pagine pubbliche è **in chiaro dentro Cloudflare**. È il prezzo di Access e del nome proprio; Cloudflare è responsabile del trattamento (informativa del sito aggiornata).
- **Tailscale** per i video di `/m/*` (e le foto di riserva) e la porta di servizio: cifrati fino alla VPS.

### Perché `/m/*` resta su Funnel
*Dal 29/12 vale per i video; per foto e copertine vedi «Aggiornamento del 29/12».*

Meta scarica i file da pubblicare da `/m/*` (P4). Su Funnel è già provato con Meta, è cifrato fino alla VPS, non ha il limite di 100 MB per richiesta e non ricade nei termini del CDN di Cloudflare sui video. La variabile nuova `MEDIA_URL` dà l'indirizzo di quei file (predefinita uguale a `PUBLIC_URL`: senza dominio non cambia nulla); il worker la usa per gli URL che manda a Meta.

### Il tunnel è nel repository
Il tunnel è **gestito in locale** (`cloudflared tunnel create`, credenziali in un file), non con il solo token: le regole d'ingresso stanno in `docker/cloudflared/config.json` (un modello JSON, che `cloudflared` legge come YAML), e un test (`apps/web/tests/tunnel-config.test.ts`) le confronta con `serve.json`, `serve-media.json` e il compose e controlla che il tunnel arrivi solo alle porte 3002, 3003 e 3101. Con il solo token le regole starebbero nella dashboard, fuori dalla CI. `install.sh` e `update.sh` scrivono `.state/cloudflared/config.yml` sostituendo l'id del tunnel e i nomi presi da `PANEL_URL` e `PUBLIC_URL`, poi lo fanno controllare a `cloudflared tunnel ingress validate` prima di avviare o migrare, e ricreano il container di `cloudflared` (il file e le credenziali sono montati uno per uno: un container acceso terrebbe quelli di prima).

### Il servizio `cloudflared`
- Profilo `tunnel` (acceso da `install.sh` solo con il dominio), immagine `cloudflare/cloudflared` fissata per digest (multi-architettura), utente 65532, `read_only`, `cap_drop: [ALL]`, `no-new-privileges`, 256 MB.
- **Reti proprie** invece di `public`, `agents` ed `edge` scritte nel piano: `tunnel` (interna: `web`, `mcp`, `cloudflared`) e `tunnel-egress` (solo `cloudflared`, per uscire verso Cloudflare). Così `cloudflared` non vede `tailscale-public` né il resto, e nessun altro servizio esce da `tunnel-egress`. `scripts/ci/compose-policy.sh` lo controlla.
- Le credenziali del tunnel sono il segreto file `cloudflared_credentials` (uid 65532, 0400). Senza dominio il file contiene un segnaposto, perché il compose lo dichiara comunque.

### Indirizzo del client
Sulle porte del tunnel (3002, 3003, 3101) da lì parla solo `cloudflared`: il web e `mcp` credono a `CF-Connecting-IP` (se manca, l'indirizzo del socket). Sulle porte di Tailscale l'ultimo `X-Forwarded-For`, come oggi. Un `CF-Connecting-IP` falso sulle porte di Tailscale e un `X-Forwarded-For` falso su quelle del tunnel non cambiano l'indirizzo contato (test d'integrazione). Vale per tutti i limiti per indirizzo.

### Pannello su `app.dominio`
- **Gettone di Access** (`Cf-Access-Jwt-Assertion`) controllato su **ogni** richiesta della porta 3002: firma RS256 con le chiavi del team (`https://<team>.cloudflareaccess.com/cdn-cgi/access/certs`, ricaricate quando arriva una chiave nuova), `aud` dell'applicazione, `iss`, `exp` e `iat` obbligatori, 30 secondi di tolleranza. Senza gettone valido: `403` senza corpo utile, mai il pannello. Un errore di configurazione su Cloudflare (applicazione tolta, regola sbagliata) quindi non apre il pannello.
- Senza `PANEL_ACCESS_TEAM` e `PANEL_ACCESS_AUD` il controllo è spento, e il web lo scrive nei log all'avvio: succede solo fuori produzione. In produzione, con il tunnel acceso, la configurazione senza Access non parte: una `.env` sbagliata non lascia il pannello su internet con il solo accesso di Feedway. Togliere Access vuol dire tornare senza dominio. `PANEL_SERVICE_URL` vale solo con il tunnel (senza, `PANEL_URL` è l'unica origine del pannello).
- **Porta di servizio**: il pannello resta sulla tailnet senza Access. Better Auth ha due origini fidate (`PANEL_URL` e `PANEL_SERVICE_URL`), e il controllo CSRF accetta per ogni porta solo la sua (`panelOriginOf`). Le passkey valgono solo su `app.dominio`: dalla porta di servizio si entra con password e secondo fattore.
- `REQUIRE_2FA=all`: il secondo fattore serve a tutti, non solo ai proprietari.
- **PWA dietro Access**: il manifest ha `crossorigin="use-credentials"`, altrimenti il browser lo chiede senza cookie, Access lo ferma e l'installazione salta.

### Link di caricamento oltre 100 MB
Cloudflare (piano gratuito) rifiuta le richieste sopra 100 MB. `PUT /carica/<token>/file` accetta pezzi con `Content-Range: bytes s-e/totale` (al massimo 64 MiB l'uno; la pagina e il comando degli agenti mandano 16 MiB), in ordine, con l'intestazione `X-Upload-Id` di chi li manda (un solo file alla volta per link: un secondo mittente riceve 429, non rovina il file in arrivo), salvati sul disco del web (lo spazio si prenota prima di chiedere al link, e i file abbandonati si tolgono ogni 5 minuti) e passati interi a `receiveUploadLinkFile` all'ultimo pezzo. Un file sotto i 16 MiB va ancora in un solo `PUT`. Il comando che `create_upload_url` dà agli agenti usa un ciclo `dd` + `curl` sopra i 90 MB.

### Inviti
Il mittente degli inviti è «<Agenzia> tramite Feedway» e l'oggetto «<Agenzia> ti invita su Feedway» (D-149 punto 6). Il nome è ripulito da caratteri di controllo, virgolette, `<>`, `@` e `\` e tagliato a 100 caratteri, così non può comporre un indirizzo o un'intestazione.

### Dipendenze nuove
- Immagine `cloudflare/cloudflared` (fissata per digest, Renovate la aggiorna).
- `jose` come dipendenza diretta del web (era già nel lockfile tramite better-auth), per il gettone di Access.

### Niente passaggio dal vecchio indirizzo
Scelta di Matteo (4/12): i link già mandati e le passkey di prima non si portano; Funnel smette di servire `/share/` e `/carica/`; gli agenti collegati si ricollegano (l'emittente OAuth diventa `https://pub.dominio/api/auth`).

### Aggiornamento del 29/12: foto e copertine da `pub.dominio`, Funnel di riserva
Il 29/12/2026, tra le 15:21 e le 15:49, 2 dei 3 indirizzi pubblici di Funnel non rispondevano: Meta ne sceglie uno a caso e due post veri sono finiti in «Non uscito». Tailscale dichiara Funnel in beta e quegli indirizzi sono suoi: da qui non si riparano.

- **Foto e copertine** (`/m/<token>.jpg`): il primo indirizzo è `PUBLIC_URL`, il secondo `MEDIA_URL`. Se Meta non scarica, il worker cambia subito indirizzo, senza contare un tentativo; poi aspetta e ricomincia dal primo.
- **Video** (`/m/<token>.mp4`): solo Funnel. I termini del CDN di Cloudflare escludono i video dai piani non Enterprise (riletti il 29/12), e il tunnel li rifiuta due volte: nella regola di `docker/cloudflared/config.json` e sulla porta 3003 del web.
- **Niente cache:** ogni risposta della porta 3003 sotto `/m/` ha `Cache-Control: no-store`, 404 compreso. Un file cancellato non resta su Cloudflare.
- **Il prezzo:** le foto da pubblicare passano **in chiaro dentro Cloudflare**, come già le pagine dei clienti che le mostrano. Sono foto che stanno per diventare pubbliche; il token resta di 192 bit e l'indirizzo non è elencato da nessuna parte.
- **Letture contemporanee:** le 3 ricerche di `/m/` alla volta (D-148 F) valgono per porta, quindi 6 in tutto su 10 connessioni del web: una raffica su un nome non toglie il posto a Meta sull'altro.
- **Controllo:** il web prova ogni minuto tutti gli indirizzi di Funnel e avvisa l'amministratore della piattaforma (specifica §16.7).
- **Senza dominio** non cambia nulla: un solo indirizzo, `PUBLIC_URL`.

Scartate: scambiare gli indirizzi (Funnel prima, Cloudflare di riserva), perché ogni guasto di Funnel costerebbe un errore di Meta su ogni foto; un indirizzo di Funnel fissato in `/etc/hosts`, perché Meta usa il DNS pubblico; i video su uno storage a oggetti pubblico, che è un servizio e un costo in più. I video mandati direttamente a Meta, senza indirizzo pubblico, sono in [ADR 030](030-video-mandati-a-meta.md) (30/12): da allora Funnel per i video è la riserva.

## Alternative scartate
- **Distinguere gli ingressi per `Host`:** l'intestazione la scrive chi chiama; un errore di regola nel tunnel o su Funnel esporrebbe il pannello. La porta la decide il compose.
- **Tunnel con il solo token (regole nella dashboard):** le regole uscirebbero dal repository e dalla CI.
- **Tutto su Cloudflare, anche i video:** limite di 100 MB, termini del CDN sui video, Meta da riprovare, e i file da pubblicare in chiaro dentro Cloudflare senza bisogno.
- **Pannello solo sulla tailnet:** i soci dovrebbero installare Tailscale; Matteo vuole `app.dominio` da internet con due accessi.
- **Fidarsi di `CF-Connecting-IP` ovunque:** su Funnel chiunque lo scriverebbe e sceglierebbe l'indirizzo contato dai limiti.
- **Bot Fight Mode:** sul piano gratuito non si esclude per percorso e sfiderebbe le chat e l'anteprima dei link di Meta; al suo posto una regola di limite per indirizzo su `pub.dominio` (runbook `dominio.md`).
