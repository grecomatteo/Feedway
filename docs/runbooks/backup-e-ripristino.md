# Backup e ripristino

Come Feedway fa le copie di sicurezza, come salvare le chiavi che servono per riaprirle, come portarle su Google Drive, come provarle ogni mese e come rimettere tutto a posto, anche su una VPS nuova. Specifica §16.4, ADR 028, piano della tappa 11 (Task 1 e 2).

## Cosa fa Feedway da solo

Il servizio `backup` (un container del compose) ogni notte alle 03:10, ora di Roma:

1. copia il database con `pg_dump`, lo ripristina in un database di prova e controlla che righe e politiche RLS tornino;
2. cifra la copia con la chiave pubblica di `age` e la mette in `BACKUP_DIR/daily/`; la prima copia buona della settimana (da domenica) e del mese ha un collegamento fisico anche in `weekly/` e `monthly/`;
3. tiene 7 copie giornaliere, 4 settimanali e 3 mensili; le altre le cancella;
4. copia i file della libreria in `BACKUP_DIR/library/`, cifrati uno per uno: solo quelli nuovi o cambiati; un file tolto dalla libreria resta 30 giorni;
5. scrive l'ora dell'ultimo giro riuscito in `BACKUP_DIR/last_success` e una riga in `backup_runs`.

Se un giro fallisce, o se non c'è un giro riuscito da 26 ore, l'amministratore della piattaforma riceve l'avviso «Backup non riuscito» (email e bot della piattaforma). «Fai un backup adesso» fa un giro entro un minuto.

La cartella `BACKUP_DIR` (in `.env`, di solito `/srv/backups/feedway`):

| Cosa | Contenuto |
|---|---|
| `daily/`, `weekly/`, `monthly/` | `feedway-AAAA-MM-GG-HHMM.dump.age`: il database, cifrato |
| `library/` | `org/…/<file>.age`, `users/…/<file>.age` e `index.json` (percorso, dimensione e data di ogni file: identificativi, nessun nome né contenuto) |
| `last_success` | l'ora dell'ultimo giro riuscito |
| `.tmp/` | file in scrittura: **non va copiata** |

I file sono leggibili da tutti (0644, cartelle 0755): sono cifrati, e così l'utente di rclone li legge senza `sudo`. Il dump in chiaro esiste solo per qualche minuto nel volume `backup-work`, che non va mai copiato.

## La chiave

`install.sh` crea la coppia di chiavi di `age` e mostra la **chiave privata una volta sola** (`AGE-SECRET-KEY-1…`). Va tenuta fuori dalla VPS, nel gestore di password. La pubblica (`age1…`) è in `.env` come `BACKUP_AGE_RECIPIENT`. Sulla VPS la chiave privata non c'è mai: gli script la leggono dallo standard input e la dimenticano.

## Le chiavi dei dati

Nel database i token di Meta, gli App Secret, i bot Telegram, la password SMTP e la 2FA sono cifrati con le chiavi di `secrets/` (`app_encryption_key`, `better_auth_secret` e i due file con le versioni). **Il backup non copia `secrets/`**: una copia del database, da sola, non basta per ripartire su una VPS nuova. Le chiavi si salvano a parte, nel gestore di password, accanto alla chiave privata di `age`:

```bash
sudo ./scripts/keys.sh export
```

Stampa una riga con l'impronta delle chiavi («# Chiavi di Feedway… (impronta …)») e poi un blocco di testo da `feedway-keys-v1` a `fine`, con la chiave pubblica dei backup. Copia nella nota sicura la riga dell'impronta e tutto il blocco: l'impronta serve a capire al volo se la nota è ancora quella giusta; non incollarlo in chat, in email o nella cartella dei backup.

Quando rifarlo:

- **dopo l'installazione** (`install.sh` lo ricorda alla fine);
- **dopo ogni cambio di una chiave** (`rotate-secret.sh` lo ricorda). Dopo un cambio di `app_encryption_key` tieni **anche il blocco di prima per 3 mesi**: le copie del database fatte prima del cambio si aprono solo con quello. Dopo 3 mesi (l'ultima copia mensile di prima è stata tolta) puoi cancellarlo.

La prova mensile qui sotto controlla anche che le chiavi di `secrets/` aprano i dati della copia. `restore.sh` lo controlla prima di toccare qualcosa.

## Portare le copie su Google Drive con rclone

Il tuo rclone copia `BACKUP_DIR` e nient'altro di Feedway. Per esempio, ogni notte dopo le 04:00:

```bash
rclone sync /srv/backups/feedway gdrive:feedway-backup --exclude ".tmp/**"
```

- `sync` toglie da Drive le copie che la rotazione ha tolto: finiscono nel cestino di Drive per 30 giorni.
- I collegamenti fisici di `weekly/` e `monthly/` diventano file separati su Drive: è voluto.
- **Da escludere** dalle tue regole di rclone: i volumi di Docker `pgdata` e `media` (in `/var/lib/docker/volumes/`) e `backup-work`. I file della libreria arrivano già cifrati in `BACKUP_DIR/library`.

## Ogni giorno: è andato?

- Piattaforma → Stato mostra l'ultimo giro e lo spazio del disco. L'avviso del backup non riuscito (pannello, Telegram, email) dice il motivo, come la riga di Stato.
- Un giro non riuscito non toglie mai copie: la rotazione (7 giornaliere, 4 settimanali, 3 mensili) la fa solo un giro riuscito. Se il giro si ferma dopo aver scritto la sua copia (per esempio `last_success` non si scrive), le copie buone di prima restano accanto a quella nuova. Solo se le notti non riuscite si accumulano oltre 14 copie giornaliere la rotazione riparte, per non riempire il disco.
- Un file della libreria fermo per più di 10 minuti (un bucket che non risponde) conta come non copiato: il giro finisce, risulta non riuscito, e il prossimo riprova. Dopo 3 file fermi di seguito il resto non si prova.
- Dal terminale: `cat /srv/backups/feedway/last_success` e `ls -l /srv/backups/feedway/daily`.
- Se c'è un errore: `./scripts/compose.sh logs --tail 100 backup`.

## Ogni mese: la prova con la chiave (circa 5 minuti)

La prova notturna usa la copia in chiaro. Una volta al mese prova anche che **la tua chiave** apre le copie cifrate:

```bash
cd ~/feedway
./scripts/restore-check.sh --library
```

Incolla la chiave privata quando la chiede (non si vede mentre la scrivi) e premi Invio. Oppure, da un file che tieni fuori dalla VPS: `./scripts/restore-check.sh --library < chiave.txt` (da un'altra macchina: `ssh vps 'cd feedway && ./scripts/restore-check.sh --library' < chiave.txt`).

Lo script prende la copia più recente (o quella che scrivi: `./scripts/restore-check.sh feedway-2026-12-01-0310.dump.age`), la decifra in un flusso dentro un database di prova del container `postgres`, controlla tabelle e RLS, decifra 5 file a caso della libreria e ne controlla la dimensione, cancella il database di prova e scrive l'esito in Piattaforma → Stato. Esito atteso:

```text
Prova riuscita: 3 agenzie, 12 persone, 840 post, 1210 destinazioni, 2300 file; RLS forzata su 52 tabelle.
Le chiavi di secrets/ aprono i token e le password della copia.
Libreria: 5 file a caso decifrati, dimensioni giuste.
Esito registrato: lo vedi in Piattaforma → Stato.
```

«la chiave non apre questa copia» vuol dire che la chiave che hai non è quella di `BACKUP_AGE_RECIPIENT`: vedi «Chiave persa» qui sotto. «le chiavi di secrets/ non aprono i token e le password della copia» vuol dire che i file di `secrets/` sono stati cambiati a mano dopo la copia: rimetti quelli del blocco salvato (`sudo ./scripts/keys.sh import --replace`) o, se il blocco è vecchio, rifai la prova dopo il backup della notte.

Subito dopo un aggiornamento che aggiunge regole RLS, la copia di prima ne ha meno del database in uso: la prova riesce lo stesso e lo scrive in un avviso («è una copia di prima di un aggiornamento»). Una copia con nessuna regola, o con più regole del database, fa fallire la prova.

## Ripristino sulla stessa VPS

Quando il database o la libreria sono rovinati (un errore, una cancellazione sbagliata):

```bash
cd ~/feedway
./scripts/restore.sh                                     # la copia più recente
./scripts/restore.sh feedway-2026-11-28-0310.dump.age    # una copia precisa
```

Lo script:

1. chiede la chiave privata e la prova su un file della libreria;
2. chiede di scrivere `RIPRISTINA`;
3. ripristina la copia in un database a parte (`app_restore_incoming`), accanto a quello in uso, e controlla che le chiavi di `secrets/` aprano i suoi token e password. Se qualcosa non va si ferma qui: **il database in uso e i servizi non sono stati toccati**;
4. se ci sono pubblicazioni programmate tra l'ora della copia e adesso, dice quante sono (vedi «Dopo il ripristino») e chiede di nuovo `RIPRISTINA`;
5. ferma web, worker, mcp e backup, mette da parte il database in uso (`app_restore_previous`), mette la copia al suo posto e rimette i file della libreria (quelli già presenti con la stessa dimensione restano);
6. riavvia tutto, con le migrazioni, controlla `/api/ready` e solo allora cancella il database di prima.

Per qualche minuto il database c'è due volte: serve spazio libero almeno quanto il database (lo stesso che serve alla prova notturna). Il controllo delle chiavi prova la chiave dei dati (`app_encryption_key`), non quella della 2FA (`better_auth_secret`): con un blocco giusto sono giuste entrambe, ma se hai cambiato a mano solo `better_auth_secret` chi ha la 2FA non riesce a entrare dopo il ripristino. Ciò che è stato fatto dopo la copia va perso. I file della libreria tornano com'erano all'ora della copia del database: quelli tolti prima non tornano, quelli tolti dopo sì (il database li conosce ancora). Prima di fermare qualcosa lo script prova la chiave anche su un file della libreria. Se la libreria non torna tutta (un errore su qualche file), rilancia lo script: rimette solo quelli che mancano. Se la cancellazione di qualcuno era stata fatta dopo la copia, ripetila ([cancellazione-dati.md](cancellazione-dati.md), passo 5).

## Dopo il ripristino

Due cose sono normali e vanno sapute prima.

**I post usciti dopo la copia risultano «non pubblicati».** La copia è delle 03:10: nel database ripristinato i post usciti dopo quell'ora sono ancora «programmati», perché la copia non sa che sono usciti. Appena riparte, il worker:

- segna «non pubblicato» quelli di più di 15 minuti fa, e le agenzie ricevono un avviso per ognuno (pannello, email, Telegram);
- **pubblica di nuovo** quelli degli ultimi 15 minuti.

`restore.sh` dice quanti sono e chiede di nuovo `RIPRISTINA` prima di fermare qualcosa. Quindi:

1. Se puoi, ripristina quando nei 15 minuti prima non c'è niente di programmato (lo vedi nel calendario), o subito dopo la notte.
2. Avvisa le agenzie: i post tra l'ora della copia e il ripristino sono probabilmente già usciti, l'avviso «non pubblicato» va controllato sul profilo.
3. **Non premere «Riprova»** su un post di quella fascia prima di aver guardato il profilo Instagram o Facebook: se è già uscito, «Riprova» lo pubblica una seconda volta. Se è già uscito, lascialo così (o annullalo dal pannello); se non c'è, «Riprova».

Un ripristino che ferma le pubblicazioni di quella fascia da solo è previsto dopo la 1.0 (decisioni aperte, D-148 R).

**Arriva subito l'avviso «Backup non riuscito».** Il database ripristinato ricorda solo i giri fino alla copia, quindi il controllo di ogni minuto può credere che manchi un backup da più di 26 ore prima che il servizio finisca il suo primo giro. È normale: il giro parte da solo. Se vuoi la riga della pagina Stato subito a posto, premi «Fai un backup adesso».

## Ripristino su una VPS nuova

Servono tre cose che stanno fuori dalla VPS: la chiave privata di `age`, il **blocco delle chiavi dei dati** (`keys.sh export`, «Le chiavi dei dati» qui sopra) e le copie su Drive. Lancia tutto da una shell di root (`sudo -i`).

1. **Tailscale.** In [login.tailscale.com](https://login.tailscale.com/admin/machines) → Machines togli i nodi della VPS persa (il pannello e l'host pubblico): così la VPS nuova riprende gli stessi nomi. Prepara una chiave di autenticazione nuova (e una per l'host pubblico, se lo usi).
2. **Prerequisiti e codice**, come per la prima installazione ([installazione.md](installazione.md)): Docker, `openssl`, `age`, il clone in `/opt/feedway` e `git checkout` della versione che girava (o dell'ultima).
3. **Rimetti le chiavi, prima di `install.sh`:**

   ```bash
   cd /opt/feedway
   ./scripts/keys.sh import
   ```

   Incolla il blocco salvato e premi Invio. Lo script scrive le quattro chiavi in `secrets/` e la chiave pubblica dei backup in `.env`, così `install.sh` non ne crea di nuove. Le password del database e le chiavi di Tailscale non servono: `install.sh` le fa nuove.
4. **Installa:** `./scripts/install.sh`. Usa le chiavi nuove di Tailscale del passo 1. Non mostra una chiave di `age` nuova: quella di prima vale ancora.
5. **Scarica le copie** da Drive in una cartella della VPS leggibile ai container:

   ```bash
   mkdir -p /srv/restore
   rclone copy gdrive:feedway-backup /srv/restore --exclude ".tmp/**"
   chmod -R a+rX /srv/restore
   ```

6. **Ripristina:**

   ```bash
   ./scripts/restore.sh --from /srv/restore
   ```

   Se si ferma con «Chiavi diverse da quelle della copia», le chiavi di `secrets/` non sono quelle del blocco giusto: hai lanciato `install.sh` prima del passo 3, o la copia è di prima di un cambio della chiave. Rimetti il blocco giusto con `./scripts/keys.sh import --replace` (tiene le chiavi tolte in `secrets/replaced-…/`) e rilancia `restore.sh`. Fino a lì non ha cambiato nulla.
7. Leggi «Dopo il ripristino» qui sopra, entra nel pannello, controlla gli ultimi post e la libreria. Poi cancella `/srv/restore` e, se c'è, `secrets/replaced-…/`.
8. Rifai i passi che dipendono dalla VPS: il filtro in uscita e la scadenza della chiave di Tailscale ([installazione.md](installazione.md)), e il tuo rclone (stessa cartella `BACKUP_DIR`).

Con `STORAGE_DRIVER=s3` i file tornano nel bucket scritto in `.env`: deve esistere ed essere raggiungibile.

Le copie sono cifrate ma non firmate: `--from` si fida della cartella, e aprire una copia (anche solo per il controllo, dopo `RIPRISTINA`) esegue ciò che c'è dentro con i permessi dell'amministratore del database. Scarica solo dalla tua cartella di Drive, e se pensi che qualcuno vi abbia scritto (accesso a Google rubato) non ripristinare da lì.

**Senza il blocco delle chiavi** la copia non serve: `restore.sh` si ferma prima di toccare qualcosa, perché il worker non aprirebbe le chiavi delle agenzie e Feedway non partirebbe. Le chiavi non si possono ricavare dalla copia. Per questo il blocco va salvato subito dopo l'installazione e dopo ogni cambio di una chiave.

## Chiave persa

Senza la chiave privata **le copie non si aprono**: nessuno può decifrarle, nemmeno Feedway. Fai subito una coppia nuova, così almeno da oggi le copie sono buone:

```bash
age-keygen -pq=false  # sulla tua macchina, non sulla VPS: mostra la privata e la pubblica
```

Con age 1.4 o più nuovo (per esempio installato con `winget install FiloSottile.age`) serve `-pq=false`: senza, `age-keygen` crea una chiave post-quantum (`age1pq1…`, circa 1.950 caratteri) che l'age della VPS non conosce, e Feedway la rifiuta dicendolo. Con le versioni più vecchie `-pq=false` non esiste: basta `age-keygen`. La pubblica giusta è `age1…` di 62 caratteri e la privata `AGE-SECRET-KEY-1…`.

1. Salva la privata nel gestore di password.
2. Sulla VPS scrivi la pubblica in `.env` come `BACKUP_AGE_RECIPIENT=age1…` e lancia `./scripts/compose.sh up -d backup`.
3. In Piattaforma → Stato, «Fai un backup adesso»; il mese dopo, la prova con la chiave nuova.
4. Le copie vecchie sono inutili: quando hai 7 giorni di copie nuove puoi toglierle (`daily/`, `weekly/`, `monthly/` più vecchie del cambio). La copia della libreria si rifà da sola solo per i file cambiati: per rifarla tutta con la chiave nuova, togli `library/` e lascia girare il backup della notte (finché non lo fai, `restore.sh` si ferma prima di toccare qualcosa: la chiave nuova non apre i file vecchi).

## Spazio sul disco

La copia della libreria sta in `BACKUP_DIR/library`, di solito **sullo stesso disco** dei file veri: ogni foto e video c'è due volte, cifrato, più i file tolti negli ultimi 30 giorni. Con le copie del database (7 + 4 + 3) i backup occupano circa quanto la libreria, più 14 volte il database compresso. Lo spazio utile per i file dei clienti è quindi circa la metà del disco libero.

Per vedere a che punto sei:

```bash
df -h /srv/backups/feedway
sudo du -sh /srv/backups/feedway/library /srv/backups/feedway/daily
sudo du -sh /var/lib/docker/volumes/*_media
```

La pagina Stato mostra lo spazio del disco e la dimensione dell'ultima copia, e l'avviso del disco arriva al 90%. Lo spazio si conta come `df`: i blocchi che il disco tiene da parte per root (di solito il 5%) non entrano nel totale, quindi la percentuale è quella di `df` e il totale è un po' più basso della colonna «Size».

**Quando la libreria supera un quarto del disco**, sposta `BACKUP_DIR` su un secondo disco (un volume a blocchi del fornitore della VPS, a pagamento):

1. Crea e collega il volume seguendo la guida del fornitore, montato per esempio in `/mnt/backup` e scritto in `/etc/fstab` perché torni dopo un riavvio.
2. `./scripts/compose.sh stop backup`
3. `rsync -aH /srv/backups/feedway/ /mnt/backup/feedway/` (`-H` tiene i collegamenti fisici di `weekly/` e `monthly/`).
4. In `.env` scrivi `BACKUP_DIR=/mnt/backup/feedway`, poi `./scripts/compose.sh up -d backup` e «Fai un backup adesso».
5. Cambia la cartella del tuo rclone (`rclone sync /mnt/backup/feedway …`). Quando il giro è andato, cancella `/srv/backups/feedway`.

Non provato su una VPS vera.

## Problemi

| Cosa vedi | Cosa fare |
|---|---|
| «Backup non riuscito», `dump_failed` | Il database non risponde o la password è cambiata: `./scripts/compose.sh logs backup`; controlla `secrets/database_backup_url` (uid 10001). |
| `write_failed` | Disco pieno: libera spazio in `BACKUP_DIR`, poi «Fai un backup adesso». |
| `restore_check_skipped` | Non c'era spazio per la prova notturna: la copia c'è, non è provata. Libera spazio. |
| `library_failed`, «lo storage elenca N file invece di M» | Lo storage ha risposto con meno della metà dei file (volume non montato, bucket irraggiungibile): nessun file è stato segnato come sparito. Controlla il volume `media` o il bucket, poi «Fai un backup adesso». Se la libreria si è davvero più che dimezzata (un'agenzia grande cancellata, o il volume `media` svuotato apposta per ripartire da zero, come alla prova della 0.19.0), sposta `BACKUP_DIR/library` fuori dalla cartella (tienila finché la copia nuova non c'è) e premi «Fai un backup adesso»: la copia della libreria si rifà da capo. |
| `library_failed`, «N file della libreria non copiati» | Alcuni file non si leggevano: il prossimo giro li riprova. Se resta, guarda i log. |
| `restore.sh`: «Chiavi diverse da quelle della copia» | Le chiavi di `secrets/` non aprono i dati della copia: vedi «Ripristino su una VPS nuova», passo 6. |
| `restore.sh`: «Il database di prima è in app_restore_previous…» | Il cambio di nome non è riuscito a metà. Con i servizi fermi: `./scripts/compose.sh exec -T postgres psql -U postgres -d postgres -c "alter database app_restore_previous rename to app"`, poi rilancia lo script. |
| `restore.sh` si ferma dopo il riavvio e dice che il database di prima è in `app_restore_previous` | Feedway con la copia non riparte: guarda i log. Il database di prima resta lì finché non lo togli (`drop database app_restore_previous`) o non lo rimetti al posto di `app` come nella riga sopra, dopo aver tolto `app`. |
| Dopo un ripristino il worker non parte e il log dice `encryption keys do not open the stored values` | Come sopra: rimetti il blocco giusto con `./scripts/keys.sh import --replace` e `./scripts/compose.sh up -d`. |
| Nessun avviso ma `last_success` vecchio | Controlla che il servizio giri: `./scripts/compose.sh ps backup`. |
