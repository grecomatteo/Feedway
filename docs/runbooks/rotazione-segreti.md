# Cambiare i segreti dell'installazione

Questo runbook dice cosa fare con ogni segreto di `secrets/` quando è stato esposto (un log incollato in chat, una copia della VPS finita in mano sbagliata, una persona che lo conosceva e se ne va). I token e l'App Secret di Meta hanno il loro runbook: [rotazione dei token Meta](rotazione-token-meta.md). Se sospetti una violazione di dati personali, parti da [violazione dei dati](violazione-dati.md) e torna qui per il punto «Cambia i segreti esposti».

I comandi vanno lanciati da una shell di root (`sudo -i`), da `/opt/feedway`: i file di `secrets/` appartengono agli utenti dei container e un semplice `sudo` davanti al comando non basta per le redirezioni `>`. Il segreto nuovo nasce sulla VPS e finisce solo nel suo file: **mai in chat, in un ticket o in un messaggio**, nemmeno per pochi minuti.

## In breve

| Segreto | Cosa protegge | Si può cambiare oggi? | Cosa succede |
|---|---|---|---|
| `db_runtime_password`, `database_url` | La connessione di web e worker al database | Sì | Riavvio di web e worker (pochi secondi) |
| `db_migrator_password`, `database_migrator_url` | Le migrazioni | Sì | Niente: si usa al prossimo aggiornamento |
| `postgres_password` | L'amministratore del database | Sì | Niente |
| `better_auth_secret` | La firma dei cookie e la cifratura della 2FA | Sì, con `./scripts/rotate-secret.sh better_auth_secret` | Tutti rifanno l'accesso; la 2FA continua a funzionare |
| `app_encryption_key` | Token Meta, App Secret delle agenzie, password SMTP; firma dei link «Non sono stato io»; impronte di dispositivi e indirizzi | Sì, con `./scripts/rotate-secret.sh app_encryption_key` | Niente: i dati restano leggibili, i link già inviati valgono, i dispositivi restano riconosciuti |
| `ts_authkey`, `ts_public_authkey` | L'ingresso dei nodi nella rete Tailscale | Sì, dalla console di Tailscale | Niente: servono solo alla prima registrazione |

## Password del database

Le tre password si cambiano allo stesso modo: prima nel file, poi nel database. Esempio per `app_runtime`, la connessione di web e worker:

```bash
sudo -i
cd /opt/feedway
umask 077
new="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"
printf '%s' "$new" >secrets/db_runtime_password
printf '%s' "postgres://app_runtime:$new@postgres:5432/app" >secrets/database_url
# la password entra dallo standard input, mai sulla riga di comando dove `ps` la mostrerebbe
{ printf '\\set pw %s\n' "$new"; printf '%s\n' "ALTER ROLE app_runtime PASSWORD :'pw';"; } |
  ./scripts/compose.sh exec -T postgres psql -U postgres -d app -q -v ON_ERROR_STOP=1
unset new
./scripts/compose.sh up -d --force-recreate --wait web worker
```

Provato su Postgres 18 il 17/11/2026: il ruolo entra con la password nuova.

- **Migrazioni:** stesso schema con `app_migrator`, `secrets/db_migrator_password` e `secrets/database_migrator_url` (`postgres://app_migrator:…@postgres:5432/app`). Non serve riavviare nulla.
- **Amministratore:** `ALTER ROLE postgres PASSWORD :'pw'` e il file `secrets/postgres_password`. Postgres lo legge solo alla prima installazione, quindi non serve riavviare nulla.

`>` riscrive il file esistente e ne tiene proprietario e permessi: controlla con `ls -l secrets/` che siano ancora quelli di prima (`600`; utente `70` per le password, `10001` per gli URL). Se web non riparte, `./scripts/compose.sh logs --tail 50 web` dice se la password non corrisponde: rifai l'`ALTER ROLE` leggendo il valore dal file (`new="$(cat secrets/db_runtime_password)"`).

Postgres riceve la password in chiaro nell'`ALTER ROLE`: finisce nel suo log solo se il comando fallisce o se `log_statement` è `ddl` o `all` (non lo è, salvo modifiche tue).

## I due file con le versioni

Da Feedway 0.17.0 (D-35) ci sono due file in più in `secrets/`, scritti da `install.sh` e `update.sh` con una sola riga di commento: `app_encryption_keys` e `better_auth_secrets`. Finché contengono solo commenti valgono i file senza la «s». Servono quando cambi una chiave senza perdere i dati: dentro ci vanno tutte le versioni ancora in uso, nella forma `2:nuova,1:vecchia`. La versione più alta cifra e firma; le altre servono solo a leggere ciò che è stato scritto prima.

Non si scrivono a mano: `./scripts/rotate-secret.sh` crea la chiave nuova sulla VPS, la mette solo nel file (mai sulla riga di comando o in una variabile che resta nella shell), non riusa mai un numero di versione già scritto e, se lo rilanci dopo un'interruzione, riprende la versione già aggiunta invece di crearne un'altra. Il file tiene proprietario e permessi (utente `10001`, `600`): controllalo con `ls -l secrets/` alla fine.

**Salva le chiavi fuori dalla VPS dopo ogni cambio**, con `./scripts/keys.sh export` (lo script lo ricorda alla fine): dopo il primo cambio di `app_encryption_key` i dati si aprono solo con la chiave che è nei due file, e senza quel blocco una VPS persa vuol dire token e segreti persi. Tieni anche il blocco di prima per 3 mesi: le copie del database fatte prima del cambio si aprono solo con quello ([backup e ripristino](backup-e-ripristino.md), «Le chiavi dei dati»).

## Segreto di Better Auth (`better_auth_secret`)

Firma i cookie di sessione e cifra il segreto della 2FA e i codici di recupero. Da solo non basta per entrare: le sessioni sono anche nel database.

- **Se è uscito solo il file**, senza una copia del database: il rischio è basso. Chiudi tutte le sessioni e i link in sospeso, così i cookie firmati prima non servono più:

  ```bash
  printf 'delete from sessions;\ndelete from verifications;\n' |
    ./scripts/compose.sh exec -T postgres psql -U postgres -d app
  ```

  `verifications` tiene i link di reimpostazione della password e le verifiche 2FA in corso: con una copia del database basterebbero per cambiare una password, quindi vanno cancellati anche quando è uscito solo il database.

  Poi cambia il segreto come qui sotto.
- **Per cambiarlo** (da 0.17.0):

  ```bash
  sudo -i
  cd /opt/feedway
  ./scripts/rotate-secret.sh better_auth_secret
  ```

  Lo script aggiunge una versione nuova in `better_auth_secrets`, davanti a quelle di prima, e riavvia il web. **Non toccare `better_auth_secret`**: la 2FA attivata finora è cifrata con lui, e Better Auth la legge con quel file. Tutti devono rifare l'accesso (i cookie firmati con il segreto di prima non valgono più). La 2FA e i codici di recupero continuano a funzionare. Ogni cambio successivo aggiunge la versione dopo: le versioni già scritte restano tutte nel file.
- **Il limite che resta (D-148 E):** la 2FA attivata prima del cambio resta cifrata con il segreto di prima, che deve restare nel file. Se il file è uscito insieme a una copia del database, chi li ha può leggere quei segreti della 2FA: chiedi alle persone con l'app di autenticazione di disattivarla e riattivarla (dalle impostazioni del proprio account), così il segreto nuovo la cifra di nuovo. Chi non riesce più a entrare si recupera con `fw recover-user` dopo aver verificato chi è ([primo accesso e nuova agenzia](primo-accesso-e-nuova-agenzia.md)).
- Finché il segreto resta lo stesso, chi ottiene in futuro una copia del database insieme al file legge la 2FA: tieni il file fuori dai backup del database, o cifrati con una chiave diversa.

## Chiave di cifratura dei dati (`app_encryption_key`)

Cifra le chiavi delle agenzie, e con quelle i token Meta, gli App Secret, i bot Telegram e la password SMTP delle email di sistema. Da lei derivano anche la firma dei link «Non sono stato io» delle email di sicurezza, dei link del cliente con password e le impronte di dispositivi e indirizzi.

### Cambiarla senza perdere nulla (da 0.17.0)

```bash
sudo -i
cd /opt/feedway
./scripts/rotate-secret.sh app_encryption_key
```

Lo script fa tre passi e dice a che punto è:

1. **La chiave nuova entra accanto alla vecchia** in `app_encryption_keys`, con il numero di versione dopo l'ultimo, e web, worker e server MCP ripartono: da qui tutto ciò che si scrive usa la versione nuova, e ciò che era scritto prima si legge ancora.
2. **Ricifra con la chiave nuova** le chiavi delle agenzie e i segreti della piattaforma (`fw rotate-encryption-key`). Se si interrompe (riavvio, rete) o elenca valori che nessuna chiave apre, lo script si ferma e **lascia le versioni vecchie nel file**: leggi l'esito, guarda da quale agenzia vengono i valori illeggibili e rilancia lo script, che riprende con la stessa versione nuova.
3. **La vecchia esce**: solo dopo che il passo 2 ha detto «Fatto», la chiave nuova va in `app_encryption_key`, `app_encryption_keys` tiene solo lei e i servizi ripartono.

**Da qui in poi `app_encryption_keys` non va più svuotato**: i dati sono scritti con la versione 2, e senza il file la chiave conterebbe come versione 1 e non li aprirebbe più. Lo script lo sa: il cambio successivo aggiunge la versione 3. Il web, il worker e il server MCP rifiutano di partire se `app_encryption_key` non è una delle chiavi del file: così un file sbagliato si vede subito, non al primo token da leggere.

Cosa succede intanto:

- i link «Non sono stato io» e i link del cliente già inviati valgono finché la versione vecchia è nel file, poi scadono come gli altri (chi aveva aperto un link con password lo riapre e rimette la password);
- i dispositivi già visti restano riconosciuti: al primo accesso mentre le due versioni sono nel file la loro impronta passa alla chiave nuova. Chi entra solo a cambio finito riceve una volta l'email «nuovo dispositivo»;
- i contatori dei limiti legati alle email ripartono da zero (durano al più un giorno).

Provato nei test di integrazione (`cli rotate-encryption-key`) e in quelli dello script (`scripts/tests/rotate-secret.bats`); **non ancora provato su una VPS vera**.

### Se è uscita

Se la chiave è uscita **insieme a una copia del database**, chi le ha può leggere i token. In quel caso:

1. Revoca subito i token e gli App Secret su Meta ([rotazione dei token Meta](rotazione-token-meta.md), «Se il token è stato esposto»), e cambia la password SMTP dal tuo fornitore di email. Così i valori rubati non servono più, anche senza cambiare la chiave.
2. Cambia la chiave come sopra. Attenzione: il comando ricifra le **chiavi delle agenzie**, che restano le stesse. Chi ha la copia del database e la chiave vecchia ha già quelle chiavi, e con loro leggerà anche i token che ricolleghi dopo, se un giorno ottiene un'altra copia del database. Feedway non ha ancora un comando che cambia le chiavi delle agenzie (D-148 E): fino ad allora la protezione vera è il punto 1, cioè revocare i valori usciti, e tenere le copie del database cifrate.

Se è uscita solo la chiave, senza il database, i dati cifrati restano chiusi, ma chi la ha può:

- firmare un link «Non sono stato io» per una persona di cui conosce l'id e **bloccarle l'account** (si sblocca con `fw enable-user`);
- risalire, provando, agli indirizzi IP e alle email dietro le impronte dei limiti di frequenza e dei dispositivi.

Controlla nel registro le voci `auth.security_lock` che nessuno ha chiesto ([violazione dei dati](violazione-dati.md)) e cambia la chiave come sopra: finito il passo 3, la chiave uscita non firma più nulla.

## Chiavi di Tailscale

`ts_authkey` e `ts_public_authkey` servono solo quando un nodo entra nella rete per la prima volta: dopo, il nodo usa la sua identità salvata nei volumi `tailscale-state` e `tailscale-public-state`. Se una è uscita, revocala in [login.tailscale.com](https://login.tailscale.com/admin/settings/keys) (Settings → Keys) e metti nel file una chiave nuova solo se dovrai registrare di nuovo il nodo.

Se è uscita la VPS intera, togli i nodi dalla rete (Machines → … → Remove) e registrali di nuovo con chiavi nuove: vedi [violazione dei dati](violazione-dati.md).

## Dopo

- Annota quale segreto hai cambiato e quando, nel registro delle violazioni se c'era una violazione.
- Salva di nuovo le chiavi fuori dalla VPS: `./scripts/keys.sh export` ([backup e ripristino](backup-e-ripristino.md), «Le chiavi dei dati»).
