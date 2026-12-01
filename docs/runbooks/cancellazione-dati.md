# Richiesta di cancellazione dei dati

Cosa fare quando arriva all'indirizzo della privacy una richiesta di cancellazione dei dati di una Pagina Facebook o di un account Instagram. L'informativa (`/privacy`) e la pagina `/cancellazione-dati` promettono: **conferma entro 7 giorni, cancellazione entro 30, email quando è fatta**, e una nota che dimostra di averla eseguita.

Il pannello non ha ancora un comando per cancellare un account collegato (D-122 punto 9): finché non c'è, si fa a mano con i passi qui sotto. **Le istruzioni SQL non sono ancora state provate sulla VPS:** la prima volta provale con `ROLLBACK` al posto di `COMMIT` (passo 4) e guarda i numeri.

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

- **Fermati** se una destinazione è `preparing`, `publishing`, `retrying`, `verifying` o `unknown`, o se `claimed_until` è nel futuro: la pubblicazione è in corso, e cancellandola il post potrebbe uscire su Meta senza che Feedway lo sappia. Riprova dopo un'ora.
- Se un post ha **altre destinazioni** (`altre` maggiore di 0) ancora `scheduled`, `paused` o `draft`, chiedi prima all'agenzia di togliere da quel post la Pagina o l'account dal pannello: così lo stato del post resta giusto. Quelle già pubblicate o fallite si possono cancellare come sono.

## 4. Cancella

Sostituisci `<account>` e `<collegamento>` con i valori del passo 3. La prima volta finisci con `ROLLBACK`, guarda i numeri, poi ripeti con `COMMIT`.

```sh
./scripts/compose.sh exec -T postgres psql -U postgres -d app -v ON_ERROR_STOP=1 <<'SQL'
begin;
-- the post targets on this account, with their attempts (cascade): ids and links of the posts
create temp table touched on commit drop as
  with gone as (delete from post_targets where account_id = '<account>' returning post_id)
  select distinct post_id from gone;
-- a post's status comes from its targets: one left with none goes back to draft
update posts p set status = 'draft', version = p.version + 1, updated_at = now()
  where p.id in (select post_id from touched)
    and not exists (select 1 from post_targets t where t.post_id = p.id);
-- saved groups of accounts have no foreign key
update account_groups set account_ids = array_remove(account_ids, '<account>')
  where '<account>' = any(account_ids);
-- the account, and its place in the clients (workspace_accounts, cascade)
delete from social_accounts where id = '<account>';
-- the access token, only if no other account uses this connection
delete from account_connections c
  where c.id = '<collegamento>'
    and not exists (select 1 from social_accounts s where s.connection_id = c.id);
select count(*) as rimasti from social_accounts where id = '<account>';
rollback; -- poi: commit;
SQL
```

Note:

- I post che avevano solo quella destinazione tornano **bozze** senza destinazioni: l'agenzia li può eliminare o rifare su un altro account.
- Dopo la cancellazione **non importare di nuovo** la Pagina o l'account dallo stesso collegamento (Sincronizza non lo ricrea, un nuovo import sì). Dillo anche all'Owner dell'agenzia.
- Se il collegamento serve ancora ad altri account dell'agenzia, il codice di accesso resta. Se la persona ha tolto Feedway dalle app di Facebook, quel codice non funziona già più e l'agenzia vedrà il collegamento da rifare.
- Le copie dei file preparate per Meta si cancellano da sole dopo `MEDIA_RETENTION_DAYS` (7 giorni).
- La foto del profilo salvata va tolta a mano, **dopo** il `COMMIT`: con i file sul disco (`STORAGE_DRIVER=disk`, il default) è `./scripts/compose.sh exec worker rm -rf /media/org/<agenzia>/accounts/<account>`, con `<agenzia>` uguale a `organization_id` del passo 3. Con S3 si cancellano gli oggetti con lo stesso prefisso dal bucket ([media.md](media.md)).

## 5. Conferma e annota

1. Scrivi a chi ha chiesto che la cancellazione è fatta, con la data. Ricorda che i post già pubblicati restano su Facebook e Instagram e si gestiscono da lì.
2. Aggiungi la data della cancellazione alla nota del passo 1.
3. I dati cancellati restano nelle copie di sicurezza cifrate finché la rotazione non le toglie: al massimo 3 mesi (un file della libreria 30 giorni), più i 30 giorni del cestino di Google Drive. L'informativa lo dice. Se ripristini una copia più vecchia della cancellazione ([backup-e-ripristino.md](backup-e-ripristino.md)), **ripeti il passo 4** per le richieste annotate dopo quella copia.
