# Meta: cosa dice la documentazione ufficiale

Verifiche del Task 1 della tappa 3: ciò che i task successivi danno per buono sulla Graph API. Ogni riga ha la fonte e la data in cui è stata letta. Quello che la documentazione non dice è scritto **non verificato**: una parte è stata provata a mano il 2026-11-11 (sotto), il resto si prova nel Task 13, mai da test o script (`AGENTS.md`).

Tutte le pagine sono state lette il **2026-11-09**. Gli indirizzi senza dominio stanno su `https://developers.facebook.com`. Le fonti non di Meta sono segnate come tali e da sole non bastano.

Il **2026-11-12** Matteo ha provato Feedway 0.8.0 dal pannello su Meta vera, con la registrazione delle risposte accesa: i risultati sono nella sezione [Prova dal pannello del 2026-11-12](#prova-dal-pannello-del-2026-11-12) e prevalgono su tutto il resto.

Il **2026-11-11** Matteo ha provato a mano su Meta vera, con il Graph API Explorer e l'app «Feedway» in modalità sviluppo: i risultati sono nella sezione [Prova su Meta vera del 2026-11-11](#prova-su-meta-vera-del-2026-11-11) e prevalgono su quanto scritto nelle altre sezioni. Dove una riga è stata smentita, lo dice.

## Prova dal pannello del 2026-11-12

Feedway 0.8.0 sulla VPS, Graph API v25.0 (`META_GRAPH_VERSION`), app «Feedway» in modalità sviluppo con **Require App Secret acceso**, utente di sistema Admin del Business Manager dell'agenzia. Account di prova: una Pagina con il suo Instagram e un Instagram senza Pagina, di un profilo esterno che ha dato accesso al Business Manager dell'agenzia **come partner**. Le 73 risposte registrate (oscurate) sono state rilette e hanno aggiornato `tools/meta-mock`; non sono nel repository.

| Cosa | Esito |
|---|---|
| Require App Secret acceso | Tutte le chiamate di Feedway funzionano: quelle con un token portano `appsecret_proof`; `debug_token` con il token dell'app non ne ha bisogno |
| Prova dell'app (Task 4) | Secret giusto: `debug_token` con l'App ID come `input_token` risponde **200** con `is_valid: false`, errore 190 e `scopes` vuoto, e Feedway dice «Funziona». Secret sbagliato: **401**, codice 190 senza sottocodice |
| `debug_token` dell'utente di sistema | `type` `SYSTEM_USER`, **`expires_at: 0`** e **`data_access_expires_at: 0`** (valori grezzi), `public_profile` aggiunto ai sei permessi, `granular_scopes` **senza** `target_ids`, `user_id` presente |
| Token revocato | «Revoca token» nel Business Manager. Poi `me/accounts` risponde **401, 190/460**; `debug_token` dà `is_valid: false`, 190/**460** e `expires_at` resta 0. Feedway mette il collegamento in `revoked` («l'accesso è stato tolto», dalla 0.15.0; prima `expired`, D-131.3) e gli account «Da ricollegare»; «Ricollega» con un token nuovo li riporta attivi, con le assegnazioni ai clienti |
| «Revoca token» | Revoca **tutti** i token dell'utente di sistema insieme: non si sceglie quale. Quindi non si è potuto provare se un token vecchio resta valido dopo averne generato uno nuovo |
| App Secret reimpostato | Il secret vecchio smette **subito** di valere. Con il vecchio ancora in Feedway, le chiamate con un token danno **400, codice 100 senza sottocodice** (`appsecret_proof` non valido) e `debug_token` 401/190. I token dell'utente di sistema **restano validi**: basta salvare il secret nuovo |
| Link alle impostazioni del business | `business.facebook.com/settings/system-users?business_id=<id>` apre gli utenti di sistema del business giusto |
| Pagina con accesso parziale | Con «Contenuti» (e senza «Gestisci») `me/accounts` dà il token della Pagina: si importa |
| Account di un cliente partner | La Pagina e i due Instagram, anche quello senza Pagina, compaiono in `me/accounts` e `me/assigned_instagram_accounts` e si importano. Quota: `quota_usage` 0, `quota_total` 100 |
| Account tolto all'utente di sistema | Sparisce da `me/assigned_instagram_accounts` alla prima chiamata dopo: diventa inattivo alla sincronizzazione |
| Post pubblicati con l'app in sviluppo | Pubblicare funziona anche in sviluppo. I post dell'11/11 si vedevano in una finestra anonima, ma la prova della 0.13.0 (21–23/11) l'ha **smentito per Facebook**: foto e reel si vedono nelle loro sezioni, i post con il testo sulla Pagina li vede solo chi ha un ruolo nell'app. Su Instagram i post sono pubblici. Per Facebook serve la modalità Live (D-119) |

Non provato: la stessa cosa con un cliente vero (non un profilo di prova); un Instagram condiviso come partner da un Business Manager diverso da quello del profilo di prova.

## Prova su Meta vera del 2026-11-11

Graph API v26.0 (l'Explorer offre solo v26.0 e v27.0), app in modalità sviluppo, Business Manager dell'agenzia con un utente di sistema Admin. Nessun token è passato in chat né nel repository. Gli esiti completi, chiamata per chiamata, li conserva Matteo (`handoff/tappa-3/esiti-prova-meta.md` nella cartella del progetto).

### Utente di sistema: verificato

| Cosa | Esito |
|---|---|
| Generazione del token | Scadenza «Mai», i sei permessi della specifica tutti presenti. Se l'app non ha ancora i permessi delle Pagine, Meta avvisa («autorizzazioni non aggiunte alla tua app: `pages_read_engagement`, `pages_manage_posts`») e con **Continua** li aggiunge da solo. Va scritto nella guida di configurazione (Task 12 e 13) |
| `debug_token` (dal debugger dei token, uguale con v25.0 e v27.0) | Tipo **System User**, scadenza **Mai**, accesso ai dati **Mai**, valido. Permessi: i sei, più `public_profile` aggiunto da Meta. Ambiti granulari: tutti «Applies to all objects», **senza id**. C'è un id utente per l'app. Il valore grezzo di `expires_at` non è stato letto (il debugger mostra «Mai») |
| `me/accounts?fields=id,name,tasks,instagram_business_account{…}` | Solo le Pagine **assegnate** all'utente di sistema, con il loro Instagram e i `tasks`. Il token della Pagina si legge con `fields=access_token` |
| `me/assigned_pages` | Le stesse Pagine assegnate, con i `tasks` |
| `me/assigned_instagram_accounts?fields=id,username` | **Tutti** gli Instagram assegnati, con e senza Pagina. Un Instagram assegnato **dopo** la generazione del token compare senza rigenerarlo |
| `me/businesses` | Risponde, ma con `data: []`: l'id del business non si ricava da qui |
| `<business>/owned_pages`, `<business>/client_pages` | Rispondono, ma restituiscono anche Pagine **non assegnate** all'utente di sistema (8 contro 1 nella prova): Feedway non li usa |
| `<business>/instagram_business_accounts`, `owned_instagram_accounts`, `instagram_accounts` | Errore **100 / 33** (GraphMethodException, «Unsupported get request»). `client_instagram_accounts`: errore 100, campo inesistente. Il nodo del business invece si legge |
| `<ig>/content_publishing_limit` | `quota_usage` 0, `quota_total` **100**, `quota_duration` 86400 |
| Pubblicazione su Instagram con Pagina | `POST <ig>/media` (`image_url`, `caption`), `status_code` subito `FINISHED`, `POST <ig>/media_publish` (`creation_id`): **ok**, il post è online |
| Pubblicazione su Instagram **senza** Pagina | Stessi passi: **ok** |
| Pubblicazione sulla Pagina | Con il token della Pagina, `POST <pagina>/photos` (`url`, `message`): **ok**. Basta l'accesso **parziale** alla Pagina con «Contenuti» |
| Permessi della pubblicità | `ads_management` e `ads_read` **non servono** per pubblicare, né su Instagram né sulla Pagina |

Non provato allora: la visibilità dei post creati dall'app in modalità sviluppo per chi non ha ruoli nell'app (provata con la 0.13.0: su Facebook i post con il testo non si vedono, D-119); le chiamate con **Require App Secret** acceso (era spento durante la prova, riacceso alla fine); `me/accounts` con più di una pagina di risultati.

### Accesso unificato: verificato in parte

Configurazione «API Instagram (accesso unificato)» proposta da Meta: token dell'utente di sistema, scadenza «Mai», risorse Account Instagram e Account pubblicitari. Permessi chiesti: `ads_management`, `ads_read`, `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages`.

| Cosa | Esito |
|---|---|
| Dialogo | L'indirizzo con `config_id` e senza `scope` funziona; Meta passa per `business.facebook.com` |
| Modalità sviluppo | «Continua con Instagram» con un profilo **senza ruoli** nell'app: «App non attiva». Con l'app in sviluppo entra solo chi ha un ruolo: **i clienti veri entrano solo con l'app in modalità Live**, cioè dopo la revisione delle autorizzazioni |
| «Continua con Facebook» | Con un amministratore dell'app: scelta del portfolio, degli account Instagram e (facoltativo) dell'account pubblicitario, poi ritorno all'indirizzo registrato con `code` e `state` |
| Scambio del codice | `GET /oauth/access_token` con `client_id`, `client_secret`, `code` e lo stesso `redirect_uri`: **ok**. La risposta ha solo `access_token` e `token_type: "bearer"`, **senza `expires_in`** |
| Il token | Tipo **System User**, scadenza **Mai**, accesso ai dati **Mai**. Appartiene a un utente di sistema nuovo, «Feedway System User», creato da Meta nel portfolio scelto. Id utente per l'app «Sconosciuto» nel debugger |
| Permessi concessi | **Solo** `instagram_basic`, `instagram_content_publish`, `instagram_manage_comments`, `instagram_manage_messages` e `public_profile`. Niente `ads_*` (nessun account pubblicitario scelto) e niente `business_management`. Ambiti granulari senza id |
| `me?fields=id,name,client_business_id` | Ok: restituisce l'id del portfolio scelto |
| Elenco degli account scelti | `me/assigned_instagram_accounts` e `me/accounts`: **vuoti**. `<client_business_id>/owned_instagram_accounts`: errore **200** «Requires business_management permission». `<client_business_id>/instagram_business_accounts`: errore **200** «Missing perms» |
| Uso dell'account scelto | `<ig>/content_publishing_limit` con questo token: **ok**. Il token funziona sull'account, ma Feedway **non ha un modo provato per elencarlo** |

Domanda aperta: aggiungere `business_management` alla configurazione e leggere `<client_business_id>/owned_instagram_accounts` (non provato). Non provati: lo stesso `user_id` dopo un secondo accesso, la durata del codice.

### Versione
Nelle impostazioni dell'app («Aggiorna la versione dell'API») si scelgono solo **v26.0** (attuale) e **v27.0**. La **v27.0 esiste** (verificato il 2026-11-11). Il debugger dei token accetta ancora v25.0. **Non verificato**: se le chiamate con `v25.0` di un'app creata dopo l'uscita della v26.0 vengono trattate come v26.0. Feedway resta su `META_GRAPH_VERSION=v25.0` finché Meta non pubblica la data di ritiro della v26.0 (serve a `META_GRAPH_VERSION_SUNSET`); se compaiono errori di versione, si passa prima.

## Versione della Graph API

| Versione | Uscita | Ritiro | Fonte |
|---|---|---|---|
| v26.0 | 2026-07-29 | non ancora pubblicato ("TBD") | [Versions](https://developers.facebook.com/docs/graph-api/changelog/versions) |
| **v25.0** | 2026-02-18 | **2028-07-29** | stessa pagina |
| v24.0 | 2025-10-08 | 2028-02-18 | stessa pagina |
| v23.0 | 2025-05-29 | 2027-10-08 | stessa pagina |

- **Scelta: v25.0.** È la più recente con una data di ritiro pubblicata, e mancano più di 12 mesi (piano, Task 1). La v26.0 è più nuova ma senza data di ritiro, e `META_GRAPH_VERSION_SUNSET` deve averne una.
- **Cosa cambia da v24.0 a v25.0 per Feedway: niente.** Il changelog della v25.0 ritira metriche delle statistiche delle Pagine e dei post (impression e visualizzazioni video; il ritiro vale per tutte le versioni), toglie i metadati dei campi da `metadata=1` (su tutte le versioni dal 2026-05-19) e porta cambi alla pubblicità e ai webhook. Nessun cambio per Instagram, login, `debug_token`, utenti di sistema, `owned_pages` o `client_pages`. Fonte: [Version 25.0](https://developers.facebook.com/docs/graph-api/changelog/version25.0). Le statistiche arrivano dopo la 1.0 (§18.2): quando si fanno, si usano le metriche nuove (`page_media_view`, `post_total_media_view_unique` e simili).
- **La v27.0 esiste (verificato il 2026-11-11, nelle impostazioni dell'app).** Gli esempi delle pagine di riferimento di Meta usano già `v27.0` (per esempio [content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit)), e un articolo non di Meta la dà uscita il 2026-11-04 ([relevantaudience.com](https://www.relevantaudience.com/meta/meta-marketing-api-v27-product-showcase-device-expansion-defaults/)). La pagina Versions, letta lo stesso giorno, non la elenca ancora. Il changelog delle versioni 26.0 e 27.0 non si apre da qui. Quando Meta pubblica la data di ritiro della v26.0 si rivaluta il passaggio, con una PR.
- **Non verificato: i cambi del 2026-10-27 su tutte le versioni.** Secondo un articolo non di Meta ([fixmation.dev](https://fixmation.dev/blog/meta-graph-api-27-october-all-versions)), da quel giorno su ogni versione falliscono le richieste con `date_format` e quelle con più oggetti insieme (`GET /?ids=…`), e i parametri `pretty` e `debug` vengono ignorati. Il client del Task 3 non usa nessuno dei due: una richiesta per oggetto, date lette come arrivano.
- In configurazione: `META_GRAPH_VERSION=v25.0` e `META_GRAPH_VERSION_SUNSET`. Per v24.0 e v25.0 Feedway conosce la data; per un'altra versione la variabile è obbligatoria. Il promemoria del Task 11 avvisa 90 giorni prima (§8.4).

## Accesso unificato (`meta_business_login`, ADR 020)

| Cosa | Cosa dice Meta | Fonte |
|---|---|---|
| Che cos'è | Facebook Login for Business con una configurazione (`config_id`). È "the recommended setup for new integrations" e il cliente entra con Instagram o con Facebook | [Instagram API with Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login), [Overview](https://developers.facebook.com/documentation/instagram-platform/overview) |
| Pagina Facebook | Non serve ("Your clients don't need a Facebook Page"); serve un portfolio business | stesse pagine |
| Host | `graph.facebook.com` (il vecchio login Instagram usa `graph.instagram.com`) | [Overview](https://developers.facebook.com/documentation/instagram-platform/overview) |
| Dialogo | `https://www.facebook.com/<versione>/dialog/oauth` con `client_id`, `redirect_uri`, `state` (obbligatori), più `config_id`, `response_type=code` e `override_default_response_type=true` per un token dell'utente di sistema. Con `config_id` non si passa `scope` ("config_id has replaced scope") | [Manual flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow), [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/); indirizzo provato con Matteo il 2026-11-03 (ADR 020) |
| Annullamento | Il ritorno porta `error=access_denied`, `error_reason=user_denied` e `error_description` | [Manual flow](https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow) |
| Scambio del codice | `GET https://graph.facebook.com/<versione>/oauth/access_token` con `client_id`, `client_secret`, `code` e lo stesso `redirect_uri` del dialogo, solo dal server. L'esempio di Login for Business non mostra `redirect_uri`: il client lo manda sempre, come chiede il manual flow | stesse pagine |
| `appsecret_proof` nello scambio | Non previsto: l'esempio non lo usa, e lo scambio ha già `client_secret` | [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) |
| Tipo di token | *Business Integration System User access token*: del portfolio del cliente, non della persona; "keeps working if that person leaves the business" | [Unified Login](https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login), [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) |
| Scadenza | "Defaults to never expire". Con l'API di gestione dei token si può chiedere un token a 60 giorni (`set_token_expires_in_60_days`): Feedway non lo fa | [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) |
| Durata e uso del codice | La documentazione non lo dice. **Non verificato**: il client lo scambia subito e una volta sola | — |
| Portfolio del cliente | `GET /me?fields=client_business_id` con il token restituisce l'id del portfolio del cliente | [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/), [User](https://developers.facebook.com/docs/graph-api/reference/user/) |
| Account visibili | "Your app can only access the assets that were designated by your business client". La documentazione **non dice con quale chiamata si elencano** | [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) |

**Come si trovano gli account dopo l'accesso: provato in parte il 2026-11-11.** Con i permessi della configurazione proposta da Meta le candidate 2 e 3 non funzionano (sezione della prova, sopra); la 1 (`owned_pages` e `client_pages` del portfolio del cliente) non è stata provata. Le chiamate candidate, come scritte prima della prova:
1. `GET /{client_business_id}/owned_pages` e `GET /{client_business_id}/client_pages`, poi per ogni Pagina il campo `instagram_business_account` (le due chiamate: [owned_pages](https://developers.facebook.com/docs/graph-api/reference/business/owned_pages/), [client_pages](https://developers.facebook.com/docs/graph-api/reference/business/client_pages/));
2. `GET /{client_business_id}/instagram_business_accounts`, che restituisce nodi IG User: dovrebbe coprire i profili Instagram senza Pagina ([instagram_business_accounts](https://developers.facebook.com/docs/graph-api/reference/business/instagram_business_accounts/)). Attenzione: la pagina [IG User](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/) descrive `id` come "Available for Page-backed Instagram accounts";
3. `GET /me/accounts`, come per l'utente di sistema.

Se nessuna delle tre restituisce un profilo solo Instagram con cui si legge `content_publishing_limit`, ci si ferma e si decide con Matteo prima del Task 12 (piano, Task 1).

**Stesso utente, stesso collegamento (Scelta 4 del piano).** `debug_token` restituisce `user_id` (sotto). La documentazione non dice se lo stesso cliente che rifà l'accesso riceve lo stesso id: **non verificato**, si prova alla fine del Task 7 facendo l'accesso due volte.

## Permessi

Descrizioni e dipendenze dal [Permissions Reference](https://developers.facebook.com/docs/permissions) (2026-11-09):

| Permesso | A cosa serve | Dipende da |
|---|---|---|
| `pages_show_list` | Elenco delle Pagine che la persona gestisce | — |
| `pages_read_engagement` | Leggere contenuti e dati della Pagina | `pages_show_list` |
| `pages_manage_posts` | Creare, modificare, eliminare i post della Pagina | `pages_read_engagement`, `pages_show_list` |
| `instagram_basic` | Leggere profilo e contenuti dell'account Instagram | `pages_read_engagement`, `pages_show_list` |
| `instagram_content_publish` | Pubblicare foto e video nel feed | — |
| `business_management` | Leggere e scrivere con la Business Manager API | — |
| `ads_management`, `ads_read` | Pubblicità | — |
| `pages_manage_engagement`, `pages_read_user_content` | Facoltativi, solo per la copertina di un reel su Facebook (`POST /{video-id}/thumbnails`, D-120.9) | `pages_read_engagement`, `pages_show_list` (non verificato) |
| `instagram_manage_insights`, `read_insights` | Facoltativi, solo per le statistiche (piano 12b, D-150): il primo per i profili Instagram, il secondo per le Pagine. Senza, la pubblicazione non cambia | `instagram_basic`, `pages_read_engagement` (non verificato) |

### Per tipo di collegamento

| Tipo | Permessi | Fonte e stato |
|---|---|---|
| `meta_system_user` | `pages_show_list`, `pages_read_engagement`, `pages_manage_posts`, `instagram_basic`, `instagram_content_publish`, `business_management` | Elenco della specifica §8.1, coerente con le dipendenze sopra e con i permessi di [content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit) |
| `meta_business_login` (configurazione di Feedway) | Gli stessi sei | `instagram_basic` e `instagram_content_publish` sono quelli che Meta indica per l'accesso unificato ([content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit)); i `pages_*` servono alla strada Facebook; `business_management` serve a leggere i portfolio. La lista dei permessi dell'accesso unificato **non è pubblicata** ([Overview](https://developers.facebook.com/documentation/instagram-platform/overview) rimanda a una pagina che non li elenca): non verificato |

- **Non chiedere** pubblicità (`ads_*`), messaggi (`instagram_manage_messages`, `pages_messaging`), commenti e statistiche: la 1.0 non li usa (§8.1, §18.2). La configurazione proposta da Meta chiede anche pubblicità e messaggi: vanno tolti nella dashboard.
- **Non verificato: servono `ads_management` o `ads_read`?** Meta li chiede "if the app user was granted a Page role through Business Manager" ([Content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing), [IG User](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/)). È il caso delle Pagine nel Business Manager di Trendy, e può esserlo anche per le Pagine che il cliente concede con l'accesso unificato, che passano dal suo portfolio. Se servono, vanno aggiunti anche alla configurazione dell'accesso unificato, altrimenti la pubblicazione fallirebbe senza un errore chiaro. Se servono, il controllo dei permessi lo segnala (§8.1, passo 4).
- **Tutti i permessi sono necessari**: con Login for Business, se la persona non li concede tutti, l'app non ne riceve nessuno ([Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/)).
- **I permessi concessi si leggono sempre da `debug_token`** (`scopes` e `granular_scopes`, che per ogni permesso dà gli id degli oggetti). Con `config_id` l'indirizzo di ritorno non li contiene.

## Utente di sistema (`meta_system_user`)

| Cosa | Cosa dice Meta | Fonte |
|---|---|---|
| Scadenza | I token degli utenti di sistema del Business Manager "won't expire solely based on time", ma possono essere invalidati per altri motivi | [Access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens) |
| Pagine assegnate | `GET /me/accounts`: "The Facebook Pages that a person owns or is able to perform tasks on", con `tasks` per ogni Pagina. Per gli account Instagram si chiede il campo `instagram_business_account` | [User accounts](https://developers.facebook.com/docs/graph-api/reference/user/accounts/), [Business Login for Instagram](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/business-login-for-instagram) |
| Pagine del portfolio | `GET /{business-id}/owned_pages` (Pagine del portfolio) e `GET /{business-id}/client_pages` (Pagine dei clienti a cui il portfolio ha accesso, con `permitted_tasks`). Paginate, con `summary=total_count`. La documentazione non nomina il permesso: **non verificato**, probabilmente `business_management` | [owned_pages](https://developers.facebook.com/docs/graph-api/reference/business/owned_pages/), [client_pages](https://developers.facebook.com/docs/graph-api/reference/business/client_pages/) |
| Token delle Pagine | Si leggono da `me/accounts`; un token di Pagina di lunga durata "do not have an expiration date" | [User accounts](https://developers.facebook.com/docs/graph-api/reference/user/accounts/), [Long-lived tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived) |
| Id del business | `GET /{user-id}/businesses` esiste, ma la pagina non dice se risponde a un utente di sistema: **non verificato**. `client_business_id` vale solo per il token dell'accesso unificato | [User businesses](https://developers.facebook.com/docs/graph-api/reference/user/businesses/), [User](https://developers.facebook.com/docs/graph-api/reference/user/) |
| Nome del business | `GET /{business-id}?fields=name` con l'ID scritto nell'integrazione; senza, `me/businesses` con un solo risultato (che il 2026-11-11 rispondeva vuoto). Solo per il titolo della riga nei Collegamenti (B11 b): **verificato** con l'ID scritto nell'integrazione e «Sincronizza» (prova della 0.13.1, 23/11: «Trendy - SMM Agency»); il ricorso a `me/businesses` **non verificato** | [Business](https://developers.facebook.com/docs/marketing-api/reference/business/) |

**Come Feedway elenca gli account dell'utente di sistema** (Task 6, corretto dopo la prova del 2026-11-11). `me/accounts` per le Pagine assegnate, con il loro token e il loro Instagram, e `me/assigned_instagram_accounts` per tutti gli Instagram assegnati, con o senza Pagina; senza doppioni per id. Un Instagram che arriva anche da una Pagina tiene quella Pagina come `page_id`. Gli archi del business non si leggono più: `owned_pages` e `client_pages` danno Pagine non assegnate, e quelli di Instagram rispondono 100/33. Una Pagina che arriva senza `access_token` è «non importabile: manca il ruolo». La lettura segue solo il cursore `after` sull'indirizzo della Graph API di Feedway, mai `paging.next`: si ferma con un errore dopo 40 richieste o se un cursore torna. Il token incollato vale solo se `debug_token` lo dà valido, della stessa app e con tutti i permessi; `expires_at` assente o `0` vale "non scade". Elenco e tipo del token verificati il 2026-11-11; il valore grezzo di `expires_at` no.

**Conseguenza per il Task 4.** La documentazione non dà un modo sicuro di leggere l'id del business con il token dell'utente di sistema. Come prevede il piano, il Task 4 aggiunge `businessId` al `config` dell'integrazione Meta (l'Owner lo copia da Impostazioni del business), con il suo test. Provato il 2026-11-11: `me/businesses` risponde vuoto, quindi non serve a precompilarlo. Dopo la correzione dell'elenco, `businessId` non serve più a trovare gli account: dal Task 5 della tappa 7 serve solo a leggere il nome del Business.

## Salute

| Controllo | Cosa dice Meta | Fonte |
|---|---|---|
| `debug_token` | `GET /debug_token?input_token=…` con un token dell'app (`{app-id}\|{app-secret}`, o quello da `grant_type=client_credentials`) o di uno sviluppatore dell'app. Campi: `app_id`, `type`, `application`, `expires_at`, `data_access_expires_at`, `is_valid`, `issued_at`, `scopes`, `granular_scopes`, `user_id`, `profile_id`, `error` (`code`, `subcode`, `message`) | [debug_token](https://developers.facebook.com/docs/graph-api/reference/v7.0/debug_token), [Debugging](https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging), [Access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens) |
| `expires_at = 0` | La documentazione non dice cosa significa. Per l'utente di sistema il valore grezzo è `0` sia per `expires_at` sia per `data_access_expires_at` (verificato il 2026-11-12), e il debugger mostra «Mai». `0` vale "non scade" solo per i token che secondo Meta non scadono: quello dell'utente di sistema e quello dell'accesso unificato (*Business Integration System User*, valore grezzo **non verificato**) | — |
| Token invalidati | Meta non avvisa: lo si scopre quando una chiamata fallisce ("access tokens may be invalidated before the expected expiration time"). Per questo il controllo è giornaliero | [Debugging](https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging) |
| Quota Instagram | `GET /{ig-user-id}/content_publishing_limit?fields=quota_usage,config`, `since` facoltativo (al massimo 24 ore fa). Risposta: `quota_usage` e `config.quota_total` (oggi 50) con `config.quota_duration` (86400 secondi). La guida alla pubblicazione dice invece 100 post: si usa sempre il valore letto | [content_publishing_limit](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/content_publishing_limit), [Content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing) |
| Data Use Checkup | Annuale; non serve in modalità sviluppo, ma va fatto prima di passare l'app in Live. La documentazione **non indica un'API** per leggere la scadenza | [Data Use Checkup](https://developers.facebook.com/documentation/resp-plat-initiatives/individual-processes/data-use-checkup.md) |

**Conseguenza per il Task 4.** Senza un'API, la scadenza del Data Use Checkup la inserisce l'Owner nell'integrazione Meta, come prevede il piano. Il promemoria del Task 11 la usa. Finché l'app resta in sviluppo il campo può restare vuoto.

**Prova dell'app (Task 4).** Meta non ha una chiamata che controlla solo App ID e secret. Feedway chiama `debug_token` autorizzato con il token dell'app (nell'intestazione) e con l'App ID, che non è un segreto, come `input_token`: con un secret sbagliato l'autorizzazione fallisce (401, 190). Il secret non viaggia mai in un indirizzo, dove un proxy potrebbe registrarlo. Verificato il 2026-11-12.

## `appsecret_proof`

- Si calcola come HMAC-SHA256 del token con il secret dell'app come chiave (`hash_hmac('sha256', $access_token, $app_secret)` nell'esempio di Meta, quindi in esadecimale) e si passa come parametro `appsecret_proof` a ogni chiamata. Fonte: [Securing requests](https://developers.facebook.com/docs/graph-api/securing-requests).
- Con **Require App Secret** attivo nella dashboard (Impostazioni dell'app → Avanzate) le chiamate senza il parametro falliscono. Va attivato nell'app Feedway (lo fa Matteo): Feedway chiama Meta solo dal server e lo manda sempre (§8.6).
- È obbligatorio per l'API di gestione dei token degli utenti di sistema (`/{client_business_id}/system_user_access_tokens`). Fonte: [Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/).
- Non si usa in `debug_token` con il token dell'app, che contiene già il secret: verificato il 2026-11-12 con Require App Secret acceso. Nello scambio del codice: **non verificato** (accesso unificato, Task 7).

## Intestazioni d'uso

Fonte: [Rate Limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) (2026-11-09).

| Intestazione | Quando arriva | Contenuto |
|---|---|---|
| `X-App-Usage` | Chiamate con token dell'app o di una persona (limiti "di piattaforma") | JSON con `call_count`, `total_cputime`, `total_time`: percentuali su un'ora mobile. A 100 di `total_cputime` o `total_time` le chiamate possono essere limitate |
| `X-Business-Use-Case-Usage` | Pagine con token di Pagina o di utente di sistema, e Instagram (tranne i messaggi): limiti "per caso d'uso" (BUC). Se valgono entrambi, vale il BUC | JSON con chiave l'id del business e una lista di oggetti con `type` (`pages`, `instagram`, …), `call_count`, `total_cputime`, `total_time`, `estimated_time_to_regain_access` (minuti) |

- Il client del Task 3 legge le due intestazioni e, sopra l'80%, il worker rallenta (§8.6). `estimated_time_to_regain_access` dà l'attesa quando un limite è superato.
- Limite di Instagram: 4800 × impression in 24 ore mobili, per app e utente. Dipende dalle impression, non dal numero di account: la regola dell'80% lo copre.

## Errori

Formato di un errore ([Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling)): `{ "error": { "message", "type", "code", "error_subcode", "error_user_title", "error_user_msg", "fbtrace_id" } }`. La pagina non nomina `is_transient`: il client non lo usa. Si classifica per `code` e `error_subcode`, mai per il testo (ricerca su Postiz e OpenPost, 2026-11-03). Dell'errore si conservano solo stato HTTP, `code`, `error_subcode`, `fbtrace_id` e `Retry-After`.

| Codice / sottocodice | Significato secondo Meta | Classe | Effetto in Feedway | Fonte |
|---|---|---|---|---|
| 190 (senza sottocodice), 190/463, 190/467 | Token scaduto, revocato o non valido | `permanent` | collegamento `expired` | [Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling), [Debugging](https://developers.facebook.com/docs/facebook-login/guides/%20access-tokens/debugging) |
| 190/458 | L'utente ha tolto l'autorizzazione all'app | `permanent` | collegamento `revoked` | stesse pagine |
| 190/460 | Password cambiata o uscita dall'app. Per l'utente di sistema è anche il **token revocato** dal Business Manager (verificato il 2026-11-12) | `permanent` | collegamento `revoked` per l'utente di sistema (D-131.3), `expired` per il login di Facebook; ricollegare | stesse pagine |
| 190/459, 190/464 | Account bloccato da un controllo o non confermato: "needs to log in at https://www.facebook.com" | `permanent` | collegamento `expired`; il messaggio dice di accedere a facebook.com e poi ricollegare | [Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling) |
| 190/492 | "User associated with the Page access token does not have an appropriate role on the Page" | `permanent` | l'account diventa rosso: serve un ruolo sulla Pagina | stessa pagina |
| 10, 200–299 | Permesso non concesso o tolto. **Il codice 10 arriva anche per un post della Pagina tolto dopo l'uscita** (visto il 2026-12-29 nella prova della 0.21.3) | `permanent` | account rosso, con il permesso da concedere; sull'id di un post già uscito vuol dire «forse tolto»: vedi [Un post tolto dopo l'uscita](#un-post-tolto-dopo-luscita) | stessa pagina |
| 3 | L'app non ha la capacità o il permesso per questa chiamata | `permanent` | account rosso | stessa pagina |
| 100/33 | "Unsupported get request": oggetto inesistente, non accessibile per permessi o operazione non supportata. **Non è nella tabella di Meta**: classe dalla ricerca su Postiz e OpenPost | `uncertain` | da solo non rende inattivo un account: un account è inattivo solo se sparisce dall'elenco del collegamento proprietario | non verificato |
| 4 | Limite di chiamate dell'app | `transient` | attesa con le intestazioni d'uso | [Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling), [Rate Limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) |
| 17 | Limite di chiamate dell'utente | `transient` | come sopra | stesse pagine |
| 32 | Limite delle Pagine (token di una persona) | `transient` | come sopra | [Rate Limits](https://developers.facebook.com/docs/graph-api/overview/rate-limiting/) |
| 613 | Limite personalizzato di una singola API (613/1996: volume di richieste incoerente) | `transient` | come sopra | stessa pagina |
| 80001 | Limite BUC delle Pagine (token di Pagina o di utente di sistema) | `transient` | attesa di `estimated_time_to_regain_access` | stessa pagina |
| 80002 | Limite BUC di Instagram | `transient` | come sopra | stessa pagina |
| 341 | Limite dell'applicazione raggiunto | `transient` | attesa | [Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling) |
| 368 | Bloccato temporaneamente per violazioni: "Wait and retry the operation" | `transient` | attesa lunga, senza tentativi ravvicinati | stessa pagina |
| 368/1390008 | Il sottocodice **non è documentato** da Meta: viene dalla ricerca | `transient` | come il 368 | non verificato |
| 1 | "Possibly a temporary problem": "Wait and retry"; se si ripete, controllare che l'API esista | `transient` | pochi tentativi, poi errore | [Handling Errors](https://developers.facebook.com/docs/graph-api/guides/error-handling) |
| 2 | Servizio non disponibile per un momento | `transient` | tentativi con attesa crescente | stessa pagina |
| 506 | Post duplicato | `permanent` | serve alla pubblicazione (tappa 7) | stessa pagina |
| Risposta non JSON con 429 o 5xx | Guasto di Meta (pagina HTML) | `transient` | tentativi con attesa crescente | ricerca su Postiz e OpenPost (non di Meta) |

**Differenza dalla ricerca.** La ricerca del 2026-11-03 classificava il codice 1 come `permanent`. Meta dice di riprovare: qui diventa `transient`, con pochi tentativi.

**Proposta per il Task 3.** La tabella dice `expired` o `revoked` per il collegamento, ma la scelta dello stato è del caso d'uso (Task 10): il client restituisce solo la classe e un motivo (`token_invalid`, `token_revoked`, `checkpoint`, `page_role_missing`, `permission_missing`, `rate_limited`, `blocked`, `not_found_or_forbidden`, `meta_unavailable`).

Gli errori della pubblicazione su Instagram (sottocodici 2207xxx) sono in «Pubblicazione», qui sotto.

## Pubblicazione

Fonti (lette il 2026-11-20): [Content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing), [IG User Media](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media), [IG Container](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-container), [IG User Stories](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/stories), [Instagram Error Codes](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes). Le chiamate e le risposte riuscite sono **verificate** su Meta vera con la prova della 0.13.0 e della 0.13.1 (21–23/11, «Da provare» qui sotto); gli errori e i permalink restano **non verificati**, perché la prova non li ha incontrati. Le scelte provvisorie sono in D-105.

### Instagram (Task 4)

| Tipo | Chiamate di Feedway (`infrastructure/src/platforms/meta/instagram-publish.ts`) |
|---|---|
| Foto | `POST /{ig}/media` con `image_url` e `caption` → stato → `POST /{ig}/media_publish` con `creation_id` |
| Carosello | per ogni file `POST /{ig}/media` con `is_carousel_item=true` (`media_type=VIDEO` per un video, senza `caption`; il video va mandato, qui sotto) → stato dei video fino a `FINISHED` → `POST /{ig}/media` con `media_type=CAROUSEL`, `children` (id separati da virgole, 2–10) e `caption` → `media_publish` |
| Reel | `POST /{ig}/media` con `media_type=REELS`, `upload_type=resumable`, `caption`, `share_to_feed`, `cover_url` oppure `thumb_offset` (millisecondi; `cover_url` vince se ci sono tutti e due) → invio del video → stato fino a `FINISHED` → `media_publish` |
| Storia | `POST /{ig}/media` con `media_type=STORIES` e `image_url`, oppure `upload_type=resumable` e invio del video, senza testo → stato → `media_publish` |

- **Invio dei video (ADR 030, 30/12/2026):** con `upload_type=resumable` la creazione del contenitore risponde `id` e `uri`; Feedway manda i byte con `POST <uri>`, intestazioni `Authorization: OAuth <token>`, `offset: 0`, `file_size`, risposta `{"success":true}`. Si usa l'`uri` di Meta: la chiamata è della `v25.0`, l'indirizzo della `v27.0`. Il campo `video_status` del contenitore dice quanto è arrivato (`uploading_phase.status` e `bytes_transferred`). Riserva: `video_url`, dopo due invii non riusciti, un rifiuto o un contenitore in `ERROR`. Un errore di `rupload` ha la forma `{"debug_info":{"retriable":…,"type":"…","message":"…"}}`; dopo `ProcessingFailedError` si legge il contenitore prima di contare un invio non riuscito.
  **Verificato** su Meta vera il 30/12 con il token dell'utente di sistema: un reel di 7,8 MB fino a `FINISHED`; la creazione del contenitore di una storia e di un video di carosello; dopo un'interruzione Meta dichiara 0 byte e non si riprende con `offset`, ma si ricomincia da 0 sullo stesso contenitore (una volta, pochi secondi dopo). **Verificato** con la prova della 0.21.5 (30/12): reel, storia e carosello completi e pubblicati, `appsecret_proof` nell'indirizzo di invio, un invio interrotto dal riavvio. Ogni invio dura circa 21 secondi, anche per 116 KB. Un reel di 114 MB è stato rifiutato 3 volte su 4 con 400 e `ProcessingFailedError`, una delle quali con il file arrivato. Nella prova della 0.21.6 (1/01/2027) lo stesso video è stato rifiutato al primo invio 3 volte su 3, sempre con `retriable: false` e `message` «Request processing failed»; due volte il file era arrivato lo stesso. Quindi `retriable: false` non vuol dire che il video manca. **Non verificato:** la causa di quei rifiuti, che il messaggio non spiega; gli altri tipi di `debug_info`.
- **Stato del contenitore:** `GET /{container}?fields=status_code,status`; valori `EXPIRED`, `ERROR`, `FINISHED`, `IN_PROGRESS`, `PUBLISHED`. Meta chiede di leggerlo «once per minute, for no more than 5 minutes»: Feedway lo legge al massimo una volta al minuto per contenitore e risponde `wait` al worker, che ripianifica. Con `ERROR` il campo `status` porta il sottocodice.
- **Scadenza:** un contenitore non pubblicato entro 24 ore diventa `EXPIRED`; 400 contenitori ogni 24 ore per account. Feedway ricrea da capo i contenitori scaduti (in `prepare`) e, se scadono prima di `media_publish`, risponde `expired` perché il worker prepari di nuovo.
- **Quota:** 100 post pubblicati con l'API ogni 24 ore mobili secondo la sezione dei limiti (la sezione del carosello dice 50), contati su `media_publish`; un carosello vale uno. Feedway legge `content_publishing_limit` prima di ogni `media_publish`; senza quota la destinazione aspetta (D-105.4).
- **Esito incerto:** `media_publish` non si ripete mai da solo: un timeout, un'interruzione del lavoro, un errore di rete o del server sono incerti (D-105.11). La ricerca legge gli ultimi 25 post (`GET /{ig}/media`) o le storie (`GET /{ig}/stories`) con `id,caption,timestamp,media_type,media_product_type,permalink`: il riferimento dell'arco elenca solo `id`, gli altri campi vengono dalla guida e sono **non verificati**.
- **Verifica (§9.6):** `GET /{media-id}?fields=id,caption,timestamp,media_type,media_product_type,permalink`. Un reel pubblicato ha `media_type` `VIDEO` e `media_product_type` `REELS`; una storia `STORY`; un carosello `CAROUSEL_ALBUM`.
- **Collaboratori (piano 09 Task 15, D-125):** `collaborators`, un array JSON di nomi utente (fino a 3), sul contenitore della foto, del reel e su quello principale del carosello; mai sugli elementi del carosello né sulle storie. Permessi già chiesti (`instagram_basic`, `instagram_content_publish`). Se la creazione con `collaborators` risponde un errore definitivo che Feedway non conosce (`meta_error`, per esempio 100 senza sottocodice), il contenitore si ricrea una volta senza e il post esce; `meta_ids.collaborators` dice i nomi mandati e `dropped` con il codice. Dopo la conferma il worker legge `GET /{media-id}/collaborators?fields=id,username,invite_status` (`Accepted`, `Pending`, `Declined`); Meta elenca solo chi ha i tag di collaborazione attivi. **Non verificato:** il formato del parametro (array JSON), l'errore di un nome che non esiste o di un account che non accetta i tag, `Declined` nella lettura, la notifica all'invitato.
  La documentazione non è d'accordo con sé stessa sul massimo (3 nella creazione, 5 nella lettura): Feedway tiene 3. **Facebook** ha l'invito solo per i reel della Pagina e solo verso altre Pagine ([Reels Publishing API](https://developers.facebook.com/docs/video-api/guides/reels-publishing)): dopo il caricamento `POST /{video-id}/collaborators?target_id=<id della Pagina>`, al massimo 10 inviti per Pagina ogni 24 ore, stato `Accepted`, `Declined` o `Pending`, con i permessi già chiesti. Non è fatto (D-125 opzione (b), da riprendere quando serve).
- **Corpo:** i parametri dei POST vanno in un modulo, con il token nell'intestazione e `appsecret_proof` nell'indirizzo (D-105.9).
- **File:** solo JPEG per le foto, al massimo 8 MB, rapporto da 4:5 a 1,91:1, larghezza da 320 a 1440; reel MOV o MP4, da 3 s a 15 min, 300 MB; storia video da 3 a 60 s, 100 MB. Le foto, le copertine e i video di riserva devono essere su un indirizzo pubblico quando Meta li scarica.

### Errori della pubblicazione su Instagram

Dalla pagina [Instagram Error Codes](https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/error-codes); tutti con HTTP 400. Classe e codice di Feedway in `errors.ts` (`classifyMetaError`) e in `domain/src/publishing/errors.ts`.

| Codice / sottocodice | Significato | Classe | Codice di Feedway |
|---|---|---|---|
| 9007 / 2207027 | Il media non è pronto: pubblicare quando lo stato è `FINISHED` | `transient` | `media_processing` |
| 9004 / 2207052 | Il file non si scarica dall'indirizzo (anche nello `status` di un contenitore in `ERROR`) | `transient` | `media_unreachable`: il file può andare bene e l'host pubblico essere giù per un momento, si riprova dall'altro indirizzo e poi con un giro nuovo, ogni 10 minuti finché esce, al massimo per 24 ore dall'ora del post (specifica §9.5; D-131.2; visto nella prova della 0.14.0 con l'host pubblico spento e il 29/12/2026 con 2 dei 3 indirizzi di Funnel fermi). Arriva creando o preparando il contenitore, mai da `media_publish`: riprovare non fa doppioni |
| 2207077 (nello `status` di un contenitore in `ERROR`) | Non documentato da Meta. Visto il 29/12/2026 su un reel con Funnel fermo, e nella prova della 0.21.4 9 volte su 9 su reel, storie e caroselli con Funnel fermo; gli stessi file sono passati con Funnel attivo | `transient`, poi `permanent` | `media_unreachable` con i giri di 2207052; `media_rejected` al terzo di fila con tutti gli indirizzi di Funnel che rispondono (specifica §9.5). Per un video mandato da Feedway (ADR 030) si passa prima al suo indirizzo, e questi giri valgono da lì. **Non verificato**: quale codice dà un video davvero rifiutato |
| 352 / 2207026 | Formato video non supportato (MOV o MP4) | `permanent` | `media_rejected` |
| 36000 / 2207004, 36001 / 2207005, 36003 / 2207009 | Foto oltre 8 MiB, formato o rapporto non ammessi | `permanent` | `media_rejected` |
| -2 / 2207020 | Contenitore scaduto: crearne uno nuovo | `permanent` (`container_expired`) | si prepara di nuovo, se il contenitore non risulta pubblicato (D-105.12) |
| 24 / 2207008 | Il contenitore non esiste o è scaduto | `permanent` (`container_expired`) | si prepara di nuovo |
| -2 / 2207003 | Scaricamento scaduto: Meta non ha avuto il file in tempo (**non verificato**: mai visto) | `transient` | `media_unreachable`, come 2207052; su `media_publish` vale incerto (D-105.11) |
| -1 / 2207001, -1 / 2207032, -1 / 2207053 | Errore del server o creazione del contenitore fallita: riprovare | `transient` | `meta_error`; su `media_publish` vale incerto (D-105.11) |
| 9 / 2207042 | Raggiunto il massimo di post del giorno | `transient` | `quota_exhausted`, si aspetta la finestra |
| 25 / 2207050 | Account professionale inattivo, bloccato o limitato | `permanent` | `account_restricted` |
| 24 / 2207006 | Media non trovato (permesso mancante o token scaduto) | `permanent` | `meta_error` |
| 4 / 2207051 | Pubblicazione segnata come spam | `transient` (codice 4) | `rate_limited` |

I codici negativi si scrivono in `target_attempts` con il solo sottocodice (D-105.7).

### Facebook (Task 5)

Fonti (lette il 2026-11-20): [Reels publishing](https://developers.facebook.com/docs/video-api/guides/reels-publishing/), [Page stories](https://developers.facebook.com/docs/page-stories-api/), [Page photos](https://developers.facebook.com/docs/graph-api/reference/page/photos/), [Page feed](https://developers.facebook.com/docs/graph-api/reference/page/feed/), [Page videos](https://developers.facebook.com/docs/graph-api/reference/page/videos/), [Page published_posts](https://developers.facebook.com/docs/graph-api/reference/page/published_posts/). Le chiamate e le risposte riuscite sono **verificate** su Meta vera con la prova della 0.13.0 e della 0.13.1 (21–23/11); restano **non verificati** gli errori, `DELETE` di una foto o di un video non pubblicati e la forma dei permalink. Le scelte provvisorie sono in D-106.

Ogni passo inizia con `GET /{page}?fields=access_token` fatto con il token del collegamento: il token della Pagina vale solo per quel passo, non si salva e non va nei log (le registrazioni oscurano `access_token`). Senza token nella risposta la destinazione fallisce con `permission_missing`.

| Tipo | `prepare` | `publish` (la chiamata che pubblica, mai ripetuta) |
|---|---|---|
| Foto | niente | `POST /{page}/photos` con `url` e `caption` → `id` e `post_id` |
| Multi-foto | ogni foto `POST /{page}/photos` con `url` e `published=false`, id salvato dopo ognuna | `POST /{page}/feed` con `message` e `attached_media[i]={"media_fbid":"…"}` → `id` del post (`{page}_{post}`) |
| Reel | `POST /{page}/video_reels` con `upload_phase=start` → `video_id`; `POST https://rupload.facebook.com/video-upload/{versione}/{video_id}` con `Authorization: OAuth <token della Pagina>`, `offset: 0`, `file_size` e i byte del video (ADR 030; riserva: `file_url` al posto dei byte). I byte sono **verificati** su Meta vera, per reel e storia (prova della 0.21.5, 30/12) | `POST /{page}/video_reels` con `upload_phase=finish`, `video_id`, `video_state=PUBLISHED`, `description` → `success`, `post_id` (diverso dall'id del video: Feedway tiene quello del video) |
| Video (reel oltre la durata, scelta `publish_as_video`) | niente | `POST /{page}/videos` con `file_url` e `description` → `id` |
| Storia foto | una foto con `published=false` | `POST /{page}/photo_stories` con `photo_id` → `success`, `post_id` |
| Storia video | `POST /{page}/video_stories` `upload_phase=start` e invio del video come il reel | `POST /{page}/video_stories` con `upload_phase=finish` e `video_id` → `success`, `post_id` |

- **Copertina del reel (tappa 8, Task 11, D-120.9; revisione R5):** la guida dei reel non ha un parametro per la copertina. Non la manda il passo `publish`, perché subito dopo `finish` Meta elabora ancora il reel e può rifiutare la miniatura: il passo `publish` scrive solo `meta_ids.cover = pending` (o `no_permission` senza i due permessi) e non fa chiamate in più all'ora del post. La manda il passo di verifica (`target.verify`, a 3, 10 e 30 minuti), al primo giro in cui `status.video_status` è `ready`, con `POST /{video-id}/thumbnails` ([Video thumbnails](https://developers.facebook.com/docs/graph-api/reference/video/thumbnails/)): `multipart/form-data` con il file `source` (la copia `cover` della copertina, letta dal disco, JPEG o PNG fino a 10 MB) e `is_preferred=true`, risposta `success`. Solo se l'ultimo controllo del token (`debug_token`, alla connessione e ogni giorno) ha dato `pages_manage_engagement` e `pages_read_user_content`: senza, non si chiama e l'esito dice «Copertina non caricata su Facebook». L'immagine si legge dal disco solo in quel momento. Un rifiuto si riprova una volta al giro seguente (`meta_ids.coverTries`, al massimo 2) e intanto la destinazione resta «In verifica»; all'ultimo giro, o dopo il secondo rifiuto, la copertina è `failed` e il reel è confermato lo stesso, anche se all'ultimo giro Meta non risponde (`meta_ids.coverHeld` ricorda che il reel era già pronto, con il suo link). Una copertina rimasta `pending` su una destinazione che ha passato la verifica («Segna come verificato», «Riprova») l'esito la dice non caricata. Un errore qui **non** fa fallire il post: `meta_ids.cover` dice `done`, `failed` o `no_permission`, e `pending` (letto dal pannello come nessun esito) finché la verifica non l'ha mandata. La chiamata conta nel rallentamento come le altre della verifica. Con i permessi l'avviso `cover_on_facebook` sparisce. **Non verificato su Meta vera:** la chiamata, i permessi che chiede davvero, se rifiuta davvero la miniatura di un reel in elaborazione (il finto Graph API la rifiuta finché il video non è `ready`), e il limite di peso.
- **Limite:** 30 reel pubblicati con l'API ogni 24 ore mobili per Pagina, applicato su `POST /{page}/video_reels`; Feedway li conta dal suo database.
- **Requisiti dei file:** reel da 3 a 90 s, almeno 540×960 (consigliato 1080×1920), da 24 a 60 fps; storia video fino a 60 s; foto delle storie JPEG, BMP, PNG, GIF o TIFF fino a 10 MB. Gli host dei file ospitati devono lasciar passare `facebookexternalhit` in `robots.txt`; gli indirizzi di fbcdn sono rifiutati. Un file usato in un post già pubblicato non si può riusare in una storia.
- **Ciò che resta su Meta:** le foto non pubblicate restano circa un giorno; Feedway rifà il giro dopo 23 ore. Una modifica del post scarta foto e video non pubblicati con `DELETE /{oggetto}` (`discard`, P2).
- **Esito incerto:** come Instagram (D-105.11); la ricerca legge gli ultimi 25 `published_posts` (`id,message,created_time,is_published,permalink_url`), `videos` o `video_reels` (`id,description,created_time,updated_time,permalink_url`; la guida dei reel elenca solo `id`, `updated_time`, `description`) e, per le storie, `GET /{page}/stories` (`post_id`, `status`, `creation_time`, `media_type`, `media_id`, `url`).
- **Verifica (§9.6):** foto e multi-foto con `GET /{post}?fields=is_published,permalink_url`; reel e video con `GET /{video}?fields=status,permalink_url`, dove `status` ha `video_status` (`ready`, `processing`, `expired`, `error`) e le fasi `uploading_phase`, `processing_phase`, `publishing_phase` (con `publish_status` `published` o `not_published`); storie per `post_id` tra le storie della Pagina. Un `permalink_url` dato come percorso si completa con `https://www.facebook.com`.

### Errori della pubblicazione su Facebook

| Codice | Significato | Classe | Codice di Feedway |
|---|---|---|---|
| 506 | Post duplicato | `permanent` | `duplicate` |
| 324 | Immagine mancante o non valida | `permanent` | `media_rejected` |
| 324 / 2069019 | La foto non si scarica dall'indirizzo (visto nella prova della 0.19.0 durante un riavvio del web: il file era buono) | `transient` | `media_unreachable` (D-131.2): si riprova da solo, anche sulla chiamata che pubblica (prova 0.20.0, punto 1: senza file non c'è post). **Non verificato** su Meta vera che questi codici non arrivino mai dopo aver creato il post. **Non verificato** che Meta usi lo stesso sottocodice per altri motivi |
| 382 | Video troppo piccolo | `permanent` | `media_rejected` |
| 389 | Il video non si scarica dall'indirizzo (`page/videos` con `file_url` e caricamento ospitato dei reel e delle storie) | `transient` | `media_unreachable` (D-131.2). **Non verificato** su Meta vera: la prova della 0.19.0 ha visto solo la foto (324/2069019); se `page/videos` o i reel rispondono con un altro codice, va aggiunto qui |
| 200 | Serve il token della Pagina, o manca un permesso | `permanent` | `permission_missing` |
| 368 | Bloccato per abuso | `transient` | `meta_error` (blocco) |
| 6001 | Problema nel caricamento del video | dalla tabella generale (`rejected`) | `meta_error`, da rivedere con la prova |

### Un post tolto dopo l'uscita

Meta non ha una risposta apposta: l'id di un post tolto risponde 100/33 o codice 10 («requires the 'pages_read_engagement' permission…»), gli stessi errori di un permesso che manca. Feedway (`lookForPosts`, `publish-support.ts`) allora chiede all'account:

1. l'elenco dei suoi ultimi 50 post: `/{ig}/media` o `/{ig}/stories`; `/{page}/published_posts`, `/video_reels`, `/videos` o `/stories`. Se l'elenco non risponde il problema è dell'account; se il post c'è, è ancora uscito;
2. dopo un codice 10, un altro post dell'account letto da solo (su Facebook anche di un altro elenco): se è rifiutato anche quello, manca il permesso; se non ce ne sono, non si può dire.

Solo dopo il post conta come tolto. Per i post più vecchi dell'elenco si legge il singolo id, al massimo 10 per account a ogni giro. **Verificato su Meta vera:** il codice 10 sul post tolto da una Pagina; una foto tolta da Instagram e dalla Pagina diventa «Tolto» da sola (caso vero, 30–31/12/2026). **Non verificato:** la risposta per un post archiviato da Instagram, e per un reel tolto da Facebook.

## Statistiche (piano 12b, Task S1)

Il lettore è `packages/infrastructure/src/platforms/meta/insights.ts`, dietro la porta `InsightsReader` (`packages/application/src/ports/insights-reader.ts`); le chiamate sono in `graph-client.ts`, i nomi delle metriche in `packages/domain/src/platforms/meta/insights.ts`. Scritto dalla documentazione di Meta per la v27.0 letta il 3/12/2026; Feedway chiama `META_GRAPH_VERSION`. **Niente è verificato su Meta vera**: si verifica con la prima raccolta sulla VPS, registrando le risposte (`tools/meta-mock/README.md`, «Registrare le risposte di Meta vera»).

| Lettura | Chiamata | Note |
|---|---|---|
| Profilo Instagram, giorno per giorno | `GET /{ig}/insights?metric=…&metric_type=total_value&period=day&since&until`, **una chiamata per giorno**, da mezzanotte a mezzanotte nel fuso dell'agenzia | Meta dà queste metriche solo come totale di un intervallo. Da verificare: se `since`/`until` spostano davvero il taglio del giorno (altrimenti i giorni sono quelli del Pacifico) |
| Profilo Instagram, totale di un periodo | la stessa, con l'intervallo intero (al più 30 giorni, non verificato) | La copertura (`reach`) e `accounts_engaged` contano una persona una volta: mai la somma dei giorni |
| Follower | `GET /{ig o page}?fields=followers_count` | Meta non dà lo storico: lo fa la foto quotidiana di Feedway |
| Post e storie del profilo | `GET /{ig}/media` e `/stories` con i campi della griglia, pagine da 50 | `recentMedia` si ferma al primo post più vecchio di `since` |
| Post Instagram | `GET /{media}/insights?metric=…` | Metriche per tipo: `feed`, `reel`, `story`. Una storia dopo 24 ore risponde 100/33 (`gone`), sotto 5 spettatori codice 10 (`not_enough_viewers`) |
| Pagina, giorno per giorno | `GET /{page}/insights?metric=…&period=day&since&until` con il **token della Pagina** (letto una volta per sessione, mai salvato) | `end_time` è la fine del giorno di Meta (mezzanotte del Pacifico): il giorno è la data prima |
| Pagina, totale di un periodo | la stessa con `period=total_over_range` | Da verificare che Meta la dia per ogni metrica |
| Post della Pagina | `GET /{page}/published_posts?since`, poi `GET /{post}?fields=reactions.summary(total_count).limit(0),comments.summary(total_count).limit(0),shares` e `GET /{post}/insights?metric=…&period=lifetime` | Le storie della Pagina non si leggono |

**Metriche che Meta non conosce più.** Una metrica sconosciuta fa fallire la chiamata intera (codice 100). Il lettore allora rifà una chiamata per metrica e mette quelle rifiutate in `unavailable`: la pagina dirà «non disponibile», mai un errore. Lo stesso per `follows_and_unfollows` sotto i 100 follower.

**Errori.** `permission_missing` (codici 10 e 200–299, tranne il 10 di una storia), `rejected` (token, ruolo sulla Pagina, account limitato), `gone` (100/33), `not_enough_viewers`, `rate_limited` (limiti e blocchi), `unavailable` (il resto). Ogni lettura dice quante chiamate ha fatto (`calls`, per il tetto notturno) e i contatori d'uso dell'ultima risposta (`load`, per la soglia del 50%).

## Da provare su Meta vera

Fatti il 2026-11-11: scambio del codice con `redirect_uri`; `debug_token` del token dell'accesso unificato (salvo il valore grezzo di `expires_at`); la strada «Continua con Facebook»; `me/businesses` e i permessi della pubblicità per l'utente di sistema (non servono).

Fatti il 2026-11-12, dal pannello: Require App Secret acceso; la prova dell'app; il valore grezzo di `expires_at` e `data_access_expires_at` per l'utente di sistema; un Instagram senza Pagina condiviso come partner, assegnato all'utente di sistema (compare e si importa; la pubblicazione era stata provata l'11/11); il sottocodice di un token revocato (460).

Restano, tutti per l'accesso unificato (Task 7, rinviato):
1. Lo stesso `user_id` dopo un secondo accesso dello stesso cliente.
2. Come si elencano gli account scelti: con `business_management` nella configurazione, `<client_business_id>/owned_instagram_accounts`.
3. Se la pubblicazione su una Pagina del cliente chiede `ads_management` o `ads_read`.
4. Lo scambio del codice con Require App Secret acceso.
5. Il valore grezzo di `expires_at` e `data_access_expires_at` del suo token.

E per l'utente di sistema:
6. Se generare un token nuovo lascia valido quello vecchio: «Revoca token» li revoca tutti insieme, quindi non si prova dal Business Manager.

Fatti dal 21 al 23 novembre 2026 con la prova della 0.13.0 e della 0.13.1 (236 risposte registrate, `tools/meta-mock/README.md`):
- `GET /{page}?fields=access_token` con il token dell'utente di sistema dà il token della Pagina;
- ogni tipo di §8.5 su una Pagina e un Instagram veri: foto, più foto con `attached_media` in un modulo, reel e storie video con il caricamento ospitato e `appsecret_proof`, video, storie di foto, caroselli, reel e storie su Instagram;
- `GET /{page}/stories` dà `creation_time` come testo di secondi e `status` in minuscolo (corretto il 23/11);
- `GET /{business-id}?fields=name` risponde all'utente di sistema con il nome del Business (D-108), con «Sincronizza».

E per la pubblicazione su Facebook (Task 5):
7. Il `post_id` delle storie (testo o numero) e il `permalink_url` di reel e video (percorso o indirizzo): la registrazione li oscura, Feedway accetta tutte e due le forme.
8. Se l'elaborazione di un reel parte prima di `upload_phase=finish`, e quanto dura.
9. `DELETE` di una foto non pubblicata e di un video caricato e non finito: nella prova non è servito.
10. Gli errori della pubblicazione: nessun errore di Meta è stato registrato.

E per le statistiche (piano 12b, Task S1; punti S1–S5), con la prima raccolta sulla VPS e le risposte registrate:
S1. I nomi delle metriche su `META_GRAPH_VERSION` (oggi `v25.0`), per il profilo, i post, i reel, le storie, la Pagina e i suoi post.
S2. Quanti giorni accetta un intervallo `since`/`until` del profilo Instagram e della Pagina.
S3. Se `since`/`until` con la mezzanotte di Roma spostano il taglio dei giorni.
S4. Se `instagram_manage_insights` e `read_insights` bastano con l'app in Live con accesso standard (D-149 punto 3), e il codice d'errore senza.
S5. Il codice di una storia vista da meno di 5 persone e di una storia scaduta.

E per i collaboratori di Instagram (piano 09 Task 15, D-125):
11. Se `collaborators` come array JSON arriva all'invitato, se la notifica gli arriva e cosa dice `GET /{media-id}/collaborators` prima e dopo che accetta.
12. Che errore dà la creazione del contenitore con un nome che non esiste, un account privato o uno che non accetta i tag.
