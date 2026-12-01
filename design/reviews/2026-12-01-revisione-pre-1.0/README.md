# Revisione pre-1.0: le modifiche approvate (1 dicembre 2026)

Matteo ha approvato tutte e 30 le proposte, numero per numero, nel thread della revisione. Questo file è l'elenco unico per chi le costruisce. Le note di lavoro della revisione (resoconto completo, testi, axe) sono nella cartella del progetto, `design-revisione/2026-12-01-revisione-pre-1.0/`. Dove non sono d'accordo con questo file, vale questo file.

## Dove trovare il materiale

- **Tavole prima/dopo:** `tavole/`, una per numero. Il «Dopo» viene dall'app con le modifiche provate (`pnpm design:shots`) o, dove la pagina non c'è ancora, da Pencil.
- **Prototipo nel codice:** `prototipo-codice.patch`, un diff da `main` 4a0e5f4 (0.16.0). **Non** è codice da unire così com'è. Mancano i test, ci sono variabili non usate (`QUARTERS`, `picks`, `choicesFor`) e ci sono commenti «PROTOTYPE» da togliere. È il riferimento visivo e di comportamento. Si applica pulito su 4a0e5f4; su `main` di oggi `share/render.ts` va in conflitto, quindi si legge e non si applica.
- **Testi del prototipo da non copiare così:** alcuni testi accorciati perdono una conseguenza che la regola «Un aiuto resta solo se dice una conseguenza che non si vede» chiede di tenere. Nel codice restano:
  - Telegram dell'agenzia: cambiando il bot, tutti devono ricollegare Telegram;
  - `suspendedOthers`: la via d'uscita con «Cambia agenzia»;
  - Meta: dove si trova il Business ID e la data del controllo sull'uso dei dati;
  - i percorsi «Impostazioni → …» si scrivono con i nomi nuovi delle schede (8: «I miei agenti», «Agenti dell'agenzia»).
- **Disegni Pencil:** nella tela `design/feedway-ui-v2.pen`, sezione «Approvate 1/12 · da costruire». Gli id delle tavole sono nella colonna «Fonte». La tela riordinata arriva con una PR a parte: finché non è in `main`, per ogni numero vale la tavola in `tavole/`.
- **Regole per le pagine future:** la sezione «Revisione prima della 1.0» di `DESIGN.md`.

## Le 30 modifiche

| # | Cosa | Fonte | Note per chi costruisce |
|---|---|---|---|
| 1 | Calendario del cliente: niente filtri rapidi. Gli stati e «Mostra» vanno in Filtri. Condividi, In blocco, Libreria ed Eliminati vanno nel «⋯». «● N con problema» compare solo se serve | patch `calendar/View.vue`, `Filters.vue`, `calendario.vue`, `share/Links.vue` | «Eliminati» va nel «⋯» in ogni vista e passa all'Elenco. «Da preparare» è uguale a «Mostra: Piano». «Oggi» e «Questa settimana» si tolgono dall'interfaccia, non dal contratto dell'API |
| 2 | Calendario di tutti i clienti: una riga sola in Mese e Settimana | patch, come il 1 | |
| 3 | Telefono: viste, «⋯» e Filtri (solo l'icona) sulla stessa riga | patch `View.vue` (il `SegmentedFilter` delle viste), `Filters.vue` | Con 4 viste le etichette scendono a 13 px. Tavola `03-calendario-telefono-una-riga` |
| 4 | Elenco: «Programmato» non si ripete | patch `calendar/Row.vue` | Si nasconde solo `status === 'scheduled'` senza problema. «In pubblicazione» resta |
| 5 | Post programmato: «Annulla programmazione» e «Riporta in bozza» vanno nel «⋯» | patch `PostActionBar.vue` | Al computer e al telefono |
| 6 | Editor: i tre aiuti si vedono solo quando servono. **L'ora si scrive** (`TimeField`) | patch `CollaboratorsField`, `WhenPicker`, `TimeField.vue`, testi | `TimeField` vale per editor, piano, in blocco, duplica, sposta, esito, notifiche, orario abituale, fasce. Tavola 06b. Del `WhenPicker` **non** si porta `&& zone`: la riga «Domani, …» resta in ogni fuso quando l'ora porta a domani (D-120.5) |
| 7 | Agenti dell'agenzia: prima l'elenco e le regole, poi la guida chiusa. «Copia» ha il contorno | patch `AgentGuide`, `impostazioni/agenti.vue`, `CopyLinkField` | |
| 8 | I miei agenti: stesso schema del 7. Le schede si chiamano «I miei agenti» e «Agenti dell'agenzia» | patch `account/agenti.vue`; nomi da Pencil D8 | Il vuoto dice «Collegane uno con l'indirizzo qui sotto.» |
| 9 | Telegram: un titolo solo, 2 righe di testo | patch `TelegramBotSettings` e testi | |
| 10 | Notifiche personali in una scheda propria, con 4 famiglie e «Personalizza» | Pencil D7 (Tc5bl / j5wv0) | Restano le ore di silenzio con «Dalle» e «alle» e il riepilogo con ora, giorni e canali (Email, Telegram). «Email quando un post non esce» è una riga di testo. Sparisce «Tutto ovunque». La colonna Telegram compare solo se c'è il collegamento |
| 11 | Privacy: l'informativa dell'agenzia diventa una riga con «Leggi», che apre una finestra | patch `account/privacy.vue` | Si apre l'informativa **dell'agenzia**, non `/privacy` |
| 12 | Piano: una sola finestra «Per quale cliente?» con ricerca. Dietro, il vuoto con «Scegli il cliente» | Pencil D10 R06 (yQUes / B6RhDK); patch `piano.vue` | Stessa finestra del selettore del cliente |
| 13 | Nuovo post: la stessa finestra al posto della pagina intera | Pencil D10 R10 (CKgF5 / hYS6z) | |
| 14 | Libreria: una barra sola su una riga | Pencil D6 (RGiVc, vojTh / d9cZzI) | L'albero «Clienti e cartelle» resta com'è. Le miniature restano grandi come oggi. «Nei post» e i tag vanno in Filtri, la misura delle miniature nel menu della vista |
| 15 | Meta: frasi semplici con la loro azione | Pencil D9 (gqMwg / NjSIK) | Restano profili, collegamenti con Sincronizza e l'app con ID, chiave e Live. In «Dettagli tecnici» vanno solo i nomi dei permessi e le note per sviluppatori. «Da ricollegare» ha il pallino ambra, anche in testa alla pagina. Niente «Attivo» né «Clienti: » |
| 16 | Testi dello zip più corti | patch, testi | |
| 17 | Testi di In blocco più corti | patch, testi | |
| 18 | Testi di Generali più corti | patch, testi | «Solo l'Owner può cambiarle» si scrive una volta |
| 19 | Link per il cliente: spazio sopra il titolo | patch `share/render.ts` | |
| 20 | Cruscotto della tappa 11 (Piattaforma → Stato) | Pencil T11 (mYv5J / DM3Ko) | Si costruisce nella tappa 11. Gruppi Worker, Backup, Spazio su disco, Pulizia dei media; una barra «34 GB liberi su 80»; niente tessere né arancio |
| 21 | Menu e tendine curati, uguali ovunque | patch `app.config.ts`, `main.css` | Vale per `dropdownMenu`, `select`, `selectMenu` e `inputMenu`. Regole in DESIGN.md |
| 22 | Editor di un post nuovo: niente rosa prima di cominciare | Pencil P22 (KhaON / S7NlR2) | «Mancano: …» neutro. Gli avvisi rossi compaiono solo quando c'è davvero un problema (Matteo). Nel disegno l'ora e la data ripetuta sono superate dal 6 |
| 23 | Settimana sul telefono da oggi; i giorni passati vuoti diventano una riga | Pencil P23 (JT9mY) | |
| 24 | Fasce orarie: senza fasce una riga sola. L'ora si scrive anche in «Aggiungi» e in «Orario abituale» | patch `TimeSlots.vue`, `contenuti.vue` | |
| 25 | Griglia con errore: la frase, «Ricollega» e «Riprova» | Pencil P25 (wEY5F / WqfRu) | |
| 26 | Pagina 404 nel guscio `auth` | patch `error.vue` | |
| 27 | Schede del cliente sul telefono: Panoramica, Calendario, Libreria e «Altro ▾» | patch `spazi/[slug].vue`; tavola `27-schede-cliente-telefono` | Vale la versione v2 nel codice, non il foglio di Pencil. «Altro» prende il nome della scheda aperta |
| 28 | Configurazione finita: sparisce dal menu, in Meta resta una riga | Pencil P28 (oIsCI / i1hSG6) | |
| 29 | Notifiche sul telefono: livello, tipo e agenzia in Filtri | patch `notifiche.vue` | |
| 30 | Generali: ogni gruppo ha il suo «Salva» | patch `impostazioni/index.vue`, testi | «Salva il brand» diventa «Salva». Nel prototipo i due «Salva» mandano lo stesso modulo: nel codice ogni «Salva» salva solo il suo gruppo |

## Senza chiedere (regole già decise)

Si fanno insieme alle modifiche sopra, secondo le regole di DESIGN.md:
- **Un solo arancio per pagina:** `CopyLinkField`, `MediaUploader`, `TelegramLinks`, `PasskeyList`, `TelegramBotSettings`, `condividi.vue`, `ShareUpload`, `MatchClients` e «Riprendi» in `PostOutcome`.
- **`aria-disabled` invece di `disabled`** in `condividi.vue`, `ProfilePicker`, `TransferOwnershipDialog`, `GroupDialog`, `PostLibraryPicker`, `membri.vue`, `contenuti.vue`, `DestinationPicker`, `FixProfiles`, `PostOutcome`, `agenti/collega.vue`.
- **Gli avvisi sono pallini, non riquadri:** `MetaReminders`, `meta/aggiungi.vue`, `account/sicurezza.vue`.
- **Stile vecchio da portare nel nuovo:** `MediaUploader`, `AccountDeletionPanel`, `PasskeyList`, `configurazione.vue`.
- **Pulsanti delle finestre:** il secondario a sinistra, il principale a destra (zip, ecc.).
- **Email:** il nome si scrive una volta, il pulsante non ha bordo, il piè sta in due righe.
- **Rifiniture minori:**
  - Panoramica: le colonne uguali.
  - Libreria: «Nel post» non è più in blu.
  - Esito del post: «Annulla su questo account» va nel «⋯».
  - Registro: i gruppi sono per giorno.
  - Settimana: oggi segnato due volte, non tre. Un giorno vuoto non scrive più «Libero» (lo stato atteso non si scrive): resta lo spazio per trascinarci un post.
- **Testi da correggere:** «Membro» diventa uno dei cinque ruoli.
- **Test:** `design-measures.spec.ts` va esteso alle pagine sopra.

## Cose controllate: nessuna funzione persa

- «Da preparare» = «Mostra: Piano», cioè lo stesso filtro: `quickFilter('to_prepare')` → `show: 'plan'`.
- La ricerca era già solo nell'Elenco.
- La guida degli agenti è tutta dentro «Come si collega».
- Telegram: restano tutti i passi.
- Dopo le correzioni di Pencil sono tornati:
  - l'albero della Libreria;
  - profili, collegamenti e app di Meta;
  - riepilogo e ore di silenzio delle Notifiche.
