# Sito pubblico: pubblicarlo su Cloudflare e darlo a Meta

Il sito pubblico (`apps/site`, ADR 013 e 016) ha la landing, l'informativa privacy (`/privacy`), le istruzioni per la cancellazione dei dati (`/cancellazione-dati`), i termini di servizio (`/termini`) e il modulo «Richiedi una demo». Questa guida dice cosa fare, una volta sola, per metterlo online e per dare a Meta gli indirizzi che chiede per il passaggio dell'app a Live (D-119).

I passi segnati **(non verificato)** sono scritti dalla documentazione di Cloudflare e non sono ancora stati provati: se un menu ha un altro nome, cerca la voce più simile e scrivilo in D-122.

## Prima di tutto: i dati del titolare

1. Apri `apps/site/app/legal.ts` e scrivi:
   - `controllerName`: il tuo nome e cognome, o la ragione sociale della ditta;
   - `controllerDetails` (facoltativo): partita IVA o sede, se vuoi mostrarle;
   - `privacyEmail`: l'indirizzo che riceve le richieste sulla privacy e sulla cancellazione;
   - facoltativi (finché mancano, le pagine usano una frase generica e la pubblicazione non si ferma):
   - `hostingProvider`: chi ospita il server del pannello e dove (per esempio «Hetzner Online GmbH, Germania»);
   - `mailboxProvider`: la casella che riceve le richieste della demo e le email sulla privacy (per esempio «Gmail (Google Ireland Ltd.)»);
   - `emailProvider`: chi manda le email del pannello (il servizio SMTP);
   - `court`: il foro per i termini, per esempio «di Bologna»;
   - `updatedOn`: la data di oggi.
2. Fai rileggere `/privacy` e `/termini` a chi ti segue sulla privacy (D-122 punto 12).
3. Fai una PR con la modifica (o chiedi al thread del sito di farla). Finché c'è «DA COMPLETARE», il workflow di pubblicazione si ferma con un errore: è voluto.

## 1. Cloudflare Pages

1. Entra in [dash.cloudflare.com](https://dash.cloudflare.com) (crea l'account se non c'è: il piano gratuito basta).
2. **Workers e Pages → Crea → Pages → Carica le risorse** (non «Collega a Git»: pubblica il workflow di GitHub). Nome del progetto: `feedway`. Se il nome è già preso da qualcun altro, scegline un altro (per esempio `feedway-app`) e ricordalo per il passo 3. **(non verificato: il nome del menu)**
3. Al primo caricamento Cloudflare chiede dei file: puoi caricare una cartella qualsiasi con un `index.html`, verrà sostituita al primo giro del workflow.
4. Il sito sarà su `https://<nome-del-progetto>.pages.dev`.

## 2. Token e account nei segreti di GitHub

1. Su Cloudflare: icona del profilo → **Profilo → Token API → Crea token → Modello personalizzato**. Permessi: **Account → Cloudflare Pages → Modifica**, nient'altro: lo usano anche le anteprime delle PR. Il Worker del modulo ha un token suo (passo 3). Risorse dell'account: solo il tuo account. Crea e copia il token (si vede una volta sola). **Non incollarlo in chat.**
2. L'ID dell'account è nella colonna di destra della pagina iniziale del dominio, o in **Workers e Pages → Panoramica**.
3. Su GitHub, nel repository: **Settings → Secrets and variables → Actions**:
   - scheda **Secrets**: `CLOUDFLARE_API_TOKEN` (il token) e `CLOUDFLARE_ACCOUNT_ID` (l'ID);
   - scheda **Variables**: `SITE_URL` con l'indirizzo del sito, senza `/` in fondo (senza la variabile vale `https://feedway.it`; per un'altra installazione senza dominio, per esempio `https://feedway.pages.dev`) e, solo se il progetto non si chiama `feedway`, `SITE_PROJECT` con il suo nome.
4. **Actions → Sito pubblico → Run workflow** su `main`. Alla fine, apri `https://<progetto>.pages.dev/privacy` e controlla che ci siano il titolare e l'email.

## 3. Il modulo «Richiedi una demo» (email)

Il modulo manda un'email a te con Cloudflare Email Routing, e Email Routing funziona solo su un **dominio tuo gestito da Cloudflare**. Senza dominio il sito va lo stesso, ma l'invio del modulo risponde «Non siamo riusciti a inviare la richiesta». Se il dominio arriva dopo, fai questo passo dopo.

1. **Dominio su Cloudflare:** **Aggiungi un dominio**, poi cambia i nameserver presso chi te l'ha venduto con quelli che Cloudflare indica. Aspetta che risulti «Attivo».
2. **Email Routing:** nel dominio, **Email → Email Routing → Inizia**. Aggiungi il tuo indirizzo come **indirizzo di destinazione** e confermalo dal link che ti arriva.
3. **Il Worker che manda l'email:** le funzioni di Pages non hanno l'associazione «Invia email» (prova 0.21.1, punto 14: nel pannello non c'è), quindi l'email la manda un piccolo Worker, `feedway-demo-mail` (`apps/site/workers/demo-mail`), che il workflow «Sito pubblico» pubblica insieme al sito. Non ha un indirizzo pubblico: lo raggiunge solo la funzione del sito.
   - **Un secondo token, solo per il Worker:** **Profilo → Token API → Crea token → Modello personalizzato**, permessi **Account → Workers Scripts → Modifica**, solo il tuo account. Su GitHub, scheda **Secrets**: `CLOUDFLARE_WORKERS_TOKEN`. È separato da `CLOUDFLARE_API_TOKEN` perché quello lo usano anche le anteprime delle PR, e un token che può cambiare ogni Worker dell'account non deve stare lì. Senza questo segreto il workflow non pubblica il Worker e lo segnala con un avviso.
   - Il primo giro del workflow dopo il token finisce **rosso** al passo «Modulo della demo», perché mancano ancora le impostazioni qui sotto e il passo 4: è previsto. Il sito si pubblica lo stesso.
   - Dopo quel giro: **Workers e Pages → feedway-demo-mail → Impostazioni → Variabili e segreti → Aggiungi**:
     - `DEMO_FROM` (testo): il mittente sul tuo dominio, per esempio `demo@tuodominio.it`;
     - `DEMO_TO` (segreto): il tuo indirizzo di destinazione verificato in Email Routing.
     Salva e distribuisci **(non verificato: i nomi dei menu)**. L'associazione `MAIL` («Invia email») la crea il workflow, senza indirizzo nel repository: Email Routing manda solo verso indirizzi verificati dell'account.
4. **Associazione nella funzione:** **Workers e Pages → feedway → Impostazioni → Associazioni (Bindings) → Aggiungi → Associazione al servizio (Service binding)**, per l'ambiente di produzione: nome della variabile `DEMO_MAILER`, servizio `feedway-demo-mail` **(non verificato: il nome del menu)**. Le vecchie variabili `DEMO_FROM` e `DEMO_TO` del progetto Pages, se ci sono, non servono più. Poi rilancia il workflow «Sito pubblico», perché l'associazione vale dalla pubblicazione successiva.
   - Alla fine il workflow chiede alla funzione se il modulo può inviare (`GET /api/richiesta-demo`, non manda niente) e si ferma in rosso se manca l'associazione o un'impostazione del Worker. Lo stesso controllo lo fai a mano aprendo `https://<sito>/api/richiesta-demo`: deve rispondere `{"ready":true}`. Subito dopo una pubblicazione può rispondere ancora `{"ready":false}` per qualche istante, finché la versione nuova arriva a tutte le sedi di Cloudflare: riprova dopo un minuto. Un `{"ready":true}` resta invece in cache per un minuto.
   - Se un'impostazione manca, chi compila il modulo legge «Non siamo riusciti a inviare la richiesta» (mai un errore di Cloudflare) e nei log del Worker o della funzione c'è una riga `demo mail:` o `demo form:` che dice cosa manca.
5. **Limite di invii:** il piano gratuito di Cloudflare ha una sola regola di limitazione, già usata da `pub` (prova 0.20.0, B.6), quindi il limite lo tiene la funzione in uno spazio KV: al massimo 5 richieste all'ora per indirizzo e 50 al giorno in tutto (`apps/site/shared/demo-limit.ts`). Senza lo spazio il modulo funziona lo stesso, ma senza limite.
   - **Workers e Pages → KV → Crea uno spazio dei nomi** (namespace), nome `feedway-demo-limit`. **(non verificato: i nomi dei menu)**
   - **Workers e Pages → feedway → Impostazioni → Associazioni (Bindings) → Aggiungi → Spazio dei nomi KV**: nome della variabile `DEMO_LIMIT`, spazio `feedway-demo-limit`, **solo** per l'ambiente di produzione: contiene dati di persone, e nelle anteprime gira il codice delle PR. Poi rilancia il workflow «Sito pubblico» (o l'ultimo deploy) perché l'associazione valga.
   - Lascia spente le protezioni anti-bot che mettono cookie (Bot Fight Mode, la «sfida» del browser) e non aggiungere Turnstile: il sito promette di non usare cookie.
   - **Copia delle richieste:** nello stesso spazio la funzione tiene per 30 giorni ogni richiesta valida, tranne quelle oltre il limite o arrivate mentre manca l'associazione `DEMO_MAILER` (chi scrive legge «Non siamo riusciti a inviare la richiesta»), poi Cloudflare la cancella da sola (`apps/site/shared/demo-copy.ts`; i giorni sono scritti anche nell'informativa). Serve se un'email non arriva: Gmail a volte frena quelle inoltrate da Cloudflare (prova 0.21.4). Nessuno ti avvisa se un'email si perde, quindi ogni tanto confronta la casella con lo spazio: **Workers e Pages → KV → feedway-demo-limit → Coppie KV**, prefisso `richiesta:`; il nome della voce contiene data e ora (UTC). **(non verificato: i nomi dei menu)**
   - **Se una persona chiede la cancellazione** dei suoi dati, togli la sua richiesta sia dalla casella sia da qui.
6. **Prova:** compila il modulo dal telefono con i tuoi dati veri. Deve arrivarti un'email «Richiesta di demo: …», e «Rispondi» deve andare all'indirizzo che hai scritto nel modulo.

## 4. Il dominio per il sito

Con il dominio su Cloudflare (ADR 029, runbook [dominio](dominio.md)):

1. **Workers e Pages → feedway → Domini personalizzati → Configura un dominio** con `tuodominio.it`, poi di nuovo con `www.tuodominio.it`. Cloudflare crea da solo i record DNS e i certificati.
2. **`www` e `pages.dev` rimandano al dominio:** nel dominio, **Regole → Regole di reindirizzamento → Crea regola** (modello «Reindirizza da WWW a radice», oppure espressione `http.host eq "www.tuodominio.it"`), URL dinamico `concat("https://tuodominio.it", http.request.uri.path)`, codice 301, conserva la stringa di query. Per `feedway.pages.dev`, che non è nella tua zona, usa **Regole in blocco → Reindirizzamenti in blocco** a livello di account: origine `feedway.pages.dev`, destinazione `https://tuodominio.it`, 301, con «Conserva il percorso» e «Includi i sottodomini» spento (le anteprime `pr-N.feedway.pages.dev` restano). **(non verificato: i nomi dei menu)**
3. Cambia la variabile `SITE_URL` su GitHub in `https://tuodominio.it` e rilancia il workflow: URL canonici, sitemap, `robots.txt` e dati strutturati prendono l'indirizzo giusto.
4. In `apps/site/app/legal.ts` `privacyEmail` diventa `privacy@tuodominio.it` (Email Routing la gira a te) con `updatedOn` di oggi, e `SITE.signInUrl` diventa `https://app.tuodominio.it/accedi`, così il sito mostra «Accedi». È una PR.
5. Il limite del modulo (passo 3.5, spazio KV) resta; Bot Fight Mode resta spento per tutta la zona anche per le pagine pubbliche di `pub.tuodominio.it` (runbook [dominio](dominio.md)).
6. **Prova:** `https://www.tuodominio.it/privacy` e `https://feedway.pages.dev/privacy` portano a `https://tuodominio.it/privacy` con un 301; [securityheaders.com](https://securityheaders.com) dà almeno A su `https://tuodominio.it`.

## 5. Gli indirizzi per Meta

Nella [dashboard dell'app Meta](https://developers.facebook.com/apps) → la tua app → **Impostazioni dell'app → Di base**:

- **URL dell'informativa sulla privacy:** `https://<sito>/privacy`
- **URL delle istruzioni per l'eliminazione dei dati** (scegli «Istruzioni per l'eliminazione dei dati», non «URL di callback»): `https://<sito>/cancellazione-dati`
- **URL dei termini di servizio:** `https://<sito>/termini` (obbligatorio per passare a Live)
- **Domini dell'app:** il dominio del sito (per esempio `feedway.pages.dev` o `tuodominio.it`)
- **Categoria:** «Business e pagine» o la più simile; **email di contatto:** una che leggi davvero
- **Icona dell'app** 1024 × 1024: `design/brief-feedway/brand/Feedway-Brand-Kit-v1.0/` (cartella `04-Web` o `05-Social`).

Salva, poi controlla che Meta legga le pagine: apri il [Debugger di condivisione](https://developers.facebook.com/tools/debug/), incolla `https://<sito>/privacy` e premi «Debug». Deve rispondere 200; ripeti per `/cancellazione-dati` e `/termini`. Se risponde 403, c'è una protezione di Cloudflare che blocca i bot (passo 3.5): toglila da quelle pagine.

Il resto del passaggio a Live è nella guida [Portare l'app Meta in Live](meta-app-live.md).

**Prima di dare l'indirizzo a Meta**: l'informativa promette la cancellazione entro 30 giorni. Oggi la cancellazione si fa a mano (D-122 punto 9): tieni a portata di mano la procedura prima di passare a Live.

## 6. Anteprime delle PR e controllo obbligatorio

- **Anteprima:** ogni PR che tocca il sito (stesso repository, non bozza) viene pubblicata su `https://pr-<numero>.<progetto>.pages.dev` dal job `preview` del workflow «Sito pubblico», con gli stessi segreti del passo 2. Il link arriva in un commento della PR, aggiornato a ogni push. L'anteprima non si indicizza (`robots.txt` chiuso e `X-Robots-Tag: noindex`). Le anteprime vecchie si tolgono da **Workers e Pages → feedway → Distribuzioni** se servono pulizie. Provato sulla PR #401.
- **Controllo `site` obbligatorio:** è in `.github/rulesets/main.json`. Per applicarlo su GitHub, da un computer con `gh` collegato come amministratore del repository: `./scripts/github/apply-rulesets.sh grecomatteo/Feedway`. Da quel momento una PR non si fonde se il controllo `site` è rosso.
- **Immagine per i social:** `apps/site/public/brand/og-feedway.png` (1200×630). Se cambia il motto: `PLAYWRIGHT_CHROMIUM_PATH=<chromium> pnpm --filter @app/site og-image`, poi il Debugger di condivisione di Meta con «Recupera di nuovo».

## Controlli

- `https://<sito>/` si apre da telefono e computer, senza banner dei cookie.
- `https://<sito>/privacy`, `/cancellazione-dati` e `/termini` mostrano titolare ed email, senza «DA COMPLETARE».
- Strumenti per sviluppatori del browser → Applicazione → Cookie: nessun cookie per il sito.
- `https://<sito>/robots.txt` e `/sitemap.xml` rispondono.
- Con il telefono in tema scuro il sito è scuro; `https://<sito>/una-pagina-che-non-esiste` mostra «Questa pagina non c’è».
- `https://<sito>/api/richiesta-demo` risponde `{"ready":true}` e il modulo della demo manda l'email (solo con il passo 3 fatto).
