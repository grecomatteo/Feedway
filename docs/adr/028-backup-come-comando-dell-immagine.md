# ADR 028 · Il backup come comando dell'immagine

| | |
|---|---|
| **Stato** | Accettata |
| **Data** | 2026-12-01 |
| **Specifica** | §16.3, §16.4, §16.6; piano 11 P1–P3, Task 1 e 2 |

## Contesto
La specifica (§16.3) disegnava un container `backup` a sé, con un'immagine sua, che ogni notte fa un `pg_dump` coerente in `BACKUP_DIR`, lo cifra con `age`, lo ruota e scrive `last_success`. Fino alla tappa 10 non c'era: `install.sh` genera la chiave, ma nessuno fa le copie (D-33).

Un'immagine a sé (per esempio `postgres:18` con uno script di shell e `cron`) vorrebbe dire:
- una seconda immagine da costruire, firmare, analizzare con Trivy e aggiornare con Renovate;
- la logica (orario nel fuso dell'agenzia e cambi d'ora, rotazione, prova del ripristino, righe per la pagina Stato) in shell, senza i test di Vitest che proteggono il resto;
- la copia della libreria (Task 2) da rifare in shell, per il disco e per S3, fuori dalla porta `Storage`.

## Decisione
**Il backup è il comando `backup` dell'immagine dell'app**, accanto a `web`, `worker`, `mcp`, `migrate` e `cli` (`docker/entrypoint.sh`, `apps/worker/src/backup/main.ts`, lo stesso bundle esbuild del worker).

- È un processo Node che resta acceso: ogni minuto guarda l'ora (03:10 di `TZ_DEFAULT`, con le funzioni di `domain/src/time/`) e le richieste di «Fai un backup adesso» (`backup_requests`); un lucchetto consultivo di Postgres impedisce due giri insieme.
- Si collega come `postgres`, l'unico ruolo che legge le righe di ogni agenzia: `pg_dump` legge oltre la RLS, che nella copia resta forzata (`FORCE ROW LEVEL SECURITY` e le politiche sono nel dump, e la prova di ripristino le conta). Il servizio riceve solo il suo segreto `database_backup_url` (la connessione come `postgres`, un file dell'uid 10001 come gli altri segreti dei container dell'app, scritto da `install.sh` e aggiunto da `update.sh`: `postgres_password` è dell'uid 70) e la chiave pubblica `BACKUP_AGE_RECIPIENT`: nessun segreto dell'app.
- Un giro: conta le righe delle tabelle principali e le politiche RLS ed esegue `pg_dump -Fc` dalla **stessa istantanea** (`pg_export_snapshot`), con `nice`; ripristina il dump in un database temporaneo (`app_restore_check`) e confronta, se il disco ha spazio per una seconda copia; cifra con `age` in `BACKUP_DIR/.tmp/` e rinomina in `daily/`; i collegamenti fisici in `weekly/` e `monthly/` (rclone li porta come file separati, i simbolici li salterebbe); ruota 7/4/3 contando le copie, mai per età, così l'ultima buona resta anche dopo una settimana di giri falliti; scrive `last_success` e una riga in `backup_runs`.
- Il dump in chiaro sta sul volume `backup-work` (fuori da rclone), mai in `BACKUP_DIR` né in `/tmp` (in memoria, conterebbe nei 256 MB).
- Gli strumenti di sistema stanno nello stadio `media-tools` del `Dockerfile`: `postgresql-client-18` dal repository PGDG (la Debian 12 della base ha solo la 16; la versione principale è fissata, le minori seguono il repository come gli altri pacchetti Debian; la chiave del repository è `docker/pgdg.asc`, presa dall'immagine ufficiale `postgres:18-bookworm`, impronta `B97B 0AFC AA1A 47F0 44F2 44A0 7FCC 7D46 ACCC 4CF8`) e `age` di Debian. La CI fa girare i test d'integrazione con quegli stessi programmi (`scripts/ci/media-tools.sh`).
- L'allarme non dipende dal container di backup: il controllo del web di ogni minuto (`watchBackup`, accanto a `watchWorker`) scrive `system.backup_failed` per ogni giro fallito e quando manca un giro riuscito da 26 ore.

## Alternative scartate
- **Immagine a sé con shell e `cron`:** per i motivi del Contesto.
- **Il lavoro come coda del worker (pg-boss):** il worker ha 2 GB e 1,5 CPU per le conversioni e non deve avere la password di `postgres`; un backup che gira nel processo che pubblica i post ne rallenta l'uscita. Un processo a sé, con 256 MB e 0,25 CPU, resta separato anche nei permessi.
- **`pg_dump` come `app_migrator`:** è il proprietario delle tabelle, ma la RLS forzata vale anche per lui: il dump sarebbe vuoto o filtrato. Togliere `FORCE` per il backup è escluso (piano generale §8, punto 7).

## Conseguenze
- La specifica §16.6 («un'immagine con quattro comandi») diventa sei comandi; §16.3 e §16.4 descrivono il servizio come sopra.
- L'immagine cresce del client di Postgres e di `age` (qualche MB); Trivy li analizza con il resto.
- Le installazioni che ci sono ricevono il servizio con l'aggiornamento: `update.sh` (dalla versione che lo contiene) crea `BACKUP_DIR` per l'utente 10001 e scrive il segreto `database_backup_url` dalla password di `postgres`. Il primo aggiornamento alla 0.17.0 gira con lo `update.sh` della 0.16, che non lo sa fare: la guida della prova lo fa fare a mano prima.
- Le prove di ripristino raddoppiano per qualche minuto lo spazio del database: il giro controlla prima lo spazio libero e, se manca, salta la prova e lo scrive (`restore_check_skipped`).
- Un giro non resta appeso: ogni programma (`pg_dump`, `pg_restore`, `age`) si ferma dopo 2 ore, e `pg_dump` aspetta al massimo 2 minuti il lucchetto di una tabella (una migrazione in corso). Il giro fallisce e il lucchetto del backup si libera.
- Ciò che un giro interrotto lascia (il dump in chiaro, il database della prova) si toglie all'avvio del servizio, non alle 03:10 dopo; il database della prova accetta solo `postgres` (`REVOKE ALL … FROM PUBLIC`). Un giro notturno interrotto si rifà quando il servizio torna.
- Il testo d'errore di un giro (`backup_runs.error_text`, letto dal lato piattaforma) tiene solo le righe d'errore dei programmi: le righe `DETAIL` e `CONTEXT` di Postgres, che citano le righe delle agenzie, vanno solo nei log.
- Rischi accettati: chi prende il container del backup ha il superutente (è il suo lavoro, ed è l'unico servizio con quel segreto, senza rete verso fuori); `pg_restore` come `postgres` esegue le funzioni dei vincoli scritte da `app_migrator`, già fidato come le migrazioni.
