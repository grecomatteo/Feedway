# Dopo la 1.0

Un elenco unico del lavoro rimandato e delle proposte nate durante le tappe 1–12, perché niente si perda dopo la 1.0. Nasce con il riordino di [decisioni aperte](decisioni-aperte.md) (piano della tappa 12, Task 3): le voci là chiuse che lasciavano un lavoro o una proposta lo hanno qui, con la loro origine. Le funzioni nuove delle versioni 1.1 e successive restano nella [specifica](superpowers/specs/2026-10-15-feedway-design.md) §18.2 e nell'[hub per l'agenzia](superpowers/specs/2026-10-29-feedway-hub-agenzia.md).

Come si usa:

- **Origine** è la voce di [decisioni aperte](decisioni-aperte.md) (il testo intero è nella versione [prima del riordino](https://github.com/grecomatteo/feedway/blob/97d2a85/docs/decisioni-aperte.md) del 3/12/2026), una revisione o una prova.
- Una riga diventa lavoro quando Matteo la sceglie: il piano della versione dopo la 1.0 la prende da qui e la toglie.
- Una richiesta nuova di Matteo durante la tappa 12, che non entra nella 1.0, si aggiunge qui con la sua proposta.

## Scelte di Matteo legate alla 1.0

Diventano lavoro di qui se Matteo sceglie l'opzione proposta nella voce D-149 di [decisioni aperte](decisioni-aperte.md).

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Dominio proprio per sito, mittente delle email e host pubblico | D-149 punto 1, D-122 | Una guida: comprare il dominio, Cloudflare per il sito ed Email Routing (il modulo «Richiedi una demo» manda email solo così), mittente SMTP verificato, host pubblico con Cloudflare Tunnel; avvisare che le passkey si rifanno e che le chat collegate e i comandi `claude mcp add` vanno rifatti (`PUBLIC_URL` cambia) | Se Matteo sceglie (a): la 1.0 gira bene con gli indirizzi di oggi |
| Accesso avanzato e App Review di Meta | D-149 punto 3, D-119 punto 3 | Verifica dell'azienda, i permessi di D-119 (più i due della copertina dei reel), un video per permesso, un modo per mostrare a Meta un pannello chiuso in Tailscale (account di prova sull'host pubblico o solo il video) | Se Matteo sceglie (a): serve solo per clienti con profili fuori dal suo Business; settimane di attesa di Meta |
| Ripristino provato su una VPS nuova | D-149 punto 4, D-148 R | Una VPS temporanea, il blocco delle chiavi e la copia scaricata da Drive, con il runbook «Ripristino su una VPS nuova» | Se Matteo sceglie (b) |
| «Condividi verso Feedway» da Android (WebAPK) | D-149 punto 5, D-136 | Provare con un telefono Android; se Chrome non crea la WebAPK dietro Tailscale, la condivisione aspetta un indirizzo pubblico del pannello | Se Matteo sceglie (b): nessun telefono Android a portata |

## Meta e pubblicazione

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| «Modifica per Facebook» su una destinazione non uscita | D-101 | (b) l'editor solo per quella destinazione, con un post nuovo che eredita il resto; oppure (c) testo e file per piattaforma su una destinazione non uscita, poi «Riprova». Oggi c'è «Duplica» | Da rivedere con Matteo dopo l'uso vero |
| Id creati da una preparazione ancora in corso quando il pannello apre un giro nuovo | D-109 «Resta aperto» | Salvarli anche dopo il giro nuovo, così si buttano; contare i tentativi di un contenitore che scade di continuo | Resta al più una foto non pubblicata o un contenitore che scade da solo |
| Doppione possibile con due post quasi uguali incerti insieme sulla stessa Pagina | D-115 punto 4 (R3) | Una ricerca che distingue i due post (per esempio un segno nel testo o nei metadati), se Meta lo permette | Caso raro, con una persona di mezzo: «Riprova» chiede già di controllare il profilo |
| Il file e la sua posizione nell'email di un file che non esce | D-74, D-130 | L'evento porta l'id e la posizione del file; l'email scrive «IMG_0233.heic, 3° file» | Oggi l'email porta il post e il link, che li mostra |
| Versioni dell'esito salvate all'uscita | D-120 (richiesta 1, punto 1) | Salvare i file di ogni destinazione quando esce, invece di ricalcolarli all'apertura | Le versioni cambiano solo se cambiano account, regole o permessi dopo l'uscita |
| Copertina presa da un fotogramma nella stampa e nel link del cliente | D-136 (Task 7) | Un'immagine della copertina dal fotogramma, servita come le altre | Oggi compare solo una copertina caricata come foto |
| Messenger tra i casi d'uso dell'app Meta | D-119 punto 1 | Toglierlo dalla dashboard dell'app | Feedway non lo usa; non cambia niente |
| Modalità dell'app letta da Meta | D-119 punto 2 | Se `app_ad_debug_info.is_app_in_dev_mode` risponde con il token dell'app, Feedway legge la modalità da solo invece dell'interruttore | Campo non documentato da Meta |
| Accesso tolto dal cliente ricordato ogni giorno | D-121 punto 11 (b) | Un `meta.reminder` al giorno finché non si ricollega | Oggi lo dice una volta `account.token_invalid` |
| Margine di 70 px sul feed come guida facoltativa nell'anteprima | D-75 | Un interruttore come «Mostra le zone coperte» | Se Matteo lo chiede |
| Tavolozza propria delle etichette (8–10 colori) | D-68 (b) | Migrazione del vincolo `labels_color`, contratto e pannello | Idea futura di Matteo; oggi i cinque temi |
| Foto 3:4 nel feed di Instagram | D-62 (b) | Accettare 3:4 se Meta vera la prende dall'API | Matteo ha scelto 4:5; si prova solo se lo chiede |

## Media e caricamento

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Tetto ai caricamenti aperti per le agenzie senza limite di spazio | D-01 | (a) un tetto all'ingombro dei caricamenti aperti per agenzia | Oggi frena il limite di frequenza; un'agenzia sola sulla VPS |
| Decodifica delle foto e delle HEIC in un processo figlio | D-02 | (a) processo figlio con limite di memoria | Un file costruito ad arte fa riavviare il worker, che lo ferma dopo 3 volte |
| SEI dei video HEVC | D-04 | (b) toglierli solo se non c'è HDR | Potrebbero portare luogo o ora; serve una prova con video veri |
| Pezzi da 8 MiB per le reti lente | D-27 (a) | Pezzi più piccoli, con una ADR che aggiorna la 021 | Solo se la prova su 4G debole mostra pezzi che non arrivano |
| Caricamento con 2–3 pezzi in parallelo | D-131 (richieste nuove) | Più pezzi dello stesso file insieme per le reti con ping alto | Richiesta di Matteo non entrata nella tappa 9 |
| iPhone in «Più compatibile» | D-30 (a) | Una riga nella guida per le agenzie: scegliere «Attuale» nel selettore di iOS | Feedway converte comunque |
| Caricamento: altro dispositivo, peso della copia, conferma doppia | D-64 | «In corso su un altro dispositivo» invece di «rimasti a metà»; peso della copia da pubblicare nel dettaglio del file; controllare perché il client cancella la sessione dopo la rete persa al primo pezzo e perché `complete` parte due volte | Niente si perde; da valutare con le correzioni del pannello |
| Tetto CPU del web e profilo sRGB incorporato | D-65 | Tenere d'occhio la mezza CPU del web con più persone; un profilo sRGB di circa 3 KB nelle copie JPEG | Nessun problema visto |
| Zip oltre 4 GB (Zip64) e ripresa dopo un ricaricamento | D-110 punto 1 | Leggere Zip64; riprendere un caricamento da zip | Oggi si carica la cartella |
| Coda dei caricamenti senza rete | D-136 (P11) | Tenere i caricamenti in coda quando la rete manca | Non prevista dalla 1.0 |
| Logo del cliente caricabile | D-136 punto 16 | Caricamento dalla pagina del cliente | Oggi è la foto del primo profilo |
| Prima bozza con la risposta persa | D-120 (Task 2, PR 1) | Un segno della scheda nel post, così una seconda bozza non nasce | Non capitato nelle prove |

## Host pubblico e link del cliente

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| File di agenzie sospese o di clienti archiviati sotto `/m/*` | D-09 | (b) servirli finché un post pubblicato li usa | Nessuna agenzia sospesa oggi |
| `/m/*` nella batteria d'isolamento | D-11 | (a) un caso dedicato nella batteria | Ci sono i 17 test di `public-host.int.test.ts` |
| ETag di `/m/*` dall'impronta del file | D-12 | (a) ETag dall'impronta invece dell'id (UUID v7 che dice l'ora) | Rischio basso |
| Limiti dell'ingresso pubblico nel database | D-148 E punto 5 | Contatori che sopravvivono a un riavvio del web | Aprirebbero una transazione a ogni richiesta |

## Clienti, profili e agenzie

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Profilo già in un altro cliente | D-15 | (a) proporre anche quelli di altri clienti, con «Sposta qui» | Oggi si toglie prima dall'altro cliente |
| «Ricollega» con due collegamenti diversi | D-16 | Evidenziare il collegamento giusto per ogni account del profilo | Caso raro |
| File di un'agenzia eliminata | D-32 | Cancellare anche `org/<id>/` dall'archivio dei file | L'eliminazione delle agenzie è della 2.0 (§15.7) |
| Comando «elimina agenzia» | Matteo, 6/12 (thread del dominio, ripartenza da zero della prova 0.19.0) | `fw delete-organization <slug>` per l'amministratore della piattaforma: cancella l'agenzia con utenti solo suoi, clienti, post, collegamenti e file (`org/<id>/`), con conferma e un backup prima; da valutare per la 0.20.0 | Per la prova Feedway riparte da zero (passo Z della guida): il comando serve dopo, per togliere un'agenzia senza svuotare tutto |
| Comando nel pannello per scollegare un account e cancellarne i dati | D-122 punto 9, piano della tappa 12 (P3) | Un'azione dell'Owner che fa ciò che fa oggi `scripts/sql/erase-social-account.sql`, foto del profilo compresa | La cancellazione resta a mano con il runbook: un comando è una funzione nuova |
| Pulizia delle programmazioni in blocco vecchie | D-149 scelta 12, tappa 12 Task 2 | Ogni notte togliere le importazioni confermate più vecchie di qualche mese: `bulk_imports.rows` (jsonb) può tenere l'id o il nome di un account cancellato, e `erase-social-account.sql` non le tocca | Cambiare un jsonb a mano è rischioso e le righe non escono dal pannello; una pulizia programmata è una funzione nuova, con un test suo |
| Conservazione dei file della libreria per agenzia | D-148 scelta 5 | (a) «Sempre», 6, 12 o 24 mesi con avviso all'Owner, oppure (c) un cestino della libreria; il Task 4 del piano della tappa 11 è pronto (migrazione `organizations.file_retention_months`) | Matteo non ha scelto («non lo so»): i file restano finché qualcuno non li elimina |

## Calendario, piano e programmazione in blocco

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Riconciliatore per un lavoro `bulk.import` perso | D-123 punto 28 | Riprendere un'importazione rimasta `running` | Non capitato |
| «Duplica e programma» una copia per transazione | D-123 punto 28 | Come fa `bulk.import`, se il blocco della programmazione pesa | Fino a 31 copie, nessun problema visto |
| «Dalla libreria» nella tabella in blocco | D-123 punto 29 | Scegliere i file dalla libreria, non solo dal computer | Non previsto dal piano della tappa 9 |
| «+» nelle teste dei giorni dell'elenco | D-123 punto 30 | Come nel mese e nella settimana | Nell'elenco c'è «Nuovo post» |
| Conferma sul link `?piano=` | D-123 punto 26 | Una conferma prima di preparare, se il link finisce in email o notifiche | Oggi lo apre solo chi può preparare |
| Calendario del cliente disegnato dal server | D-148 D punto 5 | Come «Oggi» e «Calendario» dell'agenzia | La prova di carico non lo misura |
| «Uscirà verso le …» per un post programmato a pochi minuti | Prova 0.19.0, punto 2.3.11 | Con meno di 15 minuti alla programmazione, dire che Meta prepara il post all'ora di uscita e che può uscire un paio di minuti dopo | Non è un difetto: il ritardo oltre i 60 s capita solo così |

## Notifiche e Telegram

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Avviso all'Owner quando il bot dell'agenzia è rifiutato | D-130 R10.2, D-148 | Una riga in Impostazioni → Agenzia → Telegram | Con il solo bot della piattaforma il caso non capita |
| Allarme di Telegram nel pannello | D-134 (b) | Oltre al log, un avviso nel pannello o su healthchecks.io quando il polling fallisce a lungo | Oggi solo nel log |
| «Collega Telegram» alla fine dell'attivazione dell'account | D-121 punto 16 | Il passo facoltativo di §10.4 | Si collega da Impostazioni → Notifiche; toccare l'attivazione è un rischio a sé |
| Promemoria del worker fermo | D-121 punto 17 | Ripetere «Il worker è fermo» ogni 6 ore | Oggi un avviso per ogni fermata |
| Bot della piattaforma con più amministratori | D-121 punto 15 | Controllo della versione letta, come per l'agenzia | Oggi un amministratore solo |
| Ora del battito dal database | D-121 punto 17 | `now()` del database invece dell'orologio del worker | Serve solo con più host |
| Tentativi sugli eventi dell'outbox | D-126 (R2-b) | Colonna `attempts` e «fatto con errore» dopo 5 giri, con una migrazione | Non è mai capitato |
| Notifiche push sul telefono | D-130 (landing) | Push della PWA | «In arrivo» sulla landing |
| `draftIds` nella conferma in blocco degli agenti | D-146 punto 1 | Riusare le bozze già create invece di crearne di nuove | Se le chat continuano a fare doppioni |

## Statistiche e report (resto della 1.3)

La 0.19.0 porta le statistiche per cliente, il report PDF e CSV, i numeri nel link del cliente e gli strumenti MCP (piano 12b). Resta per la 1.3 (specifica §18.5):

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Modelli di report salvati con nome e invio automatico al cliente | Piano 12b «Fuori da questa parte», specifica §18.5 | Un modello per cliente (periodo, account, sezioni, commento) e l'invio il primo del mese per email, con il PDF allegato o il link | La 0.19.0 ricorda le ultime scelte del report: basta per la prova |
| Orario migliore per pubblicare | Piano 12b, specifica §18.5 | Dai post salvati: interazioni per giorno e ora di uscita, su almeno 90 giorni; proposta nelle fasce orarie | Servono mesi di storico raccolto |
| Analisi dei concorrenti | Piano 12b, specifica §18.5 | Solo se Business Discovery di Meta basta (numeri pubblici di account altrui) | Va provato sulle API reali |
| Dati demografici dei follower | Piano 12b | Età, città e genere aggregati (`follower_demographics`), se Matteo li vuole | Altri dati da spiegare nell'informativa; Meta li dà solo sopra i 100 follower |
| Copertura di 90 giorni | Piano 12b, D-150 | Chiederla a pezzi non si può (la copertura non si somma): resta «non disponibile» oltre i 30 giorni su Instagram e i 93 su una Pagina, salvo un'API nuova di Meta | Limite di Meta |
| Grafici nell'anteprima di `get_top_posts` | Task S5 | Un'anteprima con le miniature dei post migliori, come il calendario | `get_insights` ha già la sua anteprima |

## Agenti e MCP

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Griglia di Instagram dalle chat | D-142 punto 1 | (b) uscita verso Meta per l'MCP, (c) la griglia chiesta al web o (d) solo la parte programmata | Oggi l'MCP non esce su Internet |
| Tetto di 2 GB al giorno per collegamento | D-142 punto 4 | (a) contarlo sui byte dei file arrivati dai link | Basta il tetto di spazio dell'agenzia |
| Ritaglio e copertina del reel dalla chat | Prova 0.19.0, punto 2.3.12 | Parametri del ritaglio (riquadro) e della copertina (fotogramma o file) negli strumenti dei post | Dalla chat c'è il ritaglio al centro; il resto si fa nel pannello |

## Operazioni, backup e sicurezza

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Firma delle copie di sicurezza | D-148 F (12.1), D-148 B punto 7 | (a) un manifesto firmato (minisign o HMAC) controllato da `restore.sh` prima di decifrare | Per la 1.0 basta la regola del runbook: ripristinare solo dalla propria cartella di Drive |
| Chiave S3 di sola lettura per il backup | D-148 B punto 8 | Una chiave del bucket in più, solo lettura | Serve solo con `STORAGE_DRIVER=s3` |
| Comando che ricifra la 2FA dopo un cambio del segreto di Better Auth | D-148 E punto 4 | Un comando nel web | Oggi il segreto di prima resta, o le persone riattivano la 2FA |
| Chiave nuova per un'agenzia | D-148 E punto 7 | `fw rotate-organization-key`: una chiave nuova per l'agenzia e i suoi segreti ricifrati | Serve solo se escono insieme la chiave della piattaforma e una copia del database |
| `update.sh` controlla l'immagine che compose risolve davvero | D-148 E punto 8 | Il tag con il digest in `.env` | Tocca il modo in cui gli script leggono la versione |
| Tag firmati | D-148 E punto 2 | Tag firmati con una chiave del progetto | Oggi `update.sh` lega il commit del tag al flusso di rilascio attestato |
| Ripristino che ferma le pubblicazioni della fascia persa | D-148 R punto 4 | (b) dopo un ripristino le pubblicazioni tra la copia e adesso si segnano «da controllare» invece di ripartire | Oggi lo dicono `restore.sh` e il runbook |
| Stato, Email e Integrazioni dentro il pannello | D-148 C punto 1 | Le tre pagine della piattaforma nel pannello con il menu della tavola 20 | Decisione di Matteo (2/12): tutte e tre insieme dopo la 1.0 |
| Node 26 | Renovate #383, D-149 punto 9 | Aggiornare con i test e la prova di carico | Node 24 è supportato fino ad aprile 2028 |
| Postgres 19 | Renovate #384, D-149 punto 9 | Una guida sua: backup, ripristino sulla versione nuova, prova | Una versione maggiore non si cambia nella settimana della prova |

## Sito, dominio e documenti legali

Le scelte che aspettano Matteo restano in D-122 di [decisioni aperte](decisioni-aperte.md); qui il lavoro che segue.

| Cosa | Origine | Proposta | Perché dopo |
|---|---|---|---|
| Landing sulla tela Pencil | D-122 punto 11 | Riportare la landing nuova su `design/feedway-ui-v2.pen` (computer, telefono, modulo) | Lavoro di design, non blocca il sito |
| Testi legali in `it.json` | D-122 punto 6 | Spostare informativa e termini in `it.json` paragrafo per paragrafo | Un testo legale si traduce come documento intero |
| Tavola Pencil della pagina dell'esito | D-120 (richiesta 1, punto 5) | Aggiornare la tavola dal codice in un thread con Pencil | Il prima e dopo è dal codice vero |

## Verifiche da fare quando capita

Cose non verificate su Meta vera o sulla VPS che la prova reale della tappa 12 non può provocare a comando. Quando capitano, si annota l'esito in [`docs/platforms/meta.md`](platforms/meta.md) o nel runbook e si toglie la riga.

| Cosa | Origine |
|---|---|
| Un video 4K HDR dell'iPhone copiato così com'è o convertito: colori, edit list, GOP, video a frequenza variabile | D-40 |
| Il limite di 63.206 caratteri di Facebook; più di 10 foto in un post di Facebook; se Facebook rifiuta davvero un doppione | D-47, D-48, D-50 |
| Gli errori di Meta (codici e messaggi) che le prove non hanno incontrato; un contenitore scaduto già pubblicato (R15); i `DELETE` delle foto non pubblicate; la modalità `dry-run` | D-105, D-106, D-115 |
| La ricerca di una storia di Facebook dopo un esito incerto | D-112 |
| Le attese oltre i 15 minuti (turno, rallentamento, quota) che chiudono in «Non uscito»; `public_host_off` | D-115 |
| I valori veri di `X-App-Usage` e `X-Business-Use-Case-Usage` | D-111 |
| Le ricerche dei file sotto `/m/` con Meta sotto carico | D-148 F punto 2 |
| Un post non uscito nel link del cliente, sparito dopo 24 ore | D-145 |
| `claude -p` e n8n con un token personale; un `PUT` di centinaia di MB attraverso Funnel; un link di Google Drive oltre 100 MB | D-141, D-142 |
| Un cliente che apre il link da una rete aziendale con molti utenti sullo stesso indirizzo | D-148 E |
| La durata della pulizia notturna con molti dati e l'elenco dei file della libreria con molti file | D-148 |
| Lo spostamento di `BACKUP_DIR` su un secondo disco | D-148 R punto 5 |
| Il controllo degli indirizzi delle email in uscita verso l'IP pubblico della VPS (regola `DOCKER-USER`) | runbook [email di sistema](runbooks/email-di-sistema.md) |
| Firefox e Safari al computer, anche «Stampa o salva PDF» | Prova 0.19.0, passo 15.1 (D-98, D-136) |
| Uno zip da 2–3 GB | Prova 0.19.0, passo 15.2 (D-110) |
| CS1 su 3 Instagram e 2 Pagine di clienti veri insieme (provato su 2 Instagram e 1 Pagina di prova) | Prova 0.19.0, passo 8 |
| Il codice che Meta dà per `page/videos` e per i reel di Facebook quando non scarica il file (oggi 389, dal finto Graph API; la foto ha dato 324/2069019) | Prova 0.19.0, punto 2.1.2 ([Meta](platforms/meta.md)) |
