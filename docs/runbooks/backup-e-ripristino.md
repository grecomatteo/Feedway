# Backup e ripristino

Come Feedway fa le copie di sicurezza, come portarle su Google Drive, come provarle ogni mese e come rimettere tutto a posto, anche su una VPS nuova. Specifica §16.4, ADR 028, piano della tappa 11 (Task 1 e 2).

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

## Portare le copie su Google Drive con rclone

Il tuo rclone copia `BACKUP_DIR` e nient'altro di Feedway. Per esempio, ogni notte dopo le 04:00:

```bash
rclone sync /srv/backups/feedway gdrive:feedway-backup --exclude ".tmp/**"
```

- `sync` toglie da Drive le copie che la rotazione ha tolto: finiscono nel cestino di Drive per 30 giorni.
- I collegamenti fisici di `weekly/` e `monthly/` diventano file separati su Drive: è voluto.
- **Da escludere** dalle tue regole di rclone: i volumi di Docker `pgdata` e `media` (in `/var/lib/docker/volumes/`) e `backup-work`. I file della libreria arrivano già cifrati in `BACKUP_DIR/library`.

## Ogni giorno: è andato?

- Piattaforma → Stato mostra l'ultimo giro e lo spazio del disco.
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
Libreria: 5 file a caso decifrati, dimensioni giuste.
Esito registrato: lo vedi in Piattaforma → Stato.
```

«la chiave non apre questa copia» vuol dire che la chiave che hai non è quella di `BACKUP_AGE_RECIPIENT`: vedi «Chiave persa» qui sotto.

## Ripristino sulla stessa VPS

Quando il database o la libreria sono rovinati (un errore, una cancellazione sbagliata):

```bash
cd ~/feedway
./scripts/restore.sh                                     # la copia più recente
./scripts/restore.sh feedway-2026-11-28-0310.dump.age    # una copia precisa
```

Lo script:

1. chiede la chiave privata e controlla che apra la copia, **prima di toccare qualcosa**;
2. chiede di scrivere `RIPRISTINA`;
3. ferma web, worker, mcp e backup;
4. ricrea il database dalla copia e rimette i file della libreria (quelli già presenti con la stessa dimensione restano);
5. riavvia tutto, con le migrazioni, e controlla `/api/ready`.

Ciò che è stato fatto dopo la copia va perso. I file della libreria tornano com'erano all'ora della copia del database: quelli tolti prima non tornano, quelli tolti dopo sì (il database li conosce ancora). Prima di fermare qualcosa lo script prova la chiave anche su un file della libreria. Se la libreria non torna tutta (un errore su qualche file), rilancia lo script: rimette solo quelli che mancano. Se la cancellazione di qualcuno era stata fatta dopo la copia, ripetila ([cancellazione-dati.md](cancellazione-dati.md), passo 5).

## Ripristino su una VPS nuova

1. Prepara la VPS come per la prima installazione ([installazione.md](installazione.md)) e lancia `./scripts/install.sh`. La chiave di `age` che mostra **non serve**: le copie si aprono con quella vecchia.
2. Rimetti la chiave pubblica vecchia, così le copie di domani si aprono con la stessa chiave privata: in `.env` scrivi `BACKUP_AGE_RECIPIENT=age1…` (la trovi nel `.env` vecchio, oppure la ricavi dalla privata con `age-keygen -y chiave.txt`; `restore.sh` la stampa se è diversa). Poi `./scripts/compose.sh up -d backup`.
3. Scarica le copie da Drive in una cartella della VPS e rendila leggibile ai container:

   ```bash
   sudo mkdir -p /srv/restore && sudo chown "$USER" /srv/restore
   rclone copy gdrive:feedway-backup /srv/restore --exclude ".tmp/**"
   chmod -R a+rX /srv/restore
   ```

4. Ripristina da quella cartella:

   ```bash
   ./scripts/restore.sh --from /srv/restore
   ```

5. Entra nel pannello, controlla gli ultimi post e la libreria, poi cancella `/srv/restore`.

Con `STORAGE_DRIVER=s3` i file tornano nel bucket scritto in `.env`: deve esistere ed essere raggiungibile.

Le copie sono cifrate ma non firmate: `--from` si fida della cartella. Scarica solo dalla tua cartella di Drive, e se pensi che qualcuno vi abbia scritto (accesso a Google rubato) non ripristinare da lì.

## Chiave persa

Senza la chiave privata **le copie non si aprono**: nessuno può decifrarle, nemmeno Feedway. Fai subito una coppia nuova, così almeno da oggi le copie sono buone:

```bash
age-keygen            # sulla tua macchina, non sulla VPS: mostra la privata e la pubblica
```

1. Salva la privata nel gestore di password.
2. Sulla VPS scrivi la pubblica in `.env` come `BACKUP_AGE_RECIPIENT=age1…` e lancia `./scripts/compose.sh up -d backup`.
3. In Piattaforma → Stato, «Fai un backup adesso»; il mese dopo, la prova con la chiave nuova.
4. Le copie vecchie sono inutili: quando hai 7 giorni di copie nuove puoi toglierle (`daily/`, `weekly/`, `monthly/` più vecchie del cambio). La copia della libreria si rifà da sola solo per i file cambiati: per rifarla tutta con la chiave nuova, togli `library/` e lascia girare il backup della notte (finché non lo fai, `restore.sh` si ferma prima di toccare qualcosa: la chiave nuova non apre i file vecchi).

## Problemi

| Cosa vedi | Cosa fare |
|---|---|
| «Backup non riuscito», `dump_failed` | Il database non risponde o la password è cambiata: `./scripts/compose.sh logs backup`; controlla `secrets/database_backup_url` (uid 10001). |
| `write_failed` | Disco pieno: libera spazio in `BACKUP_DIR`, poi «Fai un backup adesso». |
| `restore_check_skipped` | Non c'era spazio per la prova notturna: la copia c'è, non è provata. Libera spazio. |
| `library_failed`, «lo storage elenca N file invece di M» | Lo storage ha risposto con meno della metà dei file (volume non montato, bucket irraggiungibile): nessun file è stato segnato come sparito. Controlla il volume `media` o il bucket, poi «Fai un backup adesso». Se la libreria si è davvero più che dimezzata (un'agenzia grande cancellata), sposta `BACKUP_DIR/library` fuori dalla cartella (tienila finché la copia nuova non c'è) e premi «Fai un backup adesso»: la copia della libreria si rifà da capo. |
| `library_failed`, «N file della libreria non copiati» | Alcuni file non si leggevano: il prossimo giro li riprova. Se resta, guarda i log. |
| Nessun avviso ma `last_success` vecchio | Controlla che il servizio giri: `./scripts/compose.sh ps backup`. |
