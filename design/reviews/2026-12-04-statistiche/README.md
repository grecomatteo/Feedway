# Statistiche: tavole del Task S0 (4 dicembre 2026)

Tavole della scheda «Statistiche» del cliente, delle statistiche di un post, della finestra «Esporta», del report A4 e delle statistiche nel link del cliente, per l'ok di Matteo prima del codice (piano `docs/superpowers/plans/2026-10-15-12b-statistiche.md`, Task S0; voce D-150).

**Stato:** approvate da Matteo il 4/12, con due ritocchi già fatti: il grafico del link del cliente alla misura delle altre schermate e l'azione «Aggiorna» (scelta 13).

## Dove sono

- **Tavole:** `design/tavole/2026-12-04-statistiche/` (copia in `handoff/statistiche/tavole/` della cartella del progetto). Numeri finti, agenzia di esempio Studio Riva e cliente Forno Luce, come le altre tavole.
- **Come sono fatte:** Pencil gira sul computer di Matteo (handoff della tela v2), quindi le tavole vengono da un **prototipo nel codice** con dati finti, catturato con Playwright sull'agenzia di esempio (`apps/web/tests/design`), come il «Dopo» della revisione del 1/12. Il guscio, le schede, i componenti e i temi sono quelli veri del pannello. Il prototipo è in `prototipo-codice.patch` (diff da `main`): è un riferimento di aspetto e comportamento, **non** codice da unire (niente fetch, niente test, commenti `PROTOTYPE`). Le tre foto di esempio vanno copiate a mano in `apps/web/public/__proto/` da `design/feedway-ui-assets/` per rifare le catture.
- **Report e link:** `design/esplorazioni/2026-12-04-statistiche/report.ts` scrive `report.html` (A4, tre pagine) e `link-section.html` con gli stessi grafici SVG del prototipo (`node report.ts`, dopo aver applicato il patch: importa `apps/web/shared/charts/index.ts`, che su `main` non c'è ancora). PDF di esempio: `Report-Forno-Luce-esempio.pdf`. La sezione del link è inserita nella pagina vera del link di sola visione.
- Riportarle su `design/feedway-ui-v2.pen` è facoltativo e si fa con la sessione Pencil di Matteo, se lo chiede.

| Tavola | Cosa mostra |
|---|---|
| 01 | Statistiche di un profilo (@fornoluce): computer e telefono, chiaro e scuro |
| 02 | «Tutti»: numeri sommabili, tabella per profilo, follower guadagnati, interazioni per tipo, post migliori di tutti i profili |
| 03, 04 | Menu del periodo e «Da… a…» |
| 05 | Finestra «Esporta» (PDF o CSV) |
| 06, 10 | Stati: dati in arrivo, permesso mancante, sotto i 100 follower, nessun post, errore, caricamento |
| 07 | Statistiche del post nella pagina dell'esito |
| 08 | Statistiche nel link del cliente (telefono e computer) |
| 09, 11 | Interruttore «Statistiche nel link del cliente» |
| 12 | «Aggiorna» appena usato: di nuovo dopo 5 minuti |
| report-pagina-1…3 | Report A4 con i tre loghi |

## Scelte di disegno (da approvare)

1. **Scheda «Statistiche» del cliente**, dopo Libreria: Panoramica, Calendario, Libreria, Statistiche, Persone, Contenuti. Sul telefono finisce in «Altro ▾» (restano visibili le prime tre, regola del 1/12).
2. **Una riga di strumenti:** periodo (menu), profili (filtro a schede «Tutti · @fornoluce · Forno Luce · …»), «Esporta» con il contorno e «⋯». Nessun arancio nella pagina oltre a «Nuovo post». Sul telefono: periodo, Esporta e ⋯ su una riga, i profili sotto (scorrono con la sfumatura).
3. **Periodo:** Ultimi 7, 28 (predefinito), 90 giorni · Questo mese, il mese prima, Quest'anno · «Da… a…» in una finestra con due `DayField` e la nota del primo giorno raccolto. Il confronto è sempre con il periodo della stessa lunghezza subito prima, scritto sotto i numeri.
4. **Un profilo:** sei numeri (Follower, Visualizzazioni, Copertura, Interazioni, Visite al profilo, Clic sul link) con la variazione; poi Follower e «Visualizzazioni e copertura» affiancati; poi Interazioni per tipo e Per tipo di post; poi Post migliori (ordinabili, «Per interazioni ▾»). Su un profilo Facebook le voci sono quelle che Meta dà (niente salvataggi).
5. **«Tutti»:** solo Follower, Interazioni e Post sommati; una tabella «Per profilo» con visualizzazioni e copertura di ognuno (non si sommano, la riga lo dice); il grafico mostra i **follower guadagnati** dal primo giorno, perché due profili di grandezza diversa sullo stesso asse diventano due righe piatte.
6. **Numeri:** in grassetto nel carattere del testo (non Sora, regola della skill dataviz per i numeri), con il punto delle migliaia anche sotto i 10.000 («5.214»). Variazione in verde con la freccia se sale; se scende in grigio, non in rosso: non è un problema (regola «un avviso rosso solo quando c'è davvero un problema»).
7. **Grafici:** linee di 2 px, griglia di 1 px, ultimo valore scritto alla fine, legenda solo con due serie; blu `#257de0` e arancio `#f47230` (scuro `#338ced`, `#e76624`), controllati con il validatore della skill dataviz su chiaro e scuro (l'arancio sul chiaro è sotto 3:1, quindi i valori sono sempre scritti e c'è la tabella per i lettori di schermo). Barre orizzontali per le interazioni, con il numero in fondo.
8. **Stati:** «I primi numeri arrivano domani mattina» (una riga come `EmptyState`), i numeri con «—»; permesso mancante con il pallino ambra e «Ricollega»; sotto i 100 follower una frase sotto i numeri; nessun post con `EmptyState`; errore con `LoadFailed`; scheletri al caricamento. **Modulo spento:** la scheda non c'è (nessuna tavola).
9. **Statistiche del post** nella pagina dell'esito, tra «Esito» e «Attività»: un riquadro per destinazione pubblicata con le sue voci, «Lette oggi alle 5:00 · Aggiorna» e «Feedway le rilegge da solo dopo 1, 7 e 28 giorni. «Aggiorna» le chiede subito a Meta, al massimo ogni 5 minuti.»
10. **Esporta:** una finestra con Periodo («Cambia»), Profili (quelli senza permesso spenti, con il pallino), Sezioni (sei caselle), Commento facoltativo (1000 caratteri), Loghi (dove si cambiano), «Scarica CSV» con il contorno e «Apri il PDF». Feedway ricorda l'ultima scelta per cliente.
11. **Report A4 verticale:** in alto logo e nome dell'agenzia a sinistra, «per» logo e nome del cliente a destra; titolo «Statistiche di Forno Luce», periodo e confronto, profili; il commento dell'agenzia in un riquadro grigio; «In breve» (sommabili), poi una sezione per profilo con numeri e grafici; l'ultima pagina con i post migliori grandi e «Come leggere i numeri» (visualizzazioni, copertura, giorni di Meta); in fondo a ogni pagina il cliente con il periodo, «Fatto con [Feedway]» piccolo e «1 di 3». Le sezioni spente nell'esportazione spariscono e le pagine si ricompongono.
12. **Statistiche nel link del cliente:** una scelta a parte da «⋯» → «Statistiche nel link del cliente», solo per chi gestisce i link (manager e sopra): interruttore spento di serie, profili e sezioni del link, «Vale per tutti i link di Forno Luce. Le scelte dell'esportazione non lo cambiano.» Nel link la sezione «Statistiche» sta sotto il nome del cliente, con gli ultimi 28 giorni e il mese prima, mai il commento: numeri come nel pannello (quattro in fila al computer, due per riga al telefono), poi il grafico dei follower e i post migliori affiancati al computer, uno sotto l'altro al telefono. Il grafico è disegnato alla larghezza del suo riquadro, mai ingrandito.
13. **«Aggiorna» (Matteo, 4/12):** sotto i numeri, a destra della riga del confronto, «Aggiornate oggi alle 5:00 · ↻ Aggiorna»; chiede subito i numeri a Meta per i profili del cliente. Appena usato dice «Aggiornate alle 10:04 · di nuovo dalle 10:09» e il pulsante è spento (`aria-disabled`) per 5 minuti, per cliente. Lo stesso nelle statistiche del post. Per il codice: la regola del 50% dell'uso di Meta vale anche qui (sopra, il pulsante dice che Meta è occupato e di riprovare più tardi); il limite dei 5 minuti lo tiene il server, non la pagina.

## Note per chi costruisce (S3 e S4)

- **Differenze dal testo del piano:** le tavole vengono dal prototipo e non da `feedway-ui-v2.pen`; il report non ha una copertina a sé (intestazione con i loghi sulla prima pagina); la nota sui giorni di Meta sta in «Come leggere i numeri» in fondo all'ultima pagina, non nel piè di ogni pagina; «modulo spento» non ha tavola perché la scheda non c'è; «Aggiorna» (scelta 13) è nuovo rispetto al piano.
- La seconda serie dei grafici è arancio (`#f47230`), vicino al colore del marchio: non è un'azione, i grafici vanno marcati in modo che `design-measures.spec.ts` non li conti tra gli arancioni.

- Il modulo dei grafici del prototipo (`apps/web/shared/charts/index.ts` nel patch) dà già l'SVG come testo con l'escape delle etichette e i colori come variabili CSS (`--chart-1`, `--chart-2`, `--chart-grid`, `--chart-surface`): nel pannello seguono il tema, nel report restano chiari. Manca la tabella dei dati per i lettori di schermo e il passaggio del mouse (skill dataviz, punto 5): vanno aggiunti in S3.
- Larghezza del grafico: il prototipo misura il contenitore; nel codice serve un `ResizeObserver` (o `viewBox` con il testo che non si deforma).
- Nel prototipo le finestre sul telefono sono state catturate senza l'emulazione del telefono (con `isMobile` lo zoom si sposta quando si apre il foglio): da verificare nel codice vero con il test E2E sul telefono.
- I numeri del pannello e del report devono coincidere (Review Focus 1): stessa funzione di formattazione (`compact` con il raggruppamento sempre attivo).
