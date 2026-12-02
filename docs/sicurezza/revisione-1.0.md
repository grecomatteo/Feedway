# Revisione di sicurezza prima della 1.0 (piano 11, Task 9)

Data: 2026-12-02. Ramo esaminato: `fix/11-chiavi-e-firme` (main più la PR del Task 8, non rivista a fondo).
La revisione è di un agente diverso da chi ha scritto i Task 1–8 (`docs/flusso-git.md` §Revisione) e non ha cambiato file del repository: le prove sono test usa e getta fuori dal repository, sull'app compilata e su Postgres in container, senza chiamate a Meta vera e senza segreti reali. Le correzioni sono nella PR che porta questo rapporto, una per commit, ciascuna con il suo test (tabella qui sotto).

Legenda:
- **[D-148]**: serve una decisione di Matteo; va in `docs/decisioni-aperte.md` D-148.
- **[UI]**: tocca una pagina; se ne occupa l'altro thread.
- **non verificato**: non provato davvero, solo letto o dedotto.

## Riepilogo dei punti aperti

| # | Gravità | Superficie | Punto | Dove | Stato |
|---|---|---|---|---|---|
| 1 | media | 1 | Registrare una passkey non chiede una riautenticazione recente | `packages/infrastructure/src/auth/auth-hooks.ts` | corretto, anche nella pagina Sicurezza |
| 2 | media | 11 | Il servizio `mcp`, esposto via Funnel, riceve le chiavi di cifratura che non usa | `docker/compose.yml` | corretto |
| 3 | media | 3 | Un flood anonimo su `/m/` occupa i 3 lookup globali; Meta riceve 503 e la pubblicazione può fallire | `apps/web/server/public-host/listener.ts` | corretto, scelta provvisoria in D-148 F |
| 4 | media | 8 | Manca il test del piano che cerca segreti nei log di una corsa E2E | `apps/web/tests/e2e/global-setup.ts` | corretto |
| 5 | bassa | 1 | `/api/auth/get-session` e il login restituiscono `session.token` a JavaScript | `auth-hooks.ts` (gancio `after`) | corretto |
| 6 | bassa | 1 | `recoverUserAccess` non chiude agenti e token API | `packages/application/src/platform/platform-users.ts` | corretto |
| 7 | bassa | 9 | Il cookie `i18n_redirected` è senza Secure né HttpOnly e manca dall'elenco dei cookie | `apps/web/nuxt.config.ts` | corretto (configurazione, nessuna pagina toccata) |
| 8 | bassa | 2 | Nessun test elenca le rotte fuori da `server/api/v1` e `routes/` | `apps/web/tests/route-battery.test.ts` | corretto |
| 9 | bassa | 11 | `tailscale`, `tailscale-public` e `postgres` senza `cap_drop`/`read_only` | `docker/compose.yml` | corretto; Tailscale sulla VPS da verificare alla prova |
| 10 | bassa | 12 | I backup non hanno autenticità: chi scrive sul Drive può far ripristinare un dump scelto da lui | `scripts/restore.sh`, `scripts/lib/backup.sh` | aperto, decisione di Matteo in D-148 F |
| 11 | bassa | 10 | terser < 5.51.3 (moderata, solo build del sito); intervallo `^` su zod | `pnpm-workspace.yaml`, `packages/config/package.json` | corretto |

Nessun punto critico o alto. I punti informativi sono nelle singole sezioni.

Test eseguiti (`TESTCONTAINERS_RYUK_DISABLED=true npx vitest run …`):
- access-matrix, cross-organization, security-headers, public-host, http-layer, openapi, platform-routes (`apps/web/tests/api`);
- `packages/infrastructure/src/db/rls.int.test.ts`;
- `apps/worker/src/handlers/isolation.int.test.ts`.

Esito: **Test Files 9 passed (9), Tests 2307 passed (2307)**.


## Correzioni

| # | Commit | Test che lo prova |
|---|---|---|
| 1 | `fix(identity): una passkey nuova vuole una sessione recente o confermata` | `second-factor.int.test.ts`: con una sessione di un'ora senza conferma, `generate-register-options` e `verify-registration` rispondono 403 `REAUTH_REQUIRED`, dopo la conferma 200; appena entrati e senza alcun metodo per confermare, 200 |
| 2 | `fix(agenti): il server MCP, raggiungibile da internet, non riceve più la chiave di cifratura` | `env.test.ts`: l'MCP parte senza chiave, web e worker no; `runtime.int.test.ts`: il runtime dell'MCP parte senza chiave e i servizi con la chiave falliscono all'uso; `scripts/ci/compose-policy.sh`: i segreti di `mcp` sono solo `database_url`; lo smoke test del compose avvia l'MCP così |
| 3 | `fix(sharing): un indirizzo non occupa più tutte le ricerche dei file per Meta` | `public-host-listener.test.ts`: 20 richieste da un /64 tengono un solo posto, 10 aspettano, 9 ricevono 503, e una richiesta da un altro indirizzo ha il suo posto; le 6 richieste di un carosello dallo stesso indirizzo rispondono tutte |
| 4 | `test(web): la corsa E2E fallisce se il log del server contiene segreti` | `log-secrets.test.ts`: un log seminato con ogni tipo di segreto viene trovato riga per riga, le righe vere del server passano; il teardown della corsa E2E è stato provato con un valore seminato apposta e fa fallire la corsa |
| 5 | `fix(identity): il token della sessione resta solo nel cookie HttpOnly` | `second-factor.int.test.ts`: login e get-session non contengono `token` né il valore del cookie |
| 6 | `fix(platform): il recupero dell'accesso chiude anche agenti e token personali` | `platform.int.test.ts`: dopo `recoverUserAccess` il token API dell'utente è revocato con motivo `security_lock` |
| 7 | `fix(web): niente cookie della lingua, le pagine impostano solo i cookie dell'informativa` | `security-headers.int.test.ts`: le pagine non impostano cookie fuori da `PANEL_COOKIES` |
| 8 | `test(web): ogni rotta fuori dai contratti è elencata con il test che la copre` | `route-battery.test.ts`; `health.int.test.ts` per la rotta `/api/[...path]`, che non aveva un test |
| 9 | `fix(docker): capacità tolte a postgres e tailscale, con un controllo del compose in CI` | `scripts/ci/compose-policy.sh` (fallisce sul compose di prima), chiamato dallo smoke test del compose |
| 11 | `fix(config): terser con la correzione dell'avviso e zod a versione fissa` | `pnpm audit --audit-level moderate`: nessun avviso |

Dopo le correzioni non restano punti critici, alti o medi aperti. Resta il 12.1 (bassa), che aspetta Matteo.

---

## 1. Autenticazione e sessioni

**Cosa ho controllato e come**
- La configurazione di Better Auth 1.7.28 (`packages/infrastructure/src/auth/better-auth.ts`):
  - sessione a riga 220;
  - `twoFactor` con `allowPasswordless: true` a riga 236;
  - passkey con `userVerification: 'required'`.
- Gli hook (`auth-hooks.ts`):
  - percorsi ammessi a riga 37 e `ACCOUNT_PATHS` a riga 278;
  - `NEEDS_REAUTH` a riga 312 e il suo controllo a riga 426;
  - `enforceLoginDelay` a riga 265;
  - `revokeOtherSessions` forzato a riga 543.
- I limiti per indirizzo (`rate-limits.ts`) e il blocco del secondo fattore (`accountLockout` attivo per impostazione predefinita, colonne `failedVerificationCount`/`lockedUntil`).
- I cookie `__Host-session`, `__Host-two-factor`, `__Host-passkey-challenge` e `__Host-device`.
- I casi d'uso:
  - `identity/auth-events.ts:196`: un cambio o reset della password chiude agenti e token;
  - `auth-events.ts:275` `lockAccountFromSecurityEmail`;
  - `set-password.ts`, `password-reset.ts`;
  - `agents/api-tokens.ts:69`;
  - `platform/platform-users.ts:296`.
- Una sonda HTTP sul server compilato (test usa e getta), con le richieste `GET /api/auth/get-session` e `GET /api/auth/passkey/generate-register-options` fatte con una sessione che ha `reauthenticated_at = null`.

### 1.1 Passkey aggiunta senza riautenticazione: media (corretto)
- **Esito:**
  - `NEEDS_REAUTH` (`auth-hooks.ts:312-317`) contiene solo `/change-email`, `/two-factor/disable`, `/two-factor/generate-backup-codes` e `/passkey/delete-passkey`.
  - `/passkey/generate-register-options` e `/passkey/verify-registration` sono ammessi (righe 54-55, 287-288) ma non chiedono una riautenticazione recente.
  - Nella sonda la generazione delle opzioni risponde **200** con `reauthenticated_at = null`.
  - Chi ruba una sessione (o trova un computer sbloccato) aggiunge quindi un metodo di accesso duraturo che sopravvive al cambio password.
  - Il comportamento è incoerente con il resto: token API, consenso agli agenti e impostazione della password vogliono la riautenticazione.
  - Mitigazione presente: parte l'email di sicurezza con il link di blocco.
- **Correzione proposta:** aggiungere i due percorsi a `NEEDS_REAUTH`.
- **Correzione fatta:** i due percorsi vogliono una sessione aperta o confermata negli ultimi 10 minuti, come il consenso agli agenti: chi è appena entrato (prima passkey di un nuovo Admin, attivazione) non deve confermare di nuovo. Un account senza password né passkey non ha con cosa confermare e la aggiunge comunque (D-148 F punto 1).
- **Test che lo prova:** in `apps/web/tests/api/http-layer.int.test.ts` (o nel test degli hook di better-auth):
  - con una sessione senza riautenticazione recente, `generate-register-options` risponde 403 `REAUTH_REQUIRED`;
  - dopo la riautenticazione risponde 200.
- **Pagina:** «Aggiungi passkey» passa da `withReauth`, come «Elimina»; una sessione che deve ancora configurare il primo secondo fattore non deve confermare (non potrebbe).

### 1.2 `session.token` leggibile da JavaScript: bassa (corretto)
- **Esito:**
  - La risposta JSON di `/api/auth/get-session` (e del login) contiene `session.token`, uguale alla parte token del cookie `__Host-session`.
  - Senza la firma il valore non basta per entrare (il cookie è firmato). Però un XSS lo legge, mentre il cookie HttpOnly serve proprio a impedirlo.
- **Correzione:** il gancio `after` toglie `token` (in cima e dentro `session`) da ogni risposta di Better Auth: login, codici, passkey, get-session.
- **Test:** in http-layer, la risposta di get-session non contiene la chiave `token` né il valore del cookie.

### 1.3 Il recupero dell'accesso da piattaforma lascia vivi agenti e token: bassa (corretto)
- **Esito:**
  - `recoverUserAccess` (`platform-users.ts:296-361`) cancella sessioni, password e fattori, ma non chiama `endAgentConnections`/`endApiTokens`.
  - Agenti collegati e token API dell'utente restano validi finché l'utente non reimposta la password (`auth-events.ts:196`).
  - Se il recupero nasce da un furto di account, chi ha rubato l'account conserva l'accesso via MCP o API.
- **Correzione:** dentro la stessa transazione chiamare `endAgentConnections(tx, { userId })` e chiudere i token API.
- **Test:** in `platform.int.test.ts`, dopo `recoverUserAccess` un token API e un token agente dell'utente vengono rifiutati (401).

### 1.4 Informativi
- Il link di blocco nell'email di sicurezza si può riusare fino alla scadenza. Vale il controllo su `reactivatedAt`, quindi un riuso dopo la riattivazione non riblocca. Informativa.
- Verificati e a posto:
  - ritardo uniforme del login con hash fittizio;
  - blocco dopo 10 codici 2FA sbagliati;
  - `revokeOtherSessions` al cambio password;
  - il reset da link è rifiutato a chi sta in più agenzie e all'amministratore di piattaforma;
  - `createApiToken` e `set-password` (con passkey) chiedono la riautenticazione.

## 2. Permessi e isolamento

**Cosa ho controllato e come**
- Catalogo del database dopo le migrazioni vere (test usa e getta):
  - tabelle con `organization_id`, `relrowsecurity`/`relforcerowsecurity`, policy e grant di `app_runtime`.
- `packages/infrastructure/src/db/rls.int.test.ts:463`.
- `migrate.ts:75-85` (REVOKE e GRANT EXECUTE).
- `docker/postgres/roles.sql`.
- Le batterie:
  - `access-matrix.int.test.ts:1010` (ogni rotta d'organizzazione ha una regola) e `:1067` (ogni rotta non pubblica dà 401 senza sessione);
  - `personal-routes.int.test.ts`;
  - `platform-routes.int.test.ts`;
  - `openapi.int.test.ts:134` (file di rotta in `server/api/v1` = contratti);
  - `cross-organization.int.test.ts`;
  - `apps/worker/src/handlers/isolation.int.test.ts`.
- Regola ESLint `RUN_AS_SYSTEM_ALLOWED` (`eslint.config.mjs`).
- `defineApiRoute` (`apps/web/server/utils/api-route.ts`), `org-context.ts`, `auth-context.ts`, `api-token.ts`.
- 158 schemi di corpo, tutti `z.strictObject`.

**Esito**
- Tutte le tabelle d'organizzazione hanno RLS attivo e forzato, con policy.
- Le tabelle senza RLS lo sono per progetto (identità, oauth, impostazioni, limiti, backup, manutenzione).
- I grant di `app_runtime` sulle tabelle di piattaforma sono corretti:
  - `backup_*` in sola lettura;
  - `backup_requests` SELECT/INSERT;
  - `maintenance_runs` SELECT/INSERT/UPDATE;
  - `audit_log` SELECT/INSERT.
- Le batterie passano tutte (vedi il conteggio in alto).

**Rotte non elencate da `access-matrix.int.test.ts`:**
- `/api/auth/[...all]` (Better Auth; coperta da http-layer);
- `/api/health`, `/api/ready`;
- `/api/__test/*` e `/routes/__test/fail` (solo in test);
- `/stampa/[org]/[slug]` e `/stampa/[org]/[slug]/piano` (coperte in `cross-organization.int.test.ts`);
- i percorsi dell'host pubblico (coperti in `public-host.int.test.ts`).

Nessuna rotta d'organizzazione sotto `server/api/v1` manca dalla matrice.

### 2.1 Nessun elenco delle rotte fuori da v1: bassa (corretto)
- **Esito:** una rotta nuova in `server/api/` (fuori da `v1`) o in `server/routes/` non fa fallire nessun test. Oggi non manca nulla, ma non c'è una rete di sicurezza.
- **Correzione e test:** un test elenca i file di rotta sotto `server/api` e `server/routes` e li confronta con una lista esplicita, in cui ogni voce indica il test che la copre. Una rotta nuova non in lista fa fallire il test. È il "test che elenca le rotte di server/api" chiesto dal piano.

### 2.2 Informativi
- Ogni policy ammette `app.scope = 'system'`, che qualunque sessione `app_runtime` può impostare. L'isolamento dipende quindi dal codice e dalla regola ESLint (ADR 017). Informativa, per progetto.
- `audit_shorten_ips(cutoff)` accetta qualsiasi data. Un chiamante con `app_runtime` può accorciare gli IP del registro prima del tempo: perde dati, non si alza i privilegi. Informativa.
- Le tabelle d'identità non hanno RLS: l'accesso passa solo dai casi d'uso. Informativa.

## 3. Ingresso pubblico

**Cosa ho controllato e come**
- `apps/web/server/public-host/listener.ts`, `address-limits.ts` (600 richieste al minuto, 30 errori in 10 minuti).
- `share/handler.ts`, `upload/handler.ts`, `media/public-file.ts` e `public-token.ts`.
- La sonda HTTP sul listener pubblico (porta 3001) e `public-host.int.test.ts` (verde).

**Esito**
- Token di `/m/` a 192 bit, di caricamento a 43 caratteri (256 bit).
- Password di condivisione con limiti; cookie con `Path` uguale alla base.
- Un file alla volta per token; PUT con limiti di dimensione.
- Cookie e `x-app-client-ip` tolti verso OAuth.
- I percorsi fuori elenco danno 404.

### 3.1 Flood su `/m/` contro i lookup globali: media (corretto, D-148 F)
- **Esito:**
  - `MAX_LOOKUPS = 3` (riga 30) è globale.
  - Per `/m/` l'indirizzo non viene limitato: `const address = media ? null : addressOf(req)` (riga 86).
  - Oltre 3 lookup in corso la risposta è 503 (riga 109).
  - Un anonimo che manda molte richieste con nomi ben formati ma inesistenti tiene occupati i 3 posti. Il fetch di Meta riceve 503 e la pubblicazione può fallire.
  - D-148 E.6 ha scelto di tenere `/m/` fuori dai limiti per indirizzo, perché Meta arriva da molti indirizzi: per questo serve una decisione.
- **Opzioni:**
  - un lookup in corso al massimo per indirizzo su `/m/`;
  - contare nel limite per indirizzo solo i nomi mancanti (Meta chiede nomi validi);
  - una cache in memoria dei nomi mancanti per qualche minuto.
- **Correzione fatta (scelta provvisoria, D-148 F punto 2):** la prima, con una coda: una ricerca alla volta per indirizzo (IPv6 per /64), fino a 10 in attesa, poi 503. Le richieste di un carosello dallo stesso indirizzo di Meta rispondono tutte, una dopo l'altra.
- **Test:** in `public-host.int.test.ts`, N richieste parallele con nomi falsi da un indirizzo mentre una richiesta valida da un altro indirizzo riceve 200.
- **Non verificato** sotto carico reale e con il comportamento vero dei retry di Meta.

### 3.2 Informativi
- I limiti dell'ingresso pubblico vivono in memoria (D-148 E.5) e un riavvio li azzera. Informativa, già decisa.

## 4. MCP e OAuth

**Cosa ho controllato e come**
- `packages/infrastructure/src/auth/oauth-server.ts`, `agent-tokens.ts`.
- `apps/web/server/public-host/oauth.ts`, `packages/application/src/agents/consent.ts`.
- `packages/domain/src/agents/agents.ts:126` (`isKnownAgentRedirectUri`), `agent-call.ts` (`callBase`), `api-token-resolve.ts`.
- `apps/mcp/src/main.ts`, `server.ts`, `node.ts`; il CSRF con Bearer in `apps/web/server/middleware/10.csrf.ts`.

**Esito**
- La registrazione dinamica è limitata agli indirizzi di ritorno noti.
- Il recupero CIMD è protetto da SSRF: solo https, indirizzi pubblici, DNS fissato.
- Token salvati come hash.
- Il consenso mostra l'host e il segno "noto" e vuole una sessione fresca.
- A ogni chiamata si controllano lo stato di utente, membro e agenzia.
- Il CSRF si salta solo con Bearer su `/api/v1/`, che non usa cookie: corretto.

### 4.1 Informativi
- CIMD ammette client con host di ritorno arbitrari. Il consenso mostra host e segno "noto" (decisione D-132). Informativa.
- Il punto su `mcp` e le chiavi di cifratura è in §11.1.

## 5. Caricamenti

**Cosa ho controllato e come**
- `packages/infrastructure/src/media/url-downloader.ts`, `platforms/meta/picture-download.ts`.
- `ffmpeg.ts`, la configurazione di sharp e libheif.
- `packages/domain/src/media/upload.ts` (`sniffMedia`) e `upload/handler.ts`.

**Esito: a posto.**
- Download da URL:
  - blocchi privati v4/v6 su ogni indirizzo risolto;
  - lookup fissato e `agent:false`;
  - al massimo 3 redirect, ricontrollati;
  - solo https senza porta;
  - limiti di dimensione e di tempo.
- Le immagini Meta arrivano solo da `*.fbcdn.net` e `*.cdninstagram.com`.
- ffmpeg gira con `-protocol_whitelist`, `-enable_drefs 0`, `-nostdin` e timeout.
- sharp ha `limitInputPixels` e HEIC ha `maxPixels`.
- Il riconoscimento del tipo vuole il box `ftyp`.

Gravità: nessun punto. Non verificato con file malevoli confezionati (fuzzing) su ffmpeg/libheif.

## 6. Telegram

**Cosa ho controllato e come**
- `packages/application/src/notifications/telegram-poll.ts`, `telegram-links.ts`.
- `packages/infrastructure/src/notifications/telegram-bot-api.ts`, `telegram-format.ts`.

**Esito: a posto.**
- Codice `/start` da 32 byte casuali, salvato come hash, valido 15 minuti.
- Il membro viene ricontrollato al collegamento.
- Solo chat private.
- Gli errori non contengono l'URL con il token; `redirect: 'error'`.
- Testi escapati.

Gravità: nessun punto. Non verificato con l'API Telegram vera.

## 7. Email

**Cosa ho controllato e come**
- `packages/application/src/mail/render-email.ts` (`escapeHtml`; `webLink` ammette solo http(s)).
- I link costruiti da `PANEL_URL`.
- nodemailer 10.6.1 (`dist/esm/mime-node/index.js:1273-1322`), che sostituisce CR/LF nelle intestazioni.

**Esito: a posto.** Nessuna iniezione di intestazioni o HTML trovata. Gravità: nessun punto.

## 8. Segreti nei log

**Cosa ho controllato e come**
- `packages/infrastructure/src/logging/logger.ts`:
  - chiavi redatte a tre livelli;
  - serializzatori `err`, `url`, `path`;
  - hook `logMethod` che ripulisce i messaggi.
- `scrub.ts`: token=, Bearer, link di attivazione e reset, credenziali negli URL, `appsecret_proof`.
- `apps/web/server/utils/log-path.ts` e `apps/web/server/plugins/00.deps.ts:120-145`.
- Scansione dei log della corsa dei 9 file d'integrazione qui sopra, per:
  - `__Host-session=`, `fwp_`, `Bearer `, `AGE-SECRET`;
  - la password di test, `reset-password`, `/attiva/`, `token=`;
  - valori JSON di secret/password, `appsecret`, `set-cookie`.

**Esito:** 0 occorrenze per ogni schema.

### 8.1 Manca il test E2E sui log: media, processo (corretto)
- **Esito:** il piano (Task 9) chiede un test che cerchi segreti nei log di una corsa E2E. Nel repository non c'è. Il controllo fatto qui è manuale e solo sui test d'integrazione.
- **Correzione e test:** dopo `test:e2e` in `verify:ci`, uno script raccoglie i log di web, worker e mcp e fallisce su:
  - cookie di sessione;
  - prefisso `fwp_`;
  - Bearer;
  - `AGE-SECRET-KEY`;
  - password e segreti di test noti;
  - token nei link.

  Lo script va provato con un log seminato apposta, che deve farlo fallire.
- **Correzione fatta:** il teardown globale della corsa E2E (`apps/web/tests/e2e/global-setup.ts`) cerca nel log del server, con `findSecretsInLog` (`log-secrets.ts`): cookie `__Host-`, `Set-Cookie`, token `fwp_`, Bearer, chiavi age, parametri `token=`, link di attivazione, reset e pubblici non redatti, campi segreti in JSON, e i valori della corsa (chiave di cifratura, segreto di Better Auth, password dei test). Gira in ogni corsa E2E, anche in CI. Il worker non gira nella corsa E2E (i test chiamano i lavori da soli), quindi il suo log non è coperto; l'MCP ha il suo log nei test d'integrazione.

## 9. Intestazioni e CSP

**Cosa ho controllato e come**
- Sonda HTTP sul server compilato.
- `apps/web/nuxt.config.ts:146-183` (nuxt-security).
- CSP di `share/render.ts:206` e `upload/render.ts:85`.
- `security-headers.int.test.ts` (verde).
- `scripts/ci/zap-rules.tsv`.

**Esito**
- Pagine:
  - CSP con nonce e `strict-dynamic`;
  - COOP e COEP `credentialless`;
  - HSTS con `includeSubDomains`;
  - `X-Frame-Options: DENY`;
  - `Permissions-Policy`;
  - `Referrer-Policy: same-origin`.
- API: `Cache-Control: no-store` e CSP `default-src 'none'`.
- Pagine pubbliche: CSP stretta basata su hash.
- Il redirect `next` del pannello è sicuro (`app/utils/safe-next.ts`).
- Nessun `v-html`.

### 9.1 Cookie `i18n_redirected`: bassa (corretto)
- **Esito:** le pagine impostano `i18n_redirected=it` senza Secure e senza HttpOnly. Non è nell'elenco `PANEL_COOKIES` (informativa privacy). ZAP ignora la regola 10010 per i cookie di tema e lingua.
- **Correzione:** `detectBrowserLanguage: false` nella sezione `i18n` di `nuxt.config.ts` (la lingua è una sola). È configurazione, non una pagina: fatta qui.
- **Test:** in `security-headers.int.test.ts`, nessuna pagina imposta cookie fuori elenco e ogni cookie è Secure.

## 10. Dipendenze

**Cosa ho controllato e come**
- `pnpm audit`.
- Gli intervalli di versione nei `package.json`.
- I workflow (`.github/workflows/ci.yml:221`, codeql, gitleaks, trivy).
- `docker/Dockerfile`.

### 10.1 Avviso moderato e intervalli: bassa (corretto)
- **Esito:**
  - `pnpm audit` trova 1 avviso moderato: terser < 5.51.3 (GHSA-6jpm-p5cq-9q44), solo nella catena di build di `apps/site`. Nessun alto o critico.
  - `packages/config/package.json:15` ha `"zod": "^4.6.7"`; le devDependencies della radice usano `^`/`~`. Il lockfile fissa comunque le versioni.
  - I workflow sono fissati per SHA.
- **Correzione:** override di pnpm per terser ≥ 5.51.3; zod a versione fissa in `packages/config`, come negli altri pacchetti (le devDependencies della radice restano a intervallo: nessuna regola del progetto chiede altro e il lockfile le fissa).
- **Test:** `pnpm audit --audit-level moderate` pulito; il controllo in CI resta a `high`.

### 10.2 Informativi
- Il Dockerfile fa `apt-get upgrade`, quindi l'immagine non è riproducibile (la base è comunque fissata per digest). Informativa.

## 11. Compose e VPS

**Cosa ho controllato e come**
- `docker/compose.yml`, `docker/compose.s3.yml`, `docker/tailscale*/serve.json`, `docker/Dockerfile` (USER 10001).
- `scripts/install.sh` (umask 077, segreti 600), `scripts/update.sh`.
- `packages/infrastructure/src/auth/client-ip.ts`.

**Esito**
- Nessuna porta pubblicata sull'host.
- `read_only`, `cap_drop: [ALL]` e `no-new-privileges` sui servizi dell'app.
- Pannello via Tailscale serve, host pubblico via Funnel.

### 11.1 `mcp` riceve chiavi di cifratura inutili: media (corretto)
- **Esito:** `compose.yml:173` dà a `mcp` `app_encryption_key` e `app_encryption_keys`, ma `apps/mcp` non usa il `keyRing`. `mcp` è raggiungibile da internet via Funnel. Una falla nel processo MCP esporrebbe le chiavi che decifrano i token Meta di tutte le agenzie, senza bisogno.
- **Correzione:** `secrets: [database_url]` per `mcp`; la chiave diventa facoltativa nella configurazione del solo ruolo `mcp`. Nel suo runtime i servizi che la usano (anello delle chiavi, token firmati, cookie di condivisione) sono sostituiti da oggetti che falliscono al primo uso, così nulla parte con una chiave finta.
- **Test:**
  - un test sul compose verifica che i segreti di `mcp` siano esattamente `[database_url]`;
  - un test d'avvio dell'MCP senza chiave.

### 11.2 Container senza indurimento: bassa (corretto)
- **Esito:** `tailscale` (riga 225) e `tailscale-public` (riga 250) non hanno `cap_drop`/`read_only`; `postgres` (riga 16) non ha `cap_drop`.
- **Correzione:**
  - `cap_drop: [ALL]` più le sole capacità necessarie (per tailscale in userspace nessuna o `NET_ADMIN`; per postgres `CHOWN`, `SETUID`, `SETGID`, `DAC_OVERRIDE`, `FOWNER`);
  - `no-new-privileges`.
- **Correzione fatta:** così; Tailscale anche con la radice in sola lettura, `/tmp` in memoria e la sola `DAC_READ_SEARCH`, perché la sua chiave di accesso è un file 600 di chi ha lanciato `install.sh` (senza, root nel container non la apre: provato). Provato in un container: Postgres parte su un volume nuovo e su uno già inizializzato (con tre sole capacità fallisce: `chmod` e `find` negati); Tailscale arriva al login e scrive il suo stato. **Non verificato** sulla VPS: serve, Funnel e il certificato (D-148 F punto 4, con come tornare indietro).
- **Test:** un test sul compose che lo richiede per ogni servizio, con eccezioni scritte.

### 11.3 Informativi
- L'IP del cliente si prende dall'ultima voce di `X-Forwarded-For` e si fida che Tailscale serve la imposti. **Non verificato** su una VPS reale; da rivedere con il rilascio.
- I container sulla rete `public` raggiungono `web:3000`. Informativa.
- `/api/health` espone la versione. Informativa.
- L'immagine usa `IMAGE_TAG:-latest` come predefinito. Informativa.
- La chiave privata age compare una volta sul terminale all'installazione. Informativa.

## 12. Backup

**Cosa ho controllato e come**
- `scripts/lib/backup.sh` (chiave da stdin, chiavi della libreria validate), `scripts/restore.sh`, `restore-check.sh`.
- `packages/infrastructure/src/backup/backup-tools.ts`, `library-restore.ts` (`isLibraryBackupKey`).

**Esito**
- Cifratura age.
- Cartella di lavoro 0700.
- Chiavi della libreria validate, senza percorsi arbitrari.

### 12.1 Nessuna autenticità dei backup: bassa (aperto, D-148 F)
- **Esito:**
  - age cifra ma non autentica chi ha scritto il file, e il destinatario pubblico sta in `.env`.
  - Chi ha accesso in scrittura al Drive o allo S3 può depositare un dump cifrato per quel destinatario.
  - Al ripristino il dump gira come `postgres` (superutente), quindi può eseguire SQL qualsiasi.
  - Serve l'accesso al destinatario remoto e un ripristino fatto dall'operatore.
- **Correzione (da decidere):** un manifesto con HMAC o firma (minisign), con una chiave che resta sulla VPS e nella cassetta di Matteo, controllato da `restore.sh` prima di decifrare.
- **Test:** in `restore-check`, un dump con il manifesto alterato viene rifiutato.

### 12.2 Informativi
- I file di backup sono 0644 e le cartelle 0755.
- I metadati di `library/index.json` sono in chiaro (nomi dei file, non i contenuti).

Informativa.

---

## Cosa va in D-148 (D-148 F)
- 3.1: la difesa di `/m/` dal flood: fatta con una ricerca per indirizzo e la coda, scelta provvisoria.
- 12.1: l'autenticità dei backup (manifesto firmato sì o no, e dove tenere la chiave): aperta.

## Cosa tocca una pagina
- 1.1: «Aggiungi passkey» in Sicurezza chiede la conferma dell'identità e riprova (`PasskeyList.vue`, E2E in `passkey.spec.ts`): fatto qui, una riga.
- 9.1: fatto qui, era solo configurazione.

## Non verificato
- `X-Forwarded-For` dietro Tailscale serve su una VPS reale (11.3).
- Il comportamento di Meta vera con i 503 di `/m/` (3.1).
- Il fuzzing di ffmpeg e libheif (5).
- L'API Telegram vera (6).
- Il log del worker durante una corsa E2E (8.1): il worker non gira nella corsa.
- Tailscale con la radice in sola lettura sulla VPS: serve, Funnel e certificato (11.2).
