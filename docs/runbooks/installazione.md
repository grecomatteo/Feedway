# Installazione e aggiornamento

Come mettere Feedway su una VPS, aggiornarlo e tornare alla versione precedente.

## Prerequisiti

- Una VPS Linux con **Docker 24 o successivo** e **Docker Compose v2** (il comando `docker compose`).
- `openssl` e `age` (su Debian e Ubuntu: `apt install openssl age`).
- `docker buildx` (con Docker CE c'è già; altrimenti `apt install docker-buildx-plugin`): `update.sh` lo usa per controllare da dove viene l'immagine.
- **L'utente `root`**, oppure un utente nel gruppo `docker` con `sudo` senza password: lo script dà i file dei segreti agli utenti dei container con `chown`. Se Docker richiede `sudo`, lancia con `sudo` anche `install.sh` e `update.sh`.
- Un account Tailscale con **HTTPS attivo** nella rete (impostazioni DNS di Tailscale) e una chiave di autenticazione. Una chiave **monouso** basta per l'installazione; se in futuro il volume `tailscale-state` va perso, ne serve una nuova.
- Finché il repository è privato: un modo per leggerlo dalla VPS e un accesso all'immagine (vedi sotto).

## Installazione

Finché il repository e l'immagine sono privati servono due accessi, entrambi in sola lettura:

- **Codice**: una *deploy key* di sola lettura sul repository (Impostazioni → Deploy keys) usata con un alias SSH, oppure un token. Poi `git clone git@<alias>:grecomatteo/Feedway.git /opt/feedway`. Con il repository pubblico basta `git clone https://github.com/grecomatteo/Feedway /opt/feedway`.
- **Immagine**: `docker login ghcr.io -u <utente>` con un token *classic* che ha solo `read:packages`, incollato nel terminale della VPS (mai in chat). Il token resta salvato in `~/.docker/config.json` e serve a ogni aggiornamento: revocalo quando non serve più e creane uno nuovo per il prossimo aggiornamento. Fai il login con lo stesso utente che lancia `update.sh` e senza un *credential helper* (`credsStore` in quel file): il controllo della provenienza legge il token da `config.json` e da dentro il suo container non vede gli helper.

```bash
cd /opt/feedway
git tag --sort=-v:refname | head -n 1   # l'ultima versione pubblicata
git checkout vX.Y.Z                      # quella stampata sopra, o la versione che vuoi
./scripts/install.sh
```

Le domande sono quattro: il nome host Tailscale (di solito `pannello`), la chiave di autenticazione Tailscale (non viene mostrata), l'email dell'Owner e il nome della tua agenzia. Poi lo script chiede se attivare l'host pubblico dei media: serve dalla tappa 4 per pubblicare su Meta, e si può accendere anche dopo, rilanciando lo script ([media](media.md)). Con l'host pubblico acceso chiede anche il dominio (`-` per nessuno): con il dominio servono il file delle credenziali del tunnel, il nome del team e il tag (AUD) di Cloudflare Access, come spiega il runbook [dominio](dominio.md). Il primo accesso è spiegato in [primo accesso e nuova agenzia](primo-accesso-e-nuova-agenzia.md). Alla fine lo script stampa l'indirizzo del pannello, del tipo `https://pannello.<rete>.ts.net`, raggiungibile solo dai dispositivi della tua rete Tailscale.

Lo script mostra **una sola volta** la chiave privata dei backup. Salvala subito nel gestore di password: senza di lei i backup non si possono aprire. Non viene scritta da nessuna parte sul server.

**Subito dopo, salva anche le chiavi dei dati**, nella stessa nota del gestore di password:

```bash
sudo ./scripts/keys.sh export
```

Stampa un blocco di testo (da `feedway-keys-v1` a `fine`) con le chiavi che aprono i token di Meta, le password delle email e la 2FA. Le copie del database sono cifrate con quelle chiavi: senza il blocco, su una VPS nuova Feedway non riparte ([backup e ripristino](backup-e-ripristino.md), «Le chiavi dei dati»).

Si può rilanciare senza rischi: i segreti e le chiavi che esistono già non vengono mai riscritti.

**Subito dopo: la scadenza della chiave di Tailscale.** Tailscale fa scadere dopo 180 giorni la chiave di un dispositivo entrato con una chiave di autenticazione normale: quel giorno il pannello smette di aprirsi, senza preavviso. In [login.tailscale.com](https://login.tailscale.com/admin/machines) → Machines apri il nodo del pannello (il nome host scelto sopra), poi **… → Disable key expiry**: sotto il nome compare «Expiry disabled». Se anche il nodo dell'host pubblico mostra una data di scadenza, fai lo stesso.

## Dove sono i segreti

- `secrets/` (permessi `700`, file `600`): password di Postgres, URL del database, chiave di cifratura dei dati, chiavi di Tailscale (pannello e host pubblico). **Non vanno persi né pubblicati.** Se perdi `app_encryption_key`, i dati cifrati nel database (per esempio i token) non si possono più leggere. Dopo un cambio della chiave ([cambiare i segreti](rotazione-segreti.md)) vale lo stesso per `app_encryption_keys`: i dati si aprono con la versione scritta lì.
- `.env`: solo impostazioni senza segreti (immagine, versione, indirizzo del pannello, email dell'Owner, chiave pubblica dei backup).
- Se un segreto è stato esposto: [cambiare i segreti](rotazione-segreti.md).
- Tieni le chiavi dei dati fuori dalla VPS con `sudo ./scripts/keys.sh export` (vedi sopra) e rifallo dopo ogni cambio di una chiave. È l'unica copia: il backup non le contiene, e senza di loro i dati cifrati non si leggono più. Le altre voci di `secrets/` (password del database, chiavi di Tailscale) su una VPS nuova si rifanno da sole. Su una VPS nuova rimetti il blocco con `./scripts/keys.sh import` **prima** di lanciare `install.sh`, che altrimenti crea chiavi nuove ([backup e ripristino](backup-e-ripristino.md), «Ripristino su una VPS nuova»). Il blocco sta nel gestore di password, non nella cartella dei backup né su Drive.

## Email di sistema e filtro in uscita

Dopo l'installazione imposta l'SMTP della piattaforma: senza, nessuna email parte. Nello stesso momento blocca i collegamenti dai container verso l'IP pubblico della VPS. Entrambe le cose sono in [Configurare l'email di sistema](email-di-sistema.md).

## Aggiornamento

```bash
cd /opt/feedway
./scripts/update.sh            # ultima release
./scripts/update.sh v0.2.0     # una versione precisa
```

Lo script passa alla versione indicata, scarica l'immagine, **esegue prima la migrazione del database** e solo se riesce riavvia web e worker. Se la migrazione fallisce, il pannello in esecuzione non viene toccato. Il repository deve essere pulito (nessuna modifica non salvata).

**Primo aggiornamento da una 0.1.x.** Lo script che parte è quello della versione installata, che non conosce i passi delle versioni nuove (per esempio il nome della prima agenzia e il link del primo account). Succede una volta sola. Quando ha finito, rilancia lo stesso comando con la stessa versione:

```bash
./scripts/update.sh v0.3.0     # di nuovo, ora con lo script nuovo
```

Il secondo giro non cambia la versione da cui tornare indietro: resta quella di prima dell'aggiornamento.

**Aggiornamento alla 0.17.0 (o successiva) da una versione precedente.** La 0.17.0 vuole tre file nuovi in `secrets/` (`database_backup_url`, `app_encryption_keys`, `better_auth_secrets`), che solo il suo `update.sh` sa scrivere, e controlla la provenienza dell'immagine con il suo. Lo script della versione installata si fermerebbe con «richiede questi segreti, che mancano». Una volta sola, passa prima alla versione nuova e poi aggiorna:

```bash
cd /opt/feedway
git fetch --tags
git checkout v0.17.0
./scripts/update.sh v0.17.0
```

Il ritorno indietro resta verso la versione di prima (è scritta in `.env`, non nel repository).

**Aggiornamento dopo un `compose.sh down`.** Dalla 0.19.1 `update.sh` accende da sé il database prima della migrazione. Con lo script di una versione precedente (fino alla 0.19.0) la migrazione non trova Postgres spento e lo script rimette la versione di prima: accendilo prima, oppure passa prima alla versione nuova con `git checkout` come qui sopra.

```bash
./scripts/compose.sh up -d --wait postgres
./scripts/update.sh vX.Y.Z
```

### Da dove viene l'immagine

Da Feedway 0.17.0 ogni immagine pubblicata ha un'**attestazione di provenienza** firmata da GitHub (D-38): dice che l'ha costruita il flusso di rilascio di questo repository, su `main`, da un certo commit. Prima di cambiare qualcosa `update.sh` la controlla con `cosign` (dalla sua immagine ufficiale, fissata per digest: non c'è nulla da installare) e vuole che il commit sia proprio quello del tag che sta per installare. Poi, dopo lo scaricamento, controlla che l'immagine scaricata sia quella controllata.

- Serve `docker buildx` (il pacchetto `docker-buildx-plugin`, già presente con Docker CE).
- Le versioni prima della 0.17.0 non hanno l'attestazione: un ritorno indietro verso di loro non la controlla, e lo dice.
- Se il controllo fallisce, lo script si ferma prima di toccare qualcosa. Non forzarlo: vuol dire che l'immagine nel registro non è quella costruita dal rilascio per quel tag. Guarda prima la corsa del flusso «Rilascio» su GitHub (il passo «Provenienza controllata come in update.sh» fa lo stesso controllo).
- Unico caso noto in cui il controllo fallisce senza un problema: un'immagine ripubblicata a mano dal flusso «Rilascio» (`workflow_dispatch`), perché l'attestazione nomina il commit su cui è partita la corsa e non quello del tag. Dopo aver verificato su GitHub che la corsa è tua, puoi saltare il controllo per quella sola versione:

  ```bash
  FEEDWAY_UNVERIFIED_IMAGE=v0.17.0 ./scripts/update.sh v0.17.0
  ```

  La variabile vale solo per il tag che nomina.

- Un tag che non ha la forma `vX.Y.Z` viene sempre controllato.

**Non verificato su una VPS vera:** il controllo è provato nei test di `update.sh` (con un `docker` finto) e su GitHub, nel flusso di rilascio, con la stessa funzione e un `docker login` come quello della VPS. La prima prova vera è l'aggiornamento alla 0.17.0 fatto come sopra (versione nuova prima, poi `update.sh`): è il primo giro con lo script che controlla.

## Tornare alla versione precedente

```bash
./scripts/update.sh --rollback
```

Torna alla versione registrata prima dell'ultimo aggiornamento (file `.state/previous_tag`). Se l'aggiornamento è fallito, lo script stampa questo comando insieme alle ultime righe dei log.

Subito dopo una installazione nuova non c'è nessuna versione precedente: il comando risponde «Non c'è una versione precedente registrata» ed è corretto. Lo stesso vale se "aggiorni" alla versione già installata. Il ritorno indietro funziona dal primo aggiornamento a una versione diversa. Il ritorno verso una versione senza immagine per l'architettura della VPS (per esempio la `v0.1.0`, pubblicata solo per x64, su una VPS ARM) non può funzionare.

Attenzione: il ritorno indietro cambia il programma, non il database. Le migrazioni di una release sono scritte per restare compatibili con la versione precedente.

**Solo dalla versione con la migrazione 0049 (post tolti da Instagram e Facebook) a quella prima:** la versione vecchia non conosce lo stato «Tolto» e le pagine con un post tolto danno errore. Prima di `--rollback`:

```bash
./scripts/compose.sh exec -T postgres psql -v ON_ERROR_STOP=1 -U postgres -d app <<'SQL'
begin;
update post_targets set status = 'confirmed', removed_at = null, missing_at = null where status = 'removed';
update posts set status = 'published' where status = 'removed';
delete from notification_deliveries where kind = 'post.target_removed';
delete from notifications where kind = 'post.target_removed';
delete from notification_prefs where kind = 'post.target_removed';
commit;
SQL
```

I post tolti tornano «Pubblicato»; con la versione nuova Feedway li riconosce di nuovo dopo due giri.

## Se qualcosa non va

- La foto profilo dà errore e nei log c'è `EACCES` su `/media`: succede alle installazioni fatte prima della v0.3.0, dove la cartella dei file è di root. Una volta sola:

  ```bash
  ./scripts/compose.sh run --rm -T --no-deps --user 0 --cap-add CHOWN --entrypoint chown web 10001:10001 /media
  ```

  Il servizio `web` toglie al container tutti i permessi di sistema (`cap_drop: ALL`): senza `--cap-add CHOWN` anche root risponde «Operation not permitted». `-T` serve quando il comando parte da uno script, senza terminale.

- `./scripts/compose.sh ps` mostra lo stato dei servizi.
- `./scripts/compose.sh logs --tail 100 web worker migrate` mostra i log.
- `scripts/compose.sh` è `docker compose` con i file scritti in `.env` (`COMPOSE_FILE`): se sulla VPS hai aggiunto un file compose tuo (per esempio `docker/compose.local.yml`), aggiungilo lì, per esempio `COMPOSE_FILE=docker/compose.yml:docker/compose.local.yml`, e vale per `update.sh`, `fw.sh` e i comandi di questi runbook.
- "Tailscale non ha un nome DNS": controlla che la chiave sia valida e che HTTPS sia attivo nella rete Tailscale.
