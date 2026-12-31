# Prova di carico e scansione ZAP settimanali

Ogni lunedì alle 04:47 UTC (05:47 a Roma d'inverno) il workflow **Prova di carico** (`.github/workflows/load.yml`) controlla che Feedway regga i volumi della specifica (§6.4) sui limiti della VPS (§16.6), e fa una scansione di sicurezza passiva con ZAP. Gira anche a mano e su ogni PR che cambia `tools/load/`, `docker/compose.load.yml`, `scripts/ci/load.sh`, `scripts/ci/zap.sh`, `scripts/ci/zap-rules.tsv` o il workflow. Non tocca mai Meta vera né la VPS: tutto succede sul runner di GitHub.

Se un obiettivo manca il job diventa rosso e GitHub manda l'email al proprietario del repository. Nessuna issue automatica. Sulle PR la prova serve a provare lo strumento: mostra gli stessi numeri nel riepilogo, ma un obiettivo mancato non fa rosso il job (`LOAD_ENFORCE=0`); un errore della prova sì. La scansione ZAP fa rosso anche sulle PR.

## Cosa fa

**Job `load`** (circa 40 minuti):

1. costruisce l'immagine e alza lo stack di produzione (`docker/compose.yml` + `compose.ci.yml` + `compose.load.yml`) con gli stessi limiti di CPU e memoria della VPS;
2. avvia sul runner il finto Graph API con 50 agenzie e 2.000 account (20 Pagine con il loro Instagram per agenzia) e i **tempi di risposta di Meta stimati**: lettura 250 ms, creazione di un contenitore o di una foto 1,5 s, pubblicazione 2 s, ±20 %. Sono stime: le registrazioni fatte su Meta vera hanno le risposte, non i tempi;
3. `tools/load` riempie il database: per ogni agenzia titolare, admin e due persone, chiave dei dati, app Meta, collegamento e account (con il codice del prodotto), 10 clienti, 2 foto caricate e lavorate dal worker vero, 40 post al mese per cliente (pubblicati, programmati da domani e bozze: 20.000 in tutto, copiati in SQL);
4. misura:
   - **letture del calendario** di una persona dell'agenzia: mese e settimana di un cliente e di «Tutti i clienti» (10 clienti), 5 richieste in parallelo senza pause per 2 minuti, cioè qualche persona dell'agenzia insieme; il tempo è quello del server (intestazione `Server-Timing`). Obiettivo: **p95 sotto 500 ms**;
   - **capacità**: le stesse letture con 20 richieste in parallelo per 1 minuto (`LOAD_CAPACITY_SECONDS`). Mostra quanto regge la mezza CPU di `web` e `postgres`: p50, p95 e massimo nel riepilogo, nessun obiettivo, non fa mai rosso il job;
   - **costo della RLS**: le stesse letture (5 in parallelo) con 1 agenzia sola nel database (30 secondi) e con tutte e 50. Solo un numero, nessun obiettivo;
   - **LCP** di «Oggi» e «Calendario» su un telefono simulato (CPU 4 volte più lenta, rete «Slow 4G»), 5 prove ciascuna. Obiettivo: **p75 sotto 2,5 s** (RNF-05);
   - **picco di pubblicazione**: 200 post (400 destinazioni, una Pagina e il suo Instagram) programmati dal pannello per lo stesso minuto, il primo minuto intero dopo 17 minuti, così le preparazioni partono 15 minuti prima come per un post programmato il giorno prima. Obiettivo: **ogni destinazione `published` entro 60 secondi dall'ora** (p100);
   - **CPU e memoria** di ogni container (`docker stats` ogni 5 secondi), solo come numero.

**Job `zap`** (circa 15 minuti): alza lo stack e lancia la scansione «baseline» di ZAP (passiva, senza accesso) sul pannello (`http://localhost:3000/`) e sull'ingresso pubblico (`http://127.0.0.1:3001/robots.txt`). Ogni avviso che non è in `scripts/ci/zap-rules.tsv` fa il job rosso.

## Lanciarla a mano

GitHub → **Actions** → **Prova di carico** → **Run workflow** sul ramo `main`. I due job partono insieme.

In locale serve Docker e l'immagine: `docker build -f docker/Dockerfile -t app:ci .`, poi `pnpm install`, Chromium di Playwright e `scripts/ci/load.sh` (con `LOAD_AGENCIES=5` per una prova piccola) o `scripts/ci/zap.sh`.

## Leggere i risultati

- **Riepilogo del job** (in fondo alla pagina dell'esecuzione): la tabella degli obiettivi con ✅ o ❌, il costo della RLS, la capacità con 20 letture in parallelo e i picchi dei container.
- **Artefatti** (tenuti 90 giorni): `load-results` con `load-results.json` (tutti i numeri, anche i tempi di ogni richiesta) e `load-results.md`; `zap-report` con i rapporti HTML, Markdown e JSON delle due scansioni.

## Se è rossa

1. Apri il riepilogo e guarda quale riga ha ❌. Se manca la tabella, la prova si è fermata prima delle misure: in fondo al log ci sono gli ultimi messaggi di web e worker.
2. **Pubblicazione**: la nota dice quante destinazioni non sono uscite e in che stato. Nel JSON, `publishing.delaysMs` dà il ritardo di ognuna. Un ritardo alto su tutte indica la coda o la concorrenza di `target.publish` (`WORKER_PUBLISH_CONCURRENCY`, 20 di base); poche fallite indicano un errore (cerca `target` nel log del worker).
3. **Calendario**: confronta con la settimana prima (artefatto precedente). Guarda anche la tabella della capacità: se sale insieme alla riga con 5 letture, è cresciuto il costo di ogni lettura; se sale solo lei, la mezza CPU è satura e il p95 è tempo in coda. Se la settimana è lenta quanto il mese, il costo è fisso per richiesta (query ripetute per cliente, CPU del container `web`), non nei dati. Se il rapporto della RLS cresce, una query non usa un indice che inizia con `organization_id`: `EXPLAIN ANALYZE` della lettura del calendario su un database con i dati della prova.
4. **LCP**: apri «Oggi» o «Calendario» con gli strumenti di Chrome (Lighthouse, telefono) e guarda cosa arriva tardi.
5. **ZAP**: apri `zap-pannello.html` o `zap-pubblico.html`. Per ogni avviso nuovo: o si corregge, o, se non è un problema per Feedway, si aggiunge una riga a `scripts/ci/zap-rules.tsv` con l'id della regola, `IGNORE` e il perché.
6. Un rosso isolato con numeri vicini al limite può essere il runner di GitHub (macchina condivisa): rilanciala a mano prima di cercare la causa. Due rossi di fila vanno sempre capiti.

## Limiti noti

- I tempi del finto Graph API sono stimati, non misurati su Meta vera.
- Il runner di GitHub non è la VPS: i limiti dei container sono gli stessi, il processore no. I numeri si confrontano tra una settimana e l'altra più che in assoluto.
- Le foto sono tutte uguali e piccole (1080×1350): i video non sono nella prova, perché la loro conversione avviene subito dopo il caricamento e mai all'ora della pubblicazione (§16.6). All'ora del post il worker li manda a Meta (ADR 030), a pezzi e al massimo 3 alla volta: contano la banda in uscita della VPS, non memoria e processore.
