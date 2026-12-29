# Messa in produzione: i controlli prima di usare Feedway con i clienti

Da fare una volta prima di programmare i post veri dei clienti, e di nuovo dopo ogni aggiornamento di versione maggiore o un ripristino. Ogni controllo ha il comando o la schermata e l'esito atteso; se uno non torna, il runbook indicato dice cosa fare. Piano della tappa 12, Task 4; la guida della prova reale (Task 5) parte da qui.

I comandi si lanciano sulla VPS, nella cartella di Feedway (di solito `/opt/feedway`). Le pagine della piattaforma (**Stato del server**, **Email di sistema**, **Integrazioni della piattaforma**) sono nel tuo menu. Segna ogni riga con la data: la lista compilata va negli esiti della prova.

## 1. Versione e servizi

| Controllo | Come | Esito atteso |
|---|---|---|
| Versione | **Stato del server**, sotto il worker; oppure `grep IMAGE_TAG .env` | la versione appena installata |
| Servizi | `./scripts/compose.sh ps` | `web`, `worker`, `mcp`, `backup`, `postgres`, `tailscale`, `tailscale-public` in funzione (`running` o `healthy`), `migrate` uscito con 0 |
| Worker | **Stato del server** | un worker «In funzione», nessuna istanza rossa |
| Log puliti | `./scripts/compose.sh logs --since 1h web worker mcp \| grep -E '"level":(40\|50)'` | nessuna riga, salvo quelle che sai spiegare |
| Nessun segreto nei log | `./scripts/compose.sh logs web worker mcp \| grep -E 'EAA[A-Za-z0-9]{20}\|AGE-SECRET\|hc-ping.com/'` | nessuna riga (CS8) |

## 2. Accesso dall'esterno

| Controllo | Come | Esito atteso |
|---|---|---|
| Pannello solo nella tailnet | Dal telefono con Tailscale spento apri l'indirizzo del pannello | non si apre |
| Chiavi di Tailscale senza scadenza | [login.tailscale.com](https://login.tailscale.com/admin/machines) → i due nodi | «Expiry disabled» sotto entrambi ([installazione](installazione.md)) |
| Funnel apre solo l'host pubblico | `./scripts/compose.sh exec tailscale-public tailscale funnel status` | solo i percorsi di `docker/tailscale-public/serve.json` ([media](media.md)) |
| Host pubblico da internet | Dal telefono con Tailscale spento apri `https://<host pubblico>/robots.txt` | si apre; `https://<host pubblico>/accedi` dà 404 |

## 3. Meta

| Controllo | Come | Esito atteso |
|---|---|---|
| App in Live | developers.facebook.com → l'app | in alto «Live» ([Portare l'app Meta in Live](meta-app-live.md)) |
| Interruttore in Feedway | Impostazioni → Integrazioni → Meta, gruppo «App Meta» | «L'app è in Live» acceso, nessun «In Sviluppo» in ambra |
| Nessun promemoria scaduto | Riquadro «Da sistemare su Meta» nella stessa pagina | vuoto, o solo voci con una data lontana |
| Collegamenti e profili veri | Stessa pagina, **Sincronizza** su ogni collegamento | nessuno stato accanto a collegamenti e profili (si scrive solo ciò che non va); ogni profilo assegnato al suo cliente ([collegare Meta](meta-collegamento-account.md)) |
| Post di prova sulle Pagine | Apri le Pagine e i profili usati nelle prove | i post di prova lasciati da Matteo (D-119): **chiedi a Matteo** se toglierli prima di dare il pannello ai clienti; con il Live li vedono tutti |
| Post vero visibile da fuori | Un post di prova su una Pagina, aperto da un profilo senza ruoli nell'app o da una finestra anonima | si vede; poi cancellalo |

## 4. Avvisi

| Controllo | Come | Esito atteso |
|---|---|---|
| Email della piattaforma | **Email di sistema** → **Prova** | «Riuscita», l'email arriva ([email di sistema](email-di-sistema.md)) |
| Bot della piattaforma | **Integrazioni della piattaforma** → bot Telegram, collegato dal tuo Telegram; poi ferma il worker per 3 minuti (`./scripts/compose.sh stop worker`, poi `start worker`) | «Il worker è fermo» e «Il worker è ripartito» su Telegram e per email ([Telegram](telegram.md)) |
| Sorveglianza esterna | **Integrazioni della piattaforma** → Sorveglianza esterna | «Attiva», «Ultima chiamata» riuscita oggi; su healthchecks.io il controllo è **up** ([sorveglianza esterna](sorveglianza-esterna.md)) |
| Allarme esterno provato | `./scripts/compose.sh stop web` per 5 minuti, poi `./scripts/compose.sh start web` | «Feedway VPS is DOWN» e poi «UP» sul telefono. Fallo fuori dagli orari dei post |
| Notifiche delle persone | Ognuno, dal suo menu: Impostazioni → **Notifiche** | canali scelti (pannello, email, Telegram) e Telegram collegato per chi lo vuole |

## 5. Backup e chiavi

| Controllo | Come | Esito atteso |
|---|---|---|
| Backup della notte | **Stato del server**; oppure `cat /srv/backups/feedway/last_success` | un giro riuscito nelle ultime 24 ore, alla riga «Servizio di backup» «In funzione» ([backup e ripristino](backup-e-ripristino.md)) |
| Chiave privata dei backup | `./scripts/restore-check.sh --library`, incollando la chiave del gestore di password | «Prova riuscita…», «Le chiavi di secrets/ aprono i token…», «5 file a caso decifrati» |
| Blocco delle chiavi dei dati | `sudo ./scripts/keys.sh export 2>/dev/null` e la nota del gestore di password: confronta le righe da `feedway-keys-v1` a `fine` (la prima riga dell'export, «# Chiavi di Feedway… (impronta …)», è il riassunto: copiala anche nella nota, così la prossima volta basta l'impronta) | stesse righe. Se sono diverse, salva il blocco nuovo e tieni il vecchio per 3 mesi |
| Spazio sul disco | **Stato del server**, oppure `df -h /` | sotto il 70%, con la stima di «Spazio sul disco» del runbook del backup |

## 6. Copia su Google Drive

| Controllo | Come | Esito atteso |
|---|---|---|
| App OAuth di Google pubblicata | Google Cloud Console → il progetto dell'app di rclone (per Matteo «backup-vps») → **Google Auth Platform** → **Pubblico** (*Audience*) | «In produzione» (*In production*), non «Test». In Test i token durano 7 giorni e la copia si ferma senza avvisi di Feedway |
| Collegamento di rclone rifatto dopo la pubblicazione | `rclone config reconnect gdrive:` (e il remote di Backrest, se è un altro), poi `rclone lsd gdrive:feedway-backup` | elenca le cartelle, senza `invalid_grant` |
| Copia del giorno | `tail -n 20 /var/log/rclone-feedway.log` e la cartella su Drive | nessun errore nell'ultimo giro; su Drive la copia di stanotte (`daily/feedway-<oggi>-0310.dump.age`) |
| Regola di rclone | `crontab -l` | `rclone sync /srv/backups/feedway gdrive:feedway-backup --exclude ".tmp/**"` una volta al giorno, dopo le 04:00 ora di Roma |

## 7. Documenti

| Controllo | Come | Esito atteso |
|---|---|---|
| Requisiti | [`docs/requisiti-verificati.md`](../requisiti-verificati.md) | nessuna riga con un «tappa 12» ancora aperto: la colonna «Cosa resta» contiene solo ciò che Matteo ha scelto di lasciare dopo la 1.0 |
| Sito pubblico | Informativa, cancellazione dei dati e termini del [sito pubblico](sito-pubblico.md) in una finestra anonima | si aprono, con i dati del titolare giusti |
| Runbook a portata | Il link a [incidenti](incidenti.md) salvato sul telefono | — |

## Se un controllo non torna

Non dare il pannello ai clienti finché le sezioni 1, 3 e 5 non sono tutte a posto: sono i post, Meta e le copie. Un controllo delle sezioni 2, 4, 6 o 7 che non torna si corregge entro la settimana, con il runbook della riga. Per un avviso che arriva dopo, la tabella è [incidenti](incidenti.md).
