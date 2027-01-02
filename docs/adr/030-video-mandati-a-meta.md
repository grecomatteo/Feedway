# ADR 030 · I video si mandano a Meta, l'indirizzo pubblico resta di riserva

| | |
|---|---|
| **Stato** | Accettata |
| **Data** | 2026-12-30 |
| **Specifica** | §8.5, §9.5, §16.1; completa ADR 029 («Aggiornamento del 29/12») |

## Contesto
Meta scaricava i video dei post da `/m/<token>.mp4`, un indirizzo pubblico. Per i video quell'indirizzo è uno solo, Tailscale Funnel: i termini del CDN di Cloudflare li escludono (ADR 029). Il 29/12/2026, con 2 dei 3 indirizzi di Funnel fermi, due post veri non sono usciti.

Instagram e le Pagine accettano anche i byte del video, mandati da noi a `rupload.facebook.com`. La documentazione di Instagram lo riserva alle app con «Facebook Login for Business», Feedway usa un utente di sistema: andava provato. Matteo l'ha provato su Meta vera il 30/12/2026, con un profilo di prova e senza pubblicare:

- un reel di 7,8 MB è arrivato fino a `FINISHED`;
- per una storia e per un video di carosello è riuscita la creazione del contenitore; l'invio non è stato provato;
- dopo un invio interrotto a metà Meta dichiara **0 byte ricevuti**: non si riprende, ma ricominciare da zero sullo stesso contenitore funziona (provato una volta, pochi secondi dopo);
- la chiamata usa la `v25.0`, l'indirizzo che Meta restituisce è della `v27.0`.

## Decisione
Il worker manda a Meta i byte dei video. L'indirizzo pubblico (`video_url`, `file_url`) resta come riserva.

- **Vale per** reel, storie video e video dei caroselli su Instagram; reel e storie video delle Pagine. Le foto e le copertine continuano a passare dall'indirizzo: Instagram non accetta i loro byte.
- **Si usa l'`uri` che Meta restituisce**, mai uno costruito. Prima di mandarci il token si controlla che sia `https://rupload.facebook.com/ig-api-upload/…`.
- **Mai tutto in memoria.** Il file si legge dallo storage e si manda a pezzi. L'invio usa `node:https` e non `fetch`: `fetch` di Node 24 conserva una copia di tutto ciò che ha mandato, quindi un reel di 300 MB occuperebbe 300 MB (misurato il 30/12; con `node:https` la memoria resta ferma). Un test lo controlla.
- **30 secondi senza mandare un byte** chiudono l'invio: se Meta o lo storage si bloccano, il posto per le preparazioni (3 in tutto) si libera presto.
- **240 secondi per invio**, dentro i 300 del passo del worker (`TARGET_STEP_EXPIRE_SECONDS`). Un invio parte solo nei primi 20 secondi del passo; gli altri video di un carosello aspettano un passo nuovo. Un file di 300 MB passa se la VPS manda almeno 10 Mbit/s; tre invii insieme si dividono la banda e ne chiedono 30.
- **Se l'invio si interrompe** si riprova dopo un minuto, da zero. Prima si legge il contenitore: se Meta ha già il video, non si rimanda.
- **Si passa all'indirizzo** dopo il secondo invio non riuscito nello stesso giro, o subito se Meta non dà un contenitore per i byte, li rifiuta con un errore definitivo della Graph API, o li riceve e poi mette il contenitore in errore. Un errore proprio di `rupload` (`debug_info`) vale come un invio non riuscito, tranne `ProcessingFailedError` (sotto, «Aggiornamento del 31/12»). Il cambio non conta come tentativo. In un carosello, quando un video passa all'indirizzo ci passano tutti quelli non ancora mandati. Se poi anche l'indirizzo non risponde, il giro dopo ricomincia dai byte, ma solo se Meta non li aveva già messi in errore: un video sbagliato non si rimanda intero a ogni tentativo.
- **Un errore dell'account** (token, limiti di frequenza, account bloccato) non fa cambiare strada: vale come per ogni altra chiamata.
- **Un video è rifiutato solo dopo tutte e due le strade.** Un contenitore in errore con i byte, qualunque sia il codice, fa provare l'indirizzo; lì valgono le regole di prima (§9.5), compreso il conto di 2207077. Se il reel ha una copertina, che Meta scarica ancora da un indirizzo, prima si prova l'altro indirizzo della copertina. Il contenitore di un carosello con tutti i file mandati non scarica nulla: con 2207077 vale `media_rejected`, con i tentativi soliti.

## Alternative scartate
- **Riprendere l'invio da dove si è fermato (`offset`):** Meta ha dichiarato 0 byte ricevuti.
- **Solo i byte, senza riserva:** l'invio diretto da un utente di sistema funziona ma la documentazione non lo promette. Se Meta lo togliesse, i video si fermerebbero.
- **Prima l'indirizzo, poi i byte:** ogni guasto di Funnel costerebbe un errore di Meta e qualche minuto a ogni video.
- **Uno storage a oggetti pubblico per i video:** un servizio e un costo in più, e Meta dovrebbe comunque scaricarli.
- **Più pezzi per superare i 240 secondi:** senza ripresa non si può; un video troppo lento va all'indirizzo, che non ha quel limite.

## Conseguenze
- Con Funnel fermo un video esce lo stesso. Funnel serve ancora come riserva, per il video di una Pagina in formato non da reel (`page/videos`) e, senza dominio, per foto e pagine dei clienti.
- La banda in uscita della VPS è la stessa: prima Meta scaricava lo stesso file.
- I log dicono `video sent to meta` (dimensione e durata) o `meta refused the upload`.
- **Verificato su Meta vera** (prova della 0.21.5, 30/12/2026): reel, storia e carosello completi su Instagram, reel e storia sulle Pagine, la pubblicazione, un invio interrotto dal riavvio del worker, un video di 114 MB (con i rifiuti descritti sotto).
- **Non verificato su Meta vera:** il codice che dà un video davvero sbagliato.
- Si riapre se Meta rifiuta i byte di un utente di sistema, o se `page/videos` si ferma per Funnel: accetta anche lui il file nella richiesta.

## Aggiornamento del 31/12: `ProcessingFailedError`
Nella prova della 0.21.5 un reel di 114 MB è stato rifiutato 3 volte su 4 con `ProcessingFailedError`; i video piccoli mai. È uscito sempre, una volta sola. Dopo uno dei rifiuti il contenitore era pronto senza un secondo invio: Meta aveva il file.

**La causa non è nota.** La [guida di Meta](https://developers.facebook.com/documentation/instagram-platform/content-publishing/resumable-uploads) mostra questo tipo solo per un utente non autorizzato, con il motivo in `message`, che Feedway non scriveva. Ipotesi, non provata: Meta elabora il file prima di rispondere e con un file grande a volte risponde con un errore mentre l'elaborazione continua.

- Il log `meta refused the upload` ha anche `retriable` e `uploadReason`, il motivo di Meta senza token, id, email e indirizzi.
- Dopo un `ProcessingFailedError` su Instagram si legge subito il contenitore. Se il video c'è si va avanti; se non c'è si aspetta un minuto e si rilegge. Solo allora conta come invio non riuscito. L'attesa non è un tentativo del post.
- Sulle Pagine non cambia nulla: lì non si è mai visto.
- `retriable` si scrive ma non si usa: nella prova qui sotto valeva `false` anche quando il video era arrivato.

## Prova della 0.21.6 (1/01/2027)
Lo stesso video di 114 MB, mandato tre volte più una interrotta dal riavvio del worker. Meta ha rifiutato il primo invio tre volte su tre, sempre con `ProcessingFailedError`, `retriable: false` e «Request processing failed»: **il motivo non spiega la causa, che resta ignota**. Con la 0.21.5 fanno 5 rifiuti su 5 primi invii arrivati in fondo; i video piccoli mai.

- Due volte su tre, e dopo il riavvio, il video era arrivato: nessun secondo invio. Una volta non c'era nemmeno dopo un minuto, e il secondo invio è riuscito.
- I tre reel sono usciti in 2–3 minuti dalla conferma, una volta sola, senza tentativi `transient`.

**Decisione:** resta così. Un rifiuto costa circa un minuto, e i post programmati si preparano 15 minuti prima. Mandare i video grandi da Funnel fin dall'inizio li farebbe di nuovo dipendere da Funnel. Si riapre se un video grande non esce, o esce in ritardo, per questo errore.
