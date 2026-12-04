# Richiesta di cancellazione dei dati

Cosa fare quando arriva all'indirizzo della privacy una richiesta di cancellazione dei dati di una Pagina Facebook o di un account Instagram. L'informativa (`/privacy`) e la pagina `/cancellazione-dati` promettono: **conferma entro 7 giorni, cancellazione entro 30, email quando è fatta**, e una nota che dimostra di averla eseguita.

Il pannello non ha un comando per cancellare un account collegato (D-122 punto 9, rimandato a dopo la 1.0): si fa a mano con i passi qui sotto. La cancellazione è il file [`scripts/sql/erase-social-account.sql`](../../scripts/sql/erase-social-account.sql), provato da un test d'integrazione con `psql` vero (`erase-social-account.int.test.ts`): senza conferma mostra solo i numeri e non cambia niente.

## 1. Rispondi entro 7 giorni

1. Scrivi a chi ha chiesto che hai ricevuto la richiesta e che la cancellazione avverrà entro 30 giorni.
2. Se non è chiaro che la Pagina o l'account sia suo, chiedi una prova semplice: per esempio un messaggio dalla Pagina o dall'account Instagram, o la richiesta mandata dall'email che compare sulla Pagina. Non chiedere mai password o codici.
3. Annota in un file tuo, fuori dal pannello: data della richiesta, nome della Pagina o dell'account, chi l'ha chiesta. Non scrivere altri dati.

Se la richiesta riguarda **i dati di una persona dell'agenzia** (account del pannello) e non una Pagina o un account Instagram, togliere la persona da Utenti **non** cancella i suoi dati. La persona può scaricarli dal proprio account (esportazione dei dati personali) e cancellarli con **«Elimina il mio account»**; se non può più accedere, `fw anonymize-user <email>` ([Primo accesso e nuova agenzia](primo-accesso-e-nuova-agenzia.md)). Per il resto si segue l'art. 12 del GDPR: risposta entro un mese.

## 2. Avvisa l'agenzia

Il collegamento lo ha fatto un'agenzia. Scrivi all'Owner dell'agenzia che la Pagina o l'account verrà scollegato e cancellato da Feedway, così sa che i post programmati lì non usciranno. Le foto e i video caricati in libreria sono dell'agenzia: se chi ha chiesto vuole cancellati anche quelli, glielo inoltri e decide l'agenzia (per quei dati il titolare è lei).

## 3. Trova l'account

Sulla VPS, dalla cartella di Feedway:

```sh
./scripts/compose.sh exec -T postgres psql -U postgres -d app -At -F ' · ' -c "
  select s.id, s.organization_id, s.platform, s.name, coalesce(s.username, ''), s.connection_id,
         (select count(*) from post_targets t where t.account_id = s.id) as destinazioni
  from social_accounts s
  where s.name ilike '%<nome>%' or s.username ilike '%<nome>%' or s.external_id = '<id Meta>';"
```

Controlla che la riga sia quella giusta (nome, piattaforma, agenzia). Una Pagina Facebook e il suo Instagram sono due righe: cancella solo quelle per cui è arrivata la richiesta. Copia `id` e `connection_id`.

Poi guarda le destinazioni dei post su quell'account:

```sh
./scripts/compose.sh exec -T postgres psql -U postgres -d app -At -F ' · ' -c "
  select t.post_id, t.status, coalesce(t.claimed_until::text, ''),
         (select count(*) from post_targets o where o.post_id = t.post_id and o.id <> t.id) as altre
  from post_targets t where t.account_id = '<account>' order by t.status;"
```

- Se una destinazione è `preparing`, `ready`, `publishing`, `retrying`, `verifying` o `unknown`, o se `claimed_until` è nel futuro, la pubblicazione è in corso: cancellandola il post potrebbe uscire su Meta senza che Feedway lo sappia. Il file del passo 4 si ferma da solo; riprova dopo un'ora.
- Se un post ha **altre destinazioni** (`altre` maggiore di 0) non ancora finite (`draft`, `scheduled`, `paused`, in pubblicazione o in verifica), chiedi prima all'agenzia di togliere da quel post la Pagina o l'account dal pannello: così lo stato del post resta giusto (anche qui il file si ferma da solo). Quelle già pubblicate o fallite si possono cancellare come sono.

## 4. Cancella

Con `<agenzia>` e `<account>` uguali a `organization_id` e `id` del passo 3, dalla cartella di Feedway. Prima **senza conferma**: il file fa tutto, mostra i numeri e finisce con `ROLLBACK`.

```sh
./scripts/compose.sh exec -T postgres psql -U postgres -d app -X \
  -v org=<agenzia> -v account=<account> -f - <scripts/sql/erase-social-account.sql
```

Guarda i numeri: `account cancellati` 1, le destinazioni e i post come ti aspetti dal passo 3. Se sono giusti, ripeti lo stesso comando con `-v confirm=yes` (proprio `yes`: con un'altra parola fa `ROLLBACK`) prima di `-f -`: finisce con `COMMIT: cancellazione fatta.`

Il file fa questo, tutto in una transazione:

- cancella le destinazioni dei post su quell'account, con i loro tentativi;
- i post rimasti **senza destinazioni** tornano **bozze** (con una versione nuova): l'agenzia li può eliminare o rifare su un altro account. Un post con altre destinazioni già pubblicate o fallite perde solo questa e prende lo stato che le destinazioni rimaste gli danno (per esempio «Pubblicato» se l'altra è uscita);
- toglie l'account dai gruppi di account salvati e dai clienti;
- cancella le **statistiche** dell'account (giorni, letture dei follower, totali dei periodi, post letti e stato della raccolta: piano 12b), e i numeri dice quanti giorni e post se ne vanno;
- cancella l'account e, se nessun altro account dell'agenzia lo usa, il collegamento con il suo codice di accesso.

Si **ferma senza cambiare niente** (messaggio `Fermo, niente cambiato: …`, uscita diversa da 0) se:

- una destinazione dell'account è `preparing`, `ready`, `publishing`, `retrying`, `verifying` o `unknown`, o il worker la sta lavorando (`claimed_until` nel futuro): riprova dopo un'ora;
- un post dell'account ha **altre destinazioni** ancora `draft`, `scheduled`, `paused`, in pubblicazione o in verifica (`verifying`): chiedi all'agenzia di togliere l'account da quei post (passo 3) e rilancia;
- l'account è di un'altra agenzia: controlla `-v org`.

Rilanciato dopo il `COMMIT` dice `Nessun account … niente da cancellare` e non fa nulla.

Note:

- Dopo la cancellazione **non importare di nuovo** la Pagina o l'account dallo stesso collegamento (Sincronizza non lo ricrea, un nuovo import sì). Dillo anche all'Owner dell'agenzia.
- Se il collegamento serve ancora ad altri account dell'agenzia, il codice di accesso resta. Se la persona ha tolto Feedway dalle app di Facebook, quel codice non funziona già più e l'agenzia vedrà il collegamento da rifare.
- Le copie dei file preparate per Meta si cancellano da sole dopo `MEDIA_RETENTION_DAYS` (7 giorni).
- La foto del profilo e le **anteprime dei post delle statistiche** vanno tolte a mano, **dopo** il `COMMIT`: il file scrive le due cartelle (`org/<agenzia>/accounts/<account>/` e `org/<agenzia>/insights/<account>/`). Con i file sul disco (`STORAGE_DRIVER=disk`, il default) è `./scripts/compose.sh exec worker rm -rf /media/org/<agenzia>/accounts/<account> /media/org/<agenzia>/insights/<account>`. Con S3 si cancellano gli oggetti con gli stessi prefissi dal bucket ([media.md](media.md)). Se te ne dimentichi, la pulizia notturna li toglie il giorno dopo (non hanno più una riga).

## 5. Conferma e annota

1. Scrivi a chi ha chiesto che la cancellazione è fatta, con la data. Ricorda che i post già pubblicati restano su Facebook e Instagram e si gestiscono da lì.
2. Aggiungi la data della cancellazione alla nota del passo 1.
3. L'id o il nome dell'account può restare in copie interne: le anteprime di un agente (30 minuti) e le risposte salvate contro i doppioni (un giorno) si puliscono da sole; le righe delle programmazioni in blocco già confermate (`bulk_imports.rows`) per ora restano (D-149 punto 12).
4. I dati cancellati restano nelle copie di sicurezza cifrate finché la rotazione non le toglie: al massimo 3 mesi (un file della libreria 30 giorni), più i 30 giorni del cestino di Google Drive. L'informativa lo dice. Se ripristini una copia più vecchia della cancellazione ([backup-e-ripristino.md](backup-e-ripristino.md)), **ripeti il passo 4** per le richieste annotate dopo quella copia.
