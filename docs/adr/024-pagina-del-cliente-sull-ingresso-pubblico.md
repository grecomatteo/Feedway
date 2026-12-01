# ADR 024 · La pagina del cliente sull'ingresso pubblico

| | |
|---|---|
| **Stato** | Accettata (Matteo, 2026-12-01: scelte tecniche delegate, confermate alla chiusura della tappa 10) |
| **Data** | 2026-11-30 |
| **Specifica** | §11.10, §16.1, §13 |
| **Piano** | Tappa 10, Task 5 (P1, P2, P3, P10, P11) |

## Contesto
Il cliente apre il calendario con un link senza account (§11.10). La pagina deve stare su `PUBLIC_HOST`, l'unico ingresso che arriva da fuori (Tailscale Funnel o il tunnel), e l'ADR 005 vuole che lì non ci sia niente del pannello: né pagine, né API, né cookie di sessione. Oggi quell'ingresso è un listener Node a sé (`apps/web/server/public-host/listener.ts`) che serve solo `/m/*` e `robots.txt`. La specifica non dice come si disegna la pagina, né come passano le miniature e la password.

## Decisione
- **HTML scritto dal server**, senza framework, in `apps/web/server/public-host/share/render.ts`, sullo stesso listener. Il CSS dei token di `packages/ui` (chiaro e scuro secondo il sistema, la stampa sempre chiara) è in linea in un `<style>`, con un secondo `<style>` di una riga per il colore dell'agenzia (P7), e c'è un solo `<script>`, quello del pulsante «Stampa o salva PDF». La CSP li permette con il loro hash, calcolato per ogni pagina: `default-src 'none'; img-src 'self'; media-src 'self'; style-src 'sha256-…'; script-src 'sha256-…'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'`. Niente attributi `style` o `on…`. Tutto funziona senza JavaScript: l'anteprima di un post è una pagina sua (`/share/<token>/post/<id>`).
- **Rotte:** `GET /share/<token>` (il calendario), `POST /share/<token>` (la password), `GET /share/<token>/post/<id>`, `GET /share/<token>/f/<mediaId>.{jpg|mp4}` (con i range, come `/m/*`), `GET /share/<token>/logo/{agenzia,cliente}.webp`, `GET /share/_/feedway.svg`.
- **Tutto sotto il token del link** (P2): a ogni richiesta il token si cerca per hash (`resolveShareToken`, l'unica lettura nell'ambito di sistema), poi link, agenzia e cliente si rileggono nell'ambito dell'agenzia senza persona. Un file passa solo se è di un post che il link mostra, con «Anteprime» accese: miniatura dalla copia `thumbnail`, video dalla copia `preview` (P10). Nessun token per file: la revoca chiude subito anche le immagini, che si servono con `private, no-cache`.
- **Una risposta sola per ciò che non c'è:** token sconosciuto, link revocato o scaduto, cliente archiviato, agenzia sospesa danno la pagina «Questo link non è più attivo», 404, dopo la stessa ricerca dell'hash. Un file non mostrato dà 404 in testo semplice.
- **Password** (P3): un modulo `POST` con la password, controllata con argon2id. Quella giusta dà il cookie `fw_share` solo per il percorso del link (`Path=/share/<token>`, `HttpOnly`, `SameSite=Lax`, `Secure` quando l'ingresso è in https, 12 ore). Il cookie è `<scadenza>.<HMAC-SHA-256>` sul link, sulla versione della password e sulla scadenza, con una chiave derivata da `APP_ENCRYPTION_KEY` con HKDF (`feedway:share-cookie`): cambiare la password chiude i browser che conoscevano la vecchia. Ogni tentativo conta, giusto o sbagliato: 10 per link e 30 per indirizzo ogni 15 minuti, con il `RateLimiter` sul database.
- **Loghi** (P11): quello dell'agenzia e la foto del primo profilo del cliente (il primo con Instagram, altrimenti il primo), le copie WebP da 256 px già nello storage. Senza logo, il nome.
- **Letture alla volta:** al massimo 6 richieste di `/share/*` leggono il database insieme e fino a 100 aspettano il loro turno; oltre, 503 con `Retry-After`, come `/m/*`. Il turno copre solo le letture: il modulo della password si legge prima (al massimo 2 KB) e un file o un logo si manda dopo, così un video in pausa o un client lento non tiene il posto degli altri (dalla revisione di sicurezza).
- **Il prezzo del limite per link:** chi ha il token può sbagliare 10 volte ogni 15 minuti e tenere fuori anche il cliente vero finché continua. Si accetta, perché senza limite per link la password si potrebbe indovinare da tanti indirizzi.

## Alternative scartate
- **Montare Nuxt sull'ingresso pubblico** o una sua parte: romperebbe la separazione dell'ADR 005 (il pannello e i suoi file su quella porta) e porterebbe i cookie e le rotte del pannello dove non devono stare.
- **Un'app a parte** per la pagina del cliente: un secondo build e un secondo processo da tenere, per una pagina sola.
- **Token propri per ogni miniatura** (§11.10 alla lettera): un token per file sopravvive alla revoca del link finché non scade, e vuole una tabella in più. Sotto il token del link, ricontrollato a ogni richiesta, la protezione è la stessa.
- **Una sessione nel database per la password:** il cookie firmato e legato alla versione della password basta, e non lascia righe da pulire.

## Conseguenze
- La pagina non usa i componenti del pannello: i suoi stili seguono i token e le regole di `DESIGN.md` scritti a mano in `render.ts`. Un campo nuovo della vista va aggiunto in `ClientView*` e nella resa, mai preso da un DTO del pannello (test delle chiavi ammesse).
- Il carattere dei titoli è quello di sistema: la CSP non permette caratteri da fuori, e servire Sora sotto `/share/` è un lavoro a sé.
- La stampa dal pannello (Task 7) usa lo stesso modulo di resa (P5), cambiando solo gli indirizzi delle immagini.
- Il limite per indirizzo vale quanto l'indirizzo che arriva: dietro Funnel si legge l'ultimo `X-Forwarded-For`. Non verificato su Funnel vero.
