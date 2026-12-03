# Decisioni aperte

Un solo elenco delle scelte che aspettano Matteo, perché nessuna vada persa tra un passaggio e l'altro. Ogni task che apre, cambia o chiude un punto aggiorna questo file nella sua PR.

Per ogni voce: **origine** (il task o la revisione che l'ha sollevata), **opzioni**, **stato**.
Stati: **aperta** (da decidere), **scelta provvisoria** (fatta una scelta prudente, Matteo può cambiarla), **decisa** (resta qui finché non è fatta; poi si toglie con la PR che la chiude).

Il lavoro rimandato e le proposte per dopo la 1.0 non stanno qui: sono in [dopo la 1.0](dopo-la-1.0.md). Le voci chiuse si ritrovano nella storia del file: l'ultima versione con tutte le voci è quella [prima del riordino](https://github.com/grecomatteo/feedway/blob/97d2a85/docs/decisioni-aperte.md) del 3/12/2026.

Ultimo aggiornamento: tappa 12, Task 3, riordino prima della prova reale (3 dicembre 2026). Le voci fatte o confermate sono tolte; i «non verificato» che la prova può toccare sono in D-149 («Da provare nella prova reale»); il lavoro rimandato e le proposte sono in [dopo la 1.0](dopo-la-1.0.md). Restano D-122, D-148 I e D-149.

## Tappa 12 · Messa in produzione

### D-149 · Scelte del piano della tappa 12

- **Origine:** piano della tappa 12 (`docs/superpowers/plans/2026-10-15-12-produzione.md`, «Scelte di questa tappa», 3/12/2026), scritto dopo la prova della 0.17.0.
- **Servono da Matteo** (scelte di prodotto, con la proposta):
  1. **Dominio per la 1.0:** **deciso da Matteo (3/12): prima della 1.0**, «in maniera perfetta e sicura», con le prove di sicurezza (Task 8 del piano, thread F). Lo compra il 4/12; i suoi passi sono in `handoff/tappa-12/PASSI-dominio.md`. La prova reale si fa dopo, sulla 0.19.0 con il dominio.
  2. **Account veri nella prova:** **deciso da Matteo (3/12):** dopo il dominio collega tutti gli account che gestisce e inizia a usare Feedway in produzione; la prova reale usa quelli.
  3. **Accesso avanzato e App Review di Meta:** **deciso da Matteo (3/12): (a)**, uso privato, senza App Review; l'app resta in Live con accesso standard (in Sviluppo i post di Facebook non si vedono da fuori, D-119). Vendita e App Review sono un lavoro a parte dopo la 1.0.
  4. **Ripristino su una seconda VPS** (CS9, RNF-09): (a) sì, su una VPS temporanea, circa un'ora (proposta); (b) no, il requisito resta «provato sulla stessa VPS».
  5. **Android** (CS10, «Condividi verso Feedway»): (a) sì, se c'è un telefono Android (proposta); (b) no, resta non verificato.
  6. **Mittente e oggetto delle email d'invito** (D-146 punto 11): «Feedway» come oggi (proposta) o il nome dell'agenzia.
  7. **ADR 022** (D-130 punto 2): accettarla com'è (proposta).
  13. **Dove sta il pannello con il dominio:** **deciso da Matteo (3/12): `app.dominio` da internet**, per far entrare i soci dell'agenzia senza Tailscale: Cloudflare Tunnel con Cloudflare Access davanti, il web che controlla il gettone di Access, secondo fattore per tutti. Le passkey si rifanno una volta. (Proposta era `app.dominio` solo da Tailscale.)
- **Scelte provvisorie** (tecniche):
  8. **Due rilasci:** 0.18.0 con la guida della prova reale completa, poi 1.0.0 dopo le correzioni e la revisione di fine tappa; la PR #444 (0.17.1) diventa la 0.18.0.
  9. **Renovate:** better-auth (#71) nel Task 2; Node 26 (#383) e Postgres 19 (#384) dopo la 1.0 (Node 24 è supportato fino ad aprile 2028; Postgres a una versione maggiore si porta con backup e ripristino e una guida sua).
  10. **Icone sul telefono:** prima la causa con il telefono di Matteo, poi la correzione con un test.
  11. **Decisioni aperte riordinate** nel Task 3: ogni voce tolta, passata alla guida della prova, spostata in `docs/dopo-la-1.0.md` o lasciata se aspetta Matteo. Le scelte provvisorie mai contestate da Matteo nelle prove dalla 0.10 alla 0.17 si considerano confermate: approvando il piano Matteo lo conferma, e può tirarne fuori una qualsiasi.
  12. **Cancellazione dei dati di un account:** resta a mano, ma l'SQL del runbook va in un file provato da un test d'integrazione (P3 del piano). **Fatto** (Task 2): `scripts/sql/erase-social-account.sql` con `erase-social-account.int.test.ts`. Scelte provvisorie: il test è Vitest d'integrazione con `psql` 18 vero (più semplice di un `.bats`, che qui ha solo lo stub di docker); l'account e l'agenzia sono i soli parametri (il collegamento si legge dall'account); oltre al runbook di prima il file si ferma anche con una destinazione `ready` (preparata, esce entro 15 minuti) e con un'altra destinazione dello stesso post in pubblicazione o in verifica, e rifiuta un account di un'altra agenzia; un post che tiene altre destinazioni prende lo stato che gli danno (la regola di `postStatusFromTargets`, rifatta in SQL per i soli stati finali che restano), invece di restare com'era (revisione di sicurezza). Le righe delle programmazioni in blocco confermate (`bulk_imports.rows`) che possono tenere l'id o il nome dell'account sono in [dopo la 1.0](dopo-la-1.0.md), «Clienti, profili e agenzie».
  14. **Dominio, scelte tecniche del piano (P4, Task 8):** pagine pubbliche (link del cliente, link di caricamento, `/mcp`) su `pub.dominio` con Cloudflare Tunnel; **i file per Meta (`/m/*`) restano su Funnel** con una variabile nuova `MEDIA_URL`, perché nessuno li vede, sono già provati con Meta, restano cifrati fino alla VPS e i termini del CDN di Cloudflare escludono i video sul piano gratuito; il vecchio host di Funnel rimanda i link del cliente già mandati; gli agenti si ricollegano. Alternativa: tutto sul tunnel, con il rischio dei termini sui video.
- **Lato Matteo, entro l'8/12:** pubblicare l'app OAuth Google «backup-vps» e rifare il collegamento di rclone (`rclone config reconnect gdrive:`), altrimenti Backrest e la copia delle copie di Feedway su Drive si fermano (piano, «Prima di partire»).
- **Da provare nella prova reale** (riordino del Task 3, 3/12/2026): i «non verificato» delle voci chiuse che la prova della 0.18.0 può toccare. La guida del Task 5 ne fa un passo ciascuno; ciò che resta non provato va in [dopo la 1.0](dopo-la-1.0.md), «Verifiche da fare quando capita».
  - **Tipi di post su Meta vera:** foto ritagliata con il riquadro spostato (D-61) e con le bande (D-107); carosello con un video, annotando durata, peso, proporzioni e fps (D-55); reel con la copertina da un fotogramma e con una caricata (D-60, `thumb_offset` e `cover_url`; su Facebook la copertina è verificata dalla 0.14.0); storia (D-107); una HEIC 4:5 piccola dentro la tolleranza (D-120); la foto vera di una Pagina (D-34); la versione della Graph API che Meta usa davvero (D-36); i tempi di Meta delle righe dei tentativi, per RNF-02 (D-148 D punto 1).
  - **Rimaste da D-82:** rete giù durante il salvataggio; un secondo utente Editor; video da Android e un file da 50 MB su 4G debole (D-27, D-29); lo zip da 2–3 GB e cartella e zip dall'iPhone (D-110); tastiera nell'editor, anteprima scura e le ricerche dei post, di Utenti e della nota sull'iPhone (D-102); Firefox e Safari al computer, anche per «Stampa o salva PDF» (D-98, D-136).
  - **Dalle tappe 9 e 10:** un foglio CSV o Excel salvato davvero da Matteo (D-123 punto 31); la griglia di Instagram con post usciti veri, carosello e reel compresi (D-123 punto 32); «Copia» del link del cliente dal telefono (D-136); nessuna agenzia chiamata `stampa` sulla VPS (D-136, Task 7).
  - **Dalla 0.16.0:** con una chat, «eliminalo» su una bozza e «annulla» dopo una programmazione in blocco (D-146 punti 2 e 3); logo delle email su Gmail senza righine (D-146 punto 5); icona sulla Home con le icone scure dell'iPhone (D-146 punto 6).
  - **Scelte 4 e 5 qui sopra:** il ripristino su una VPS nuova (D-148 R) e Android con «Condividi verso Feedway» (D-136), se Matteo le sceglie.
- **Guida della prova reale** (Task 5, 3/12/2026): `handoff/tappa-12/GUIDA-prova-0.18.0.md`, nella cartella condivisa del progetto. Ogni CS1–CS11 e ogni riga di «Da provare nella prova reale» ha un passo con l'esito atteso; parte dai controlli di `docs/runbooks/messa-in-produzione.md`. Scelte provvisorie della guida:
  - le scelte 1–5 qui sopra sono rami della guida («Se hai scelto…»); senza una risposta vale la proposta, e i clienti veri della prova sono segnaposti che Matteo compila (tabella 0.1);
  - le prove che provocano errori, riavvii o «Riprova» (CS3, CS4) si fanno solo sui profili di prova; sui profili dei clienti veri esce solo il reel di CS1, concordato con loro;
  - CS4 si prova con `worker`, `web` e `postgres` riavviati durante una pubblicazione vera; `mcp`, `backup` e i due Tailscale non pubblicano e restano provati dai test (il passo dell'errore ferma comunque `tailscale-public`);
  - la seconda VPS (scelta 4) gira con `META_MODE=dry-run`, nomi Tailscale nuovi, le uscite verso Telegram e le porte SMTP bloccate (`DOCKER-USER`) prima del ripristino e il worker fermato subito dopo, perché la VPS in uso resta accesa (stessi bot Telegram, stessi post programmati) e `restore.sh` riavvia anche il worker;
  - l'agenzia di prova di CS11 si sospende alla fine (`fw suspend-organization`): un comando per cancellarla non c'è (specifica §15.7);
  - il file SQL della cancellazione si prova sulla VPS solo senza conferma (`ROLLBACK`), su un account scollegato.
- **Stato:** aperta; 1–3 e 13 decise da Matteo, 4–7 aspettano Matteo, 8–12 e 14 provvisorie.

## Correzioni dopo la prova della 0.17.0

### D-148 I · Correzioni dopo la prova della 0.17.0: scelte provvisorie

- **Origine:** esiti della prova della 0.17.0 (2–3/12/2026, `handoff/tappa-11/ESITI-prova-0.17.0.md`) e punti bassi 6, 7, 9 della revisione finale.
- **Scelte provvisorie** (Matteo può cambiarle):
  1. **Chiavi post-quantum di age 1.4 (`age1pq1…`):** Feedway non le accetta e lo dice (configurazione del backup, `keys.sh`, `restore-check.sh`, `restore.sh`), con il comando giusto: `age-keygen -pq=false`. Runbook «Chiave persa» aggiornato. Alternativa: accettarle, ma serve age 1.4 nell'immagine e sulla VPS (Debian ha la 1.1.1) e la chiave pubblica diventa di circa 1.950 caratteri.
  2. **Backup fallito:** un giro non riuscito non toglie più copie (la rotazione la fa solo un giro riuscito; un giro fallito che ha scritto la sua copia ruota solo oltre 14 copie giornaliere, così le notti che falliscono di seguito non riempiono il disco) e `last_success` che non si scrive è `write_failed`, non `unexpected`. Alternativa scartata: scrivere la copia in `daily/` solo dopo `last_success` (la copia è buona anche se il segno non si scrive).
  3. **Istanze vecchie del worker in Stato:** il controllo di ogni minuto toglie un'istanza ferma da 2 minuti quando un'altra dello stesso processo, nata dopo il suo ultimo battito, batte (un riavvio o un aggiornamento). Due worker accesi insieme restano visibili: se uno si ferma resta rosso. Vale anche per il servizio di backup.
  4. **Disco come `df`:** il totale lascia fuori i blocchi riservati a root, quindi la percentuale coincide con `df` e il totale è più basso della colonna «Size» (per esempio «69 GB liberi su 98 GB» invece di «su 103»). L'avviso al 90% usa la stessa misura.
  5. **«stanotte» e «domani»:** «stanotte alle 03:10» da mezzogiorno in poi e dopo mezzanotte, «domani alle 03:10» la mattina; deciso sul calendario del fuso, quindi uguale su ogni dispositivo.
  6. **Stato:** la riga «Servizio di backup» c'è sempre («In funzione, 20 secondi fa»); la versione è sotto ogni worker; dimensione e file stanno sulla riga «Ultimo backup riuscito»; con il servizio fermo, la richiesta di backup dice che parte quando riparte (punto 9).
  7. **Avviso del backup non riuscito:** dice il motivo, con le stesse frasi della pagina Stato; per il backup mancante, «Nessun backup riuscito nelle ultime 26 ore».
  8. **Tailscale:** `/run/tailscale` in tmpfs nei due container, così `tailscale status`, `serve status` e `funnel status` funzionano senza `--socket` (provato con l'immagine in uso: «Logged out» invece di «dial unix … no such file»).
  9. **Account per nome negli strumenti MCP:** si cerca solo tra gli account attivi (quelli che `list_accounts` mostra) e un nome con «@» davanti cerca solo tra i nomi utente Instagram. La causa probabile del doppione era un account vecchio, scollegato, con lo stesso nome utente.
  10. **Punto 6:** un file della libreria fermo per più di 10 minuti conta come non copiato e il giro va avanti; lo stream del file si chiude. Dopo 3 file fermi di seguito lo storage conta come giù: il resto non si prova e il giro finisce non riuscito.
  11. **Punto 7:** `restore-check.sh` fallisce se la copia non ha regole RLS o ne ha più del database in uso; se ne ha meno (copia di prima di un aggiornamento) la prova riesce con un avviso.
- **Non riprodotto:** le icone come quadrati neri sul telefono, con «An unknown error occurred when fetching the script». In locale, con il build di produzione e il telefono emulato, `sw.js` risponde 200, il service worker si registra (test `pwa.spec.ts`) e le icone di Stato si vedono. Alla prossima prova: modello e browser del telefono, `chrome://serviceworker-internals` (o «Cancella dati del sito» e ricarica) e uno screenshot della console.
- **Non un difetto:** il nuovo accesso dopo il riavvio della VPS e l'aggiornamento è con ogni probabilità un limite del browser integrato usato nella prova: le sessioni stanno nel database, durano 12 ore senza uso e il ripristino le ha tenute.
- **Stato:** scelte provvisorie; da guardare alla prova della 0.18.0.

## Sito pubblico

### D-122 · Sito pubblico: cosa aspetta Matteo

- **Origine:** sito pubblico con la landing e l'informativa privacy (D-119 (b), 23/11), pubblicato su `https://feedway.pages.dev` (PR #320 e #322) e rivisto nella tappa 10, Task 10. Il resto della voce (pubblicazione da `site-deploy.yml`, anteprime delle PR, controllo `site`, tema, testi, informativa e termini rivisti con i requisiti di Meta e l'art. 13 del GDPR, copie di sicurezza nell'informativa) è fatto; i lavori rimandati sono in [dopo la 1.0](dopo-la-1.0.md), «Sito, dominio e documenti legali».
- **Aspettano Matteo:**
  1. **Dominio ed Email Routing:** senza un dominio proprio il modulo «Richiedi una demo» non manda l'email (invio **non verificato**: le funzioni di Pages con il binding `send_email`, ADR 016) e gli indirizzi restano quelli di `pages.dev`. Si decide con la scelta 1 di D-149.
  2. **Partita IVA, indirizzo e note legali:** se Feedway si offre come attività, vanno nel piè di pagina e in `controllerDetails` di `apps/site/app/legal.ts` (art. 35 del DPR 633/1972, art. 7 del D.Lgs. 70/2003; specifica §14.5); servono anche per la verifica dell'azienda su Meta. **Foro:** «foro di Salerno» non esclude gli altri fori di legge; se lo vuole esclusivo va scritto «foro esclusivo» e approvato per iscritto nel contratto (art. 1341 c.c.).
  3. **Da controllare:** la regione del server Oracle (se è nell'UE va scritta nell'informativa e nella risposta «Dove stanno i dati?» della landing); l'accordo sul trattamento dei dati con Oracle e Sweego (di solito nelle loro condizioni); se Tailscale aderisce al Data Privacy Framework o usa le clausole tipo.
  4. **Prima della prima agenzia vera:** il contratto con l'agenzia (prezzi, livelli di servizio, limiti di responsabilità, clausole da approvare per iscritto) e l'**accordo sul trattamento dei dati (DPA, art. 28 GDPR)** con i sub-responsabili e l'istruzione su come gestire le richieste di cancellazione che arrivano a noi; informativa e termini da far rileggere a chi segue Matteo sulla privacy (la revisione del 23/11 non è un parere legale).
  5. **Cloudflare Web Analytics:** oggi niente statistiche e l'informativa lo dice; se le vuole, si accendono e si scrive nell'informativa.
  6. **«Accedi» sul sito:** nascosto (`SITE.signInUrl` vuoto) finché il pannello è dentro Tailscale.
  7. **Testi della landing senza «In arrivo»:** la frase della prima schermata e la descrizione per i motori di ricerca («Clienti, team, piano editoriale, attività e pubblicazioni») e il riquadro decorativo del problema. Si possono riformulare o lasciare finché il sito non serve alla promozione; da guardare prima dell'App Review (D-149 scelta 3), perché Meta guarda il sito.
- **Scelta provvisoria che resta** (era il punto 9):
  - **Tempi nell'informativa:** risposta alle richieste entro un mese, cancellazione dei dati di Meta entro 30 giorni, richieste di demo tenute al massimo 12 mesi nella casella. **La cancellazione oggi è a mano**, con la procedura `docs/runbooks/cancellazione-dati.md`; dalla tappa 12 (Task 2) l'SQL è il file `scripts/sql/erase-social-account.sql`, provato da un test d'integrazione con `psql` vero (resta da lanciare la prima volta sulla VPS, senza conferma). Un comando nel pannello per scollegare un account e cancellarne i dati, foto del profilo compresa (oggi si toglie a mano dalla cartella dei media), resta da fare. Le richieste sui diritti hanno risposta «entro un mese», prorogabile di due (art. 12 GDPR, revisione del 23/11). Il pannello non ha un comando per scollegare un account: la sincronizzazione segna come inattivi gli account che spariscono e un codice revocato resta cifrato nel collegamento, quindi l'informativa dice che restano inattivi finché qualcuno non ne chiede la cancellazione. La procedura riporta in bozza i post rimasti senza destinazioni e si ferma se una pubblicazione è in corso. **Cancellazione di un'agenzia intera:** non c'è (specifica §15.7, nella 2.0); l'informativa e i termini dicono «come previsto dall'accordo», quindi oggi va fatta a mano.
- **Stato:** aperta per i punti 1–7.

## Statistiche e report

### D-150 · Statistiche e report prima della 1.0

- **Origine:** richiesta di Matteo del 3/12/2026; piano `docs/superpowers/plans/2026-12-04-statistiche.md` («Scelte»).
- **Servono da Matteo** (con la proposta, che vale finché non risponde): 1. report PDF per il cliente, con i loghi, un mese per volta; 2. statistiche non visibili dal link del cliente nella 1.0; 3. numeri del report (follower, visualizzazioni, copertura, interazioni, visite e clic, post pubblicati, 5 post migliori, andamento, confronto col mese prima); 4. chi vede il cliente vede le statistiche; 5. un commento facoltativo dell'agenzia nel report; 6. niente dati demografici nella 1.0.
- **Scelte provvisorie** (tecniche): raccolta ogni notte alle 05:00 e storico recuperato al primo giro; riletture dei post a 1 ora, 1, 7 e 28 giorni, storie a 20 ore; anche i post usciti fuori da Feedway; report con il foglio di stampa A4 come la tappa 10; grafici SVG senza librerie nuove; permessi nuovi `instagram_manage_insights` e `read_insights` (non verificati con l'accesso standard).
- **Lato Matteo:** rigenerare il token dell'utente di sistema con i due permessi nuovi e incollarlo nel pannello (Task S1).
- **Stato:** aperta.
