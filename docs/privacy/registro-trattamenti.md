# Registro dei trattamenti

Modello del registro delle attività di trattamento (art. 30 GDPR) per il pannello Feedway, versione 1.0. Nella 1.0 l'agenzia che installa Feedway è **titolare** dei dati del proprio team (specifica §15.7).

I periodi di conservazione sono quelli che il codice applica (`RETENTION` in `packages/domain/src/identity/privacy.ts`) e che la pagina Privacy del pannello mostra. Se cambi uno, cambia anche l'altro.

> **Da completare a cura dell'agenzia** (Matteo): i campi segnati con ✎.

## Dati del titolare

| Campo | Valore |
|---|---|
| Titolare ✎ | Ragione sociale, sede, partita IVA |
| Contatto per la privacy ✎ | Lo stesso indicato in Impostazioni → Informativa privacy |
| Responsabile della protezione dei dati ✎ | Se nominato; altrimenti «non nominato» |
| Data dell'ultimo aggiornamento ✎ | |

## Trattamenti

### 1. Account del team

| | |
|---|---|
| Finalità | Dare accesso al pannello alle persone dell'agenzia, con il ruolo giusto per ogni cliente |
| Base giuridica | Contratto di lavoro o di collaborazione (art. 6.1.b); legittimo interesse a un accesso controllato (art. 6.1.f) |
| Interessati | Owner, Admin, Member dell'agenzia |
| Dati | Nome, soprannome, email, ruolo nell'agenzia e nei clienti, fuso orario, tema scelto |
| Conservazione | Finché l'account è attivo. Eliminato dalla persona («Elimina il mio account»): anonimizzato subito. Disattivato dalla piattaforma: anonimizzato dopo 24 mesi, con avviso agli Owner 30 giorni prima |
| Destinatari | Fornitore della VPS (responsabile, art. 28) ✎ |

### 2. Accesso e sessioni

| | |
|---|---|
| Finalità | Autenticare le persone e tenere il pannello sicuro |
| Base giuridica | Legittimo interesse alla sicurezza (art. 6.1.f; art. 32) |
| Dati | Password (solo l'impronta Argon2id), passkey (chiave pubblica), segreto TOTP cifrato, codici di riserva (impronte), sessioni con IP e browser, contatori dei limiti di frequenza (IP, impronta dell'email, identificativi di persone, agenzie e collegamenti) |
| Conservazione | Sessioni: cancellate 30 giorni dopo la scadenza (scadono dopo 12 ore senza uso e al più dopo 30 giorni). Valori di verifica (link, codici): cancellati alla scadenza. Contatori dei limiti di frequenza: cancellati dopo 2 giorni senza uso; i tentativi di accesso sbagliati si dimenticano dopo 24 ore senza nuovi errori |
| Destinatari | Fornitore della VPS ✎; fornitore email per gli avvisi di sicurezza (dalla tappa 3) ✎ |

### 3. Dispositivi noti (cookie `__Host-device`)

| | |
|---|---|
| Finalità | Avvisare la persona di un accesso da un dispositivo nuovo |
| Base giuridica | Legittimo interesse alla sicurezza (art. 6.1.f); cookie tecnico (art. 122 Codice privacy) |
| Dati | Identificativo casuale del dispositivo (nessun dato personale nel cookie), browser e sistema, data dell'ultimo uso |
| Conservazione | Cookie: 400 giorni. Dispositivo in archivio: cancellato dopo 12 mesi senza uso |

### 4. Foto profilo

| | |
|---|---|
| Finalità | Riconoscere le persone nel pannello |
| Base giuridica | Consenso (art. 6.1.a): la foto è facoltativa e si toglie in ogni momento |
| Dati | Immagine ritagliata, senza metadati (posizione e fotocamera tolte al caricamento) |
| Conservazione | Finché la persona non la toglie. Foto caricate e non ritagliate: cancellate dopo 1 ora |
| Chi la vede | Solo le persone delle agenzie della persona |

### 4 bis. Foto dei profili dei clienti

| | |
|---|---|
| Finalità | Riconoscere nel pannello i profili Instagram e le Pagine Facebook dei clienti |
| Base giuridica | Contratto con il cliente (art. 6.1.b) e legittimo interesse a un pannello chiaro (art. 6.1.f) |
| Interessati | I clienti dell'agenzia: per lo più aziende; il profilo di una persona fisica, se è il cliente |
| Dati | La foto pubblica del profilo, come Meta la dà, copiata da Feedway in due formati WebP senza metadati |
| Origine | Meta (Graph API), all'importazione dell'account e a ogni sincronizzazione |
| Conservazione | Finché l'account resta nell'agenzia. Una foto nuova sostituisce la vecchia, che si cancella subito; una foto che Meta non dà più si cancella alla sincronizzazione successiva. Si cancellerà con l'agenzia (la cancellazione dell'agenzia non c'è ancora) |
| Chi la vede | Owner e Admin dell'agenzia; gli altri solo per gli account dei propri spazi. Mai dall'host pubblico |

### 4 ter. Materiale dei clienti nella libreria

| | |
|---|---|
| Finalità | Conservare e preparare foto e video che l'agenzia pubblica per i clienti su Instagram e Facebook |
| Ruolo | Feedway tratta questi file per conto dell'agenzia, che li carica per incarico dei suoi clienti: l'agenzia è titolare o responsabile verso il cliente, Feedway è responsabile (art. 28) o sub-responsabile ✎ (accordo con le agenzie da scrivere) |
| Base giuridica | Il contratto tra agenzia e cliente (art. 6.1.b), per conto del quale l'agenzia lavora; il consenso delle persone ritratte lo raccoglie il cliente o l'agenzia, non Feedway |
| Interessati | Persone ritratte nelle foto e nei video (volti, voci), persone nominate nei nomi dei file |
| Dati | Il file come caricato, le copie fatte da Feedway (copia per il feed, copia master fino a 4096 px, miniatura, anteprima e copia del video), il nome originale del file, chi l'ha caricato e quando |
| Cosa si toglie | Alle foto, nelle copie: EXIF, posizione GPS, dati della fotocamera e profili colore (convertite in sRGB). Ai video, nelle copie: i metadati del contenitore, compresa la posizione. L'originale di una foto si cancella appena la copia è pronta; l'originale di un video resta, perché la copia si rifà da lì |
| Esposizione pubblica | Solo le copie da pubblicare, all'indirizzo `/m/<token>` dell'host pubblico, perché Meta le scarica senza accesso. Il token è casuale e non si ricava dal file; l'host pubblico non elenca nulla e chiede ai motori di ricerca di non indicizzare (`robots.txt`). Un file cancellato sparisce subito da `/m/`; una CDN davanti può tenerlo al più un'ora. Con il dominio foto e copertine passano da Cloudflare (responsabile del trattamento, in chiaro al suo interno, senza copia in cache), i video da Tailscale Funnel (cifrati fino alla VPS) |
| Dove stanno | Sul disco della VPS (`STORAGE_DRIVER=local`) o in un bucket S3 compatibile ✎ (fornitore e regione, se scelto) |
| Conservazione | Finché l'agenzia non cancella il file o la cartella: allora file e copie si cancellano subito. File non in libreria, dopo la pubblicazione: `MEDIA_RETENTION_DAYS` (7 giorni), resta la miniatura (dalla tappa 7). Caricamenti interrotti: 24 ore. Si cancellerà con l'agenzia (la cancellazione dell'agenzia non c'è ancora) |
| Copie di sicurezza | Ogni notte, cifrate file per file con `age` in `BACKUP_DIR/library` (tutti i file: originali, copie, loghi, foto delle persone e degli account); un file tolto dalla libreria resta nella copia 30 giorni (§7) |
| Chi la vede | Le persone dell'agenzia con accesso allo spazio del cliente; Meta, per le copie pubblicate |

### 4 quater. Statistiche dei profili dei clienti

| | |
|---|---|
| Finalità | Mostrare all'agenzia e, se lo decide, al cliente come vanno i profili Instagram e le Pagine Facebook dei clienti, e farne il report (piano 12b) |
| Ruolo | Come per il materiale della libreria (4 ter): Feedway tratta questi numeri per conto dell'agenzia ✎ |
| Base giuridica | Contratto con il cliente (art. 6.1.b) e legittimo interesse dell'agenzia a misurare il proprio lavoro (art. 6.1.f) |
| Interessati | I clienti dell'agenzia: per lo più aziende; il profilo di una persona fisica, se è il cliente |
| Dati | Solo **numeri aggregati** come Meta li dà: follower, visualizzazioni, copertura, interazioni, visite e clic del profilo, per giorno e per periodo; per ogni post o storia i suoi numeri, il tipo, la data, l'indirizzo pubblico e un'anteprima (WebP 256 px senza metadati). **Mai** chi segue, chi ha visto o chi ha interagito, mai dati demografici (specifica §15.7, scelta 6) |
| Origine | Meta (Graph API, permessi `instagram_manage_insights` e `read_insights`): ogni 6 ore per l'account, poi i post a 1 ora, ogni 6 ore nella prima settimana, a 14 e 28 giorni e una volta al mese fino a 2 anni; le storie a 20 e 23 ore. Il primo giro legge anche lo storico che Meta dà (fino a 2 anni) |
| Conservazione | Finché l'account resta nell'agenzia: lo storico non scade (Matteo, 4/12). Si cancella con l'account (`erase-social-account.sql`, [cancellazione-dati.md](../runbooks/cancellazione-dati.md)); le anteprime che restano senza riga le toglie la pulizia notturna. Si cancellerà con l'agenzia (la cancellazione dell'agenzia non c'è ancora) |
| Copie di sicurezza | Nel backup del database e, per le anteprime, nella copia della libreria (§7) |
| Chi le vede | Chi vede il cliente nel pannello; il cliente nel suo link di sola visione solo se l'agenzia accende le statistiche per quel link (spente di serie) |

### 5. Registro attività

| | |
|---|---|
| Finalità | Sapere chi ha fatto cosa e quando; ricostruire un incidente |
| Base giuridica | Legittimo interesse alla sicurezza e alla responsabilità (art. 6.1.f; art. 5.2) |
| Dati | Autore, azione, oggetto, data, indirizzo IP. Mai password, token o testi completi |
| Conservazione | Voci: un mese (31 giorni), poi cancellate ogni notte da `maintenance.cleanup`, senza riassunto (Matteo, 1/12, specifica §15.7). Restano solo gli avvisi di anonimizzazione di un account e i loro salti, finché servono alla pulizia giornaliera. Una persona anonimizzata resta come «Utente rimosso» |

### 6. «Scarica i miei dati»

| | |
|---|---|
| Finalità | Diritto di accesso e portabilità (artt. 15 e 20) |
| Dati | I dati personali della persona e le sue voci del registro, in un archivio ZIP |
| Conservazione | 24 ore dopo che è pronto, poi cancellato |

### 7. Backup cifrati

| | |
|---|---|
| Finalità | Ripristinare il servizio dopo un guasto |
| Base giuridica | Legittimo interesse alla continuità (art. 6.1.f; art. 32.1.c) |
| Dati | Copia del database e dei file della libreria (§4 ter), esclusi i file in caricamento e gli archivi dei dati delle persone |
| Misure | Cifrati con `age` sulla VPS; la chiave privata non sta sul server ✎ (dove è custodita) |
| Conservazione | Rotazione 7 giornaliere, 4 settimanali, 3 mensili: un dato cancellato esce dall'ultima copia al massimo dopo 3 mesi (un file tolto dalla libreria dopo 30 giorni), più i 30 giorni del cestino di Google Drive |
| Destinatari | Google Drive (Google Ireland Ltd.), dove il rclone del titolare porta `BACKUP_DIR`: riceve file cifrati e l'indice della libreria (identificativi, dimensioni e date dei file, senza nomi né contenuti) |

## Misure di sicurezza (art. 32)

- Pannello raggiungibile solo dalla rete privata Tailscale, in HTTPS.
- Secondo fattore obbligatorio per Owner e Admin (l'agenzia può chiederlo a tutti); passkey.
- Separazione tra agenzie nel database (row level security su ogni tabella dell'agenzia).
- Token e segreti cifrati con una chiave per agenzia; segreti dell'installazione fuori dal codice.
- Riconferma della password o passkey prima delle azioni delicate; sessioni che scadono.
- Registro attività di ogni azione amministrativa e di sicurezza.
- Procedura per le violazioni: [violazione-dati.md](../runbooks/violazione-dati.md).

## Cookie

Solo cookie tecnici, quindi niente banner. L'elenco con durate e scopi è nella pagina Privacy del pannello, generata dal codice (`PANEL_COOKIES` in `packages/infrastructure/src/auth/cookie-names.ts`).
