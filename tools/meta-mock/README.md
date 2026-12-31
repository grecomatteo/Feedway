# Finto Graph API (`@app/meta-mock`)

Server HTTP locale che risponde come la Graph API di Meta (piano della tappa 3, Task 2). Lo usano i test d'integrazione, gli E2E e `META_MODE=mock` in sviluppo. Nessun test o script parla con Meta vera (`AGENTS.md`).

```ts
import { META_MOCK, startMetaMock } from '@app/meta-mock'

const mock = await startMetaMock() // porta libera; { port } per fissarla
mock.scenario('token_expired', { token: META_MOCK.tokens.systemUser })
mock.calls() // richieste ricevute
mock.scenario('default') // torna ai dati iniziali
await mock.stop()
```

In sviluppo: `pnpm --filter @app/meta-mock start` (porta `META_MOCK_PORT`, 4010 di default). Il pannello lo usa con `META_MODE=mock`, all'indirizzo `META_MOCK_URL` (predefinito `http://127.0.0.1:4010`). Con l'app finta (`META_MOCK.app`) Impostazioni → Integrazioni → Meta si salva e si prova.

## Cosa risponde

- Graph API su `<url>/<versione>/…`: nodi (`/me`, `/{id}`), elenchi paginati con `limit`, `after` e `summary=total_count`, `me/permissions`, `content_publishing_limit`, intestazioni `X-App-Usage` e `X-Business-Use-Case-Usage`.
- Token in `Authorization: Bearer` o in `access_token`. `appsecret_proof` è obbligatorio, come con **Require App Secret** attivo; non serve nello scambio del codice né in `debug_token`, che usa il token dell'app (`docs/platforms/meta.md`).
- Dialogo dell'accesso unificato su `<url>/<versione>/dialog/oauth`: controlla `client_id` e `config_id` e rimanda subito a `redirect_uri` con `code` e `state`. Il codice vale una volta sola e solo con lo stesso `redirect_uri`.
- `GET /oauth/access_token` (scambio del codice) e `GET /debug_token`.
- **Pubblicazione su Instagram** (piano della tappa 7, Task 4, `src/publishing.ts`): `POST /{ig}/media` (contenitori di foto, video, reel, storie, elementi e contenitore del carosello), `GET /{container}?fields=status_code,status`, `POST /{ig}/media_publish`, `GET /{ig}/media`, `GET /{ig}/stories` e `GET /{media-id}`. I parametri dei POST si leggono dall'indirizzo, da un modulo o da un corpo JSON, come fa la Graph API. Il mock **scarica davvero** `image_url` e `video_url` (prova che l'host pubblico risponde), ma solo da questa macchina (`127.0.0.1`, `localhost`, `[::1]`), senza seguire i rimandi: un altro indirizzo vale come file che non si scarica; una foto che non si scarica risponde 9004/2207052, un video finisce in `ERROR`. Con `upload_type=resumable` il contenitore risponde anche `uri` e aspetta i byte su `POST /ig-api-upload/<versione>/<contenitore>` (al posto di `rupload.facebook.com`) con `offset` e `file_size`; come Meta il 30/12/2026, un invio interrotto lascia 0 byte e si ricomincia da 0. Un contenitore si pubblica una volta sola; `content_publishing_limit` sale a ogni `media_publish` e, a quota piena, `media_publish` risponde 9/2207042. Contenitori e post sono visibili solo ai token che vedono l'account. Il parametro `collaborators` (D-125, un array JSON di nomi utente) va su foto, reel e contenitore principale del carosello: fino a 3, mai sulle storie né sugli elementi del carosello; dopo la pubblicazione `GET /{media-id}/collaborators` elenca gli invitati con `invite_status` (`Pending` finché uno scenario non risponde). Scritto a mano dalla documentazione e poi **confrontato con le risposte vere** (qui sotto); codici d'errore e permalink restano **non verificati** (`docs/platforms/meta.md` §Pubblicazione).
- **Pubblicazione su Facebook** (Task 5, `src/facebook-publishing.ts`): `GET /{page}?fields=access_token` (il token della Pagina, `META_MOCK.tokens.page(pageId)`, dato a chi non è la Pagina), `POST /{page}/photos` (pubblicata o con `published=false`), `POST /{page}/feed` con `attached_media[i]`, `POST /{page}/video_reels` e `/video_stories` a fasi (`start`, `finish`), il caricamento ospitato `POST <url>/video-upload/<versione>/{video}` con `Authorization: OAuth` e i byte del video, o l'intestazione `file_url` (al posto di `rupload.facebook.com`), `POST /{page}/videos` con `file_url`, `POST /{page}/photo_stories`, `GET /{page}/published_posts`, `/videos`, `/video_reels`, `/stories`, `GET /{video}?fields=status,permalink_url`, `GET /{post}` e `DELETE /{oggetto}` per foto e video non pubblicati. Gli archi della Pagina rispondono solo al token della Pagina (200 con un altro token). Una foto non pubblicata va in un solo post o storia; il `permalink_url` di reel e video è un percorso. Scritto a mano e poi **confrontato con le risposte vere** (qui sotto); errori, `DELETE` e permalink restano **non verificati**.
- **Griglia di Instagram** (piano della tappa 9, Task 12): `GET /{ig}/media` dà anche `media_url` e, per i video, `thumbnail_url`, indirizzi del mock come quelli del CDN di Meta. Il profilo `caffe.centrale` (`META_MOCK.instagram.shared`) parte con 9 post già pubblicati (`fixtures/media.json`: foto, caroselli e reel, con le immagini `post-1.jpg`…`post-9.jpg`), che tornano a ogni `default`; un post pubblicato dal mock prende la foto `post-1.jpg`. Lo scenario `media_url_changed` sposta la foto di un post su un altro indirizzo. I campi sono quelli della documentazione di Meta, **non verificati** su Meta vera (in particolare `media_url` di un carosello).
- **Statistiche** (piano 12b, Task S1, `src/insights.ts`): `GET /{ig}/insights` (solo `metric_type=total_value`, intervallo `since`/`until` di al più 30 giorni), `GET /{media}/insights` con le metriche del suo tipo (una storia dopo 24 ore risponde 100/33), `GET /{page}/insights` con `period=day` o `total_over_range` (solo con il token della Pagina, al più 93 giorni), `GET /{post}/insights` e i conteggi di un post della Pagina (`reactions.summary(total_count)`, `comments.summary(total_count)`, `shares`). I numeri nascono dagli id e dai giorni: la stessa domanda ha sempre la stessa risposta, e la copertura di più giorni è meno della somma dei giorni. `followers_count` è nei nodi dei profili e delle Pagine. Una metrica che il mock non conosce risponde 100, come Meta: lo scenario `insights_metric_removed` ne toglie una, `insights_few_viewers` fa rispondere 10 alle storie. Scritto a mano dalla documentazione per la v27.0: **non verificato**.
- Le foto dei profili su `<url>/pictures/<nome>.jpg`, senza token, come le serve il CDN di Meta. Nelle fixture gli indirizzi iniziano con `{{mock}}`, che il mock sostituisce con il proprio indirizzo; le immagini stanno in `fixtures/pictures/`. Un nome che non c'è risponde 404, come un indirizzo di Meta scaduto.

## Dati iniziali

Gli id sono in `META_MOCK` (`src/index.ts`).

| Cosa | Visto da |
|---|---|
| Business dell'agenzia con due Pagine: «Forno Luce» con Instagram collegato, «Bottega Verde» senza | utente di sistema (`me/accounts`, `owned_pages`, `client_pages`) |
| Gli Instagram assegnati all'utente di sistema, con e senza Pagina | utente di sistema (`me/assigned_instagram_accounts`, la chiamata che Feedway usa) |
| Profilo solo Instagram nel business dell'agenzia (`studio.rossi`) | utente di sistema (`me/assigned_instagram_accounts`; anche `instagram_business_accounts`, che su Meta vera risponde 100/33) |
| Portfolio di un cliente con un profilo solo Instagram (`palestra.nord`) | accesso unificato |
| Profilo Instagram condiviso (`caffe.centrale`), per la Scelta 2 del piano | entrambi |
| Portfolio con solo un profilo Instagram personale: nessun account | accesso unificato con lo scenario `personal_ig_profile` |

## Scenari

`token_expired`, `permission_missing`, `asset_removed`, `post_deleted` (un post uscito e poi tolto: sparisce dagli elenchi e il suo id risponde 100/33, o 10 con `code: 10`; `post_restored` lo rimette), `quota_exhausted` (anche `media_publish` risponde 9/2207042), `rate_limited`, `transient_error`, `error` (qualsiasi codice della tabella degli errori), `timeout`, `malformed`, `html_5xx`, `access_denied`, `personal_ig_profile`, `page_without_token`, per la pubblicazione `container_in_progress` (i contenitori nuovi, solo video o `all`, restano `IN_PROGRESS` per `reads` letture), `container_error` (`code`: 2207026, o 2207077), `container_expired` (`media_publish` risponde -2/2207020), `publish_timeout_but_created` (pubblica e risponde dopo `delayMs`: l'esito incerto; una volta, se `times` manca; su Facebook vale per ogni chiamata che pubblica) e `resumable_refused` (niente contenitori con `upload_type=resumable`; `code`), `upload_interrupted` (l'invio dei byte cade `midway` o all'`answer`, dopo che i byte sono arrivati), `upload_processing_failed` (l'invio su Instagram risponde 400 `ProcessingFailedError`; il video c'è lo stesso `now`, dalla seconda lettura `later`, o `never`) e `media_download_failed` (su Facebook una foto risponde 324/2069019, un video 389), per i collaboratori di Instagram `collaborator_rejected` (il contenitore con `collaborators`, o con `username`, risponde 100 senza sottocodice: la risposta vera di Meta non è verificata) e `collaborator_answered` (`Accepted` o `Declined`, per `username` o per tutti), per Facebook `duplicate_post` (506), `video_processing` (i video nuovi restano in elaborazione per `reads` letture), `video_error` e `page_token_missing`, per le foto `picture_changed` (un nodo cambia foto e indirizzo) e `media_url_changed` (un post pubblicato cambia l'indirizzo della foto), `picture_not_image` e `picture_redirect`. Gli errori dell'infrastruttura raggiungono le foto solo se il loro `path` le nomina (`/pictures/forno.jpg`). Le opzioni sono descritte in `src/scenarios.ts`; `token_expired` accetta anche `subcode` (458: il cliente ha tolto l'autorizzazione). Gli errori dell'infrastruttura accettano `path` (senza versione, per esempio `/me/accounts`) e `times`.

## Fixture

Le risposte stanno in `fixtures/`: `objects.json` (i nodi come li restituisce Meta), `edges.json` (gli elenchi), `tokens.json` (a chi appartiene ogni token, cosa vede e i dati di `debug_token`), `app.json` e `logins.json`.

Sono nate **scritte a mano** dalla documentazione di Meta. Il 2026-11-12 la prova dal pannello su Meta vera ha registrato 73 risposte dell'utente di sistema (`debug_token`, `me/accounts`, `me/assigned_instagram_accounts`, `content_publishing_limit`), e la parte che le riguarda è stata allineata a quelle:

- `debug_token` dell'utente di sistema: `type` `SYSTEM_USER`, `expires_at` e `data_access_expires_at` a `0`, `public_profile` tra i permessi, ambiti granulari **senza** `target_ids`;
- un token revocato nel Business Manager: errore 190 con sottocodice **460**, HTTP 401, e in `debug_token` `expires_at` resta `0`;
- un errore 190 risponde con HTTP 401; un `appsecret_proof` fatto con un secret vecchio dà 400, codice 100, senza sottocodice;
- la prova dell'app (`debug_token` con l'App ID come `input_token`) dà 200 con `is_valid: false` e l'errore 190; con un secret sbagliato, 401 e 190.

Dal 21 al 23 novembre 2026 la prova della 0.13.0 e della 0.13.1 su Meta vera ha registrato **236 risposte**: 220 della pubblicazione, 15 del collegamento (`debug_token`, `me/accounts`, `me/assigned_instagram_accounts`) e 1 di `business` (D-108). Della pubblicazione: Instagram (contenitori di foto, video, reel, storie e caroselli, `media_publish`, letture dei post e delle storie, `content_publishing_limit`) e Facebook (token della Pagina, foto pubblicate e non, `feed` con più foto, reel e storie video a fasi con il caricamento ospitato, video, storie di foto, letture). Tutte con stato 200: nessun errore e nessun timeout è stato registrato, perché un timeout non ha risposta. Rilette una per una: nessun dato reale. La pubblicazione del mock era già della stessa forma. Le differenze nei campi che Feedway legge, o che servono a riconoscere la risposta, sono state corrette nel codice (`src/publishing.ts`, `src/facebook-publishing.ts`); i campi che Feedway non legge non sono stati copiati (`message` di `video-upload` e dei `finish`, `bytes_transferred`, `copyright_check_status` e `publish_time` dei video, `paging` degli elenchi):

- `GET /{page}/stories`: `status` in minuscolo (`published`) e `creation_time` come **testo di secondi** («1795276588»), non come data. Feedway lo leggeva come data e la ricerca di una storia dall'esito incerto non la trovava mai: corretto in `graph-client.ts`;
- `GET /{container}`: accanto a `status_code` c'è sempre il testo `status` («Finished: …», «In Progress: …»);
- `video_reels` con `upload_phase=finish` risponde anche con un `post_id` diverso dall'id del video (Feedway tiene quello del video);
- `POST /{page}/feed` risponde anche `post_supports_client_mutation_id: true`.

Su Meta vera anche il contenitore di una foto o di un carosello può restare `IN_PROGRESS` per una lettura: nel mock lo fa lo scenario `container_in_progress` con `all`.

Restano scritte a mano, e **non verificate**: le risposte dell'accesso unificato (Task 7, rinviato), gli errori della pubblicazione (codici, sottocodici, rifiuti di Meta), `DELETE` di foto e video non pubblicati e le forme di `permalink`, `permalink_url` e testi, che la registrazione oscura. Le registrazioni originali non sono nel repository: si aggiornano i file e il codice qui sopra.

## Registrare le risposte di Meta vera

Si fa solo durante una prova concordata su Meta vera, su un'installazione con `META_MODE=live`. Mai da test o script.

1. Nel file `.env` dell'installazione aggiungi `META_RECORD_DIR=/media/meta-record`. Il container è in sola lettura: la cartella deve stare nel volume `media`.
2. Ricrea pannello e lavori, dalla cartella dell'installazione: `./scripts/compose.sh up -d web worker`.
3. Fai la prova dal pannello. Ogni risposta di Meta diventa un file `<avvio>-<sigla>-<numero>-<chiamata>.json`. Pannello e lavori scrivono nella stessa cartella con sigle diverse, così nessun file ne sovrascrive un altro.
4. Alla fine togli la riga da `.env` e ricrea di nuovo pannello e lavori. Poi copia la cartella fuori dal volume e cancellala da lì (i due servizi usano lo stesso volume):

   ```bash
   ./scripts/compose.sh cp web:/media/meta-record ./meta-record
   ./scripts/compose.sh exec web rm -rf /media/meta-record
   ```

I file escono già oscurati: niente token, segreti, `appsecret_proof`, cursori, testi degli errori, parametri firmati delle immagini (`oh`, `oe`). Id e nomi diventano valori finti, stabili solo dentro la stessa sigla: ogni sigla numera da capo, quindi in due sigle lo stesso id finto può indicare due account diversi. I file di sigle diverse non si uniscono così come sono. Prima di metterli in `fixtures/` vanno riletti uno per uno: chi li copia controlla che non resti nessun dato reale.
