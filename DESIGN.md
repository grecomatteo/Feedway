# Feedway — sistema visivo

Riferimento visivo: la tela Pencil `design/feedway-ui-v2.pen` per la nuova direzione (D-81); `design/feedway-ui.pen` è l'archivio dello stile di prima (tavole esportate in `design/tavole/`). Il brand kit prevale su qualsiasi preferenza generica delle skill. Questo file registra le scelte adottate; le alternative ancora da decidere sono in fondo.

## Tela nuova direzione (19 novembre 2026)

`design/feedway-ui-v2.pen` è la tela della direzione adottata da Matteo il 19/11 (D-81, `design/reviews/2026-11-19-nuova-direzione.md`). Da qui partono il ridisegno e le tavole nuove. `design/feedway-ui.pen` resta come archivio: le sue tavole del pannello descrivono lo stile di prima.

- **Contenuto, dall'alto:** Leggimi; Sistema («00 · Sistema della nuova direzione», «Variabili e tipografia», «Componenti»); Computer, 25 tavole a 1440 px, alte come le schermate; Telefono, 26 tavole a 390 × 844. Le tavole hanno il numero delle schermate in `design/esplorazioni/2026-11-19-nuova-direzione/schermate/` e un titolo leggibile (per esempio «06 · Menu della persona»; al telefono con «· telefono»). Le esportazioni hanno gli stessi nomi dei file delle schermate e sono in `design/tavole/2026-11-19-nuova-tela/computer/` e `…/telefono/`.
- **Fedeltà:** ogni tavola è stata confrontata al pixel con la sua schermata. Lo scarto va dallo 0 allo 0,76% dei pixel, quasi tutto antialiasing del testo. Restano due limiti di Pencil. Le cifre a larghezza fissa (`tabular-nums`) Pencil non le ha: la larghezza dei testi su una riga è riportata a quella del browser con la spaziatura tra le lettere, ma nelle istanze dei componenti i numeri restano più stretti di 1–2 px. Il tratteggio non esiste: i bordi tratteggiati sono disegnati a tratti.
- **Variabili:** solo tema chiaro, con gli stessi nomi dei token di `base.css` dell'esplorazione (`bg`, `surface`, `sunken`, `nav`, `hover`, `border`, `border-strong`, `field-border`, `text`, `muted`, `brand`…, stati, `overlay`, `media-badge`, ombre). Ci sono anche i caratteri (`font-body` Inter, `font-display` Sora), le misure (`control`, `row`, `gutter`, `sidebar` e le versioni `-phone`), i raggi (`r-thumb` 6, `r-control` 8, `r-card` 10, `r-pop` 12, `r-dialog` 14, `r-sheet` 16), gli spazi da `sp-1` a `sp-8` e le dimensioni dei caratteri `fs-*`.
- **Componenti:** sono raggruppati in Marchio, Barre (barra laterale, barre dell'editor e del telefono), Pulsanti, Campi e filtri, Spunte, scelte e interruttori, Stati ed etichette, Avatar e miniature, Schede. Sono stati presi dalle schermate e le tavole li usano come istanze. Una «variante» è lo stesso componente con una struttura diversa, per esempio la barra laterale senza conteggio.
- **Icone:** sono le icone Lucide del prototipo (`icons.js`), dalla libreria di Pencil. Due hanno il nome nuovo: `triangle-alert` e `clock-4`.
- **Tavola `07-calendario` superata per le bozze (27/11, D-123.3):** la tavola tratteggia le bozze con il giorno. Vale la scelta di Matteo: una bozza ha il **bordo pieno** e la parola «Bozza» in grigio, e il tratteggio è solo per i contenuti del piano editoriale. Le regole del calendario sono nella sezione «Calendario e pianificazione» qui sotto; correggere la tavola su Pencil è facoltativo.

## Sito pubblico (23 novembre 2026)

La landing di `apps/site` segue lo stile del ridisegno, con le due libertà che il brief 04 concede: una fascia carbone e una campitura arancio. Revisione del giro 3 e proposta in `design/reviews/2026-11-23-landing/revisione-giro-3.md`; scelte provvisorie in D-122.

- **Il prodotto finito, con il segno «In arrivo»:** la landing descrive e mostra anche le funzioni previste, ognuna con la sua anteprima; finché non è costruita porta un piccolo segno «In arrivo» (componente `SoonMark`, elenco in `apps/site/app/features.ts`). A fine di ogni tappa con funzioni nuove si toglie il segno e si aggiorna il README (Matteo, 23/11).
- **Superfici:** fondo `bg`, sezioni separate dal filo `border`, una sezione `surface-sunken`; nessuna ombra sulle card. L'unica ombra è quella della cornice dell'app nell'apertura e nelle schede, che fa da finestra.
- **Un solo arancio per schermata:** «Richiedi una demo» in testata e nell'apertura (la stessa azione), poi la chiusura su campitura arancio con il pulsante carbone. Nella pagina del modulo la testata non ha il pulsante: c'è quello del modulo.
- **Un solo momento:** nella fascia carbone, l'esito di un post su cinque destinazioni che diventano «Confermato» una alla volta, e una «Non uscito» con il motivo. Parte una volta quando la sezione entra nello schermo; con il movimento ridotto o senza JavaScript si vede lo stato finale.
- **Immagini del prodotto:** schermate dell'esplorazione del 19/11 (stessi dati fittizi della tela), a 2x in WebP; sul telefono l'apertura mostra Oggi del telefono in una cornice carbone.
- **Tipografia:** Sora 650 per i titoli (h1 fino a 68 px, h2 fino a 44 px, tracking −0,03/−0,035 em), corpo nel carattere di sistema a 16–20 px. Nessun sopratitolo, nessun numero di sezione.
- **«Accedi»** porta al pannello su `https://app.feedway.it/accedi` (dal 7/12, dopo il dominio); sotto i 420 px è un pulsante senza bordo e i due pulsanti si stringono per stare in 320 px. Niente iscrizione né acquisto: ogni altro pulsante porta al modulo «Richiedi una demo».
- **Pagine legali:** una colonna di lettura da 42 rem con titolo, data di aggiornamento e sezioni con ancore. Da 1024 px l'elenco delle sezioni sta a sinistra e resta fermo mentre si legge, come il menu delle Impostazioni; sotto è un riquadro «In questa pagina» da aprire. L'elenco dei permessi di Meta è una tabella con bordo e righe come gli elenchi del pannello (tappa 10, Task 10).
- **Modulo «Richiedi una demo»:** campi alti 40 px (44 sul telefono) con il bordo `field-border`, etichette a peso 500, aiuto sotto l'etichetta, tendina con la sua freccia; il piede della scheda è come quello delle finestre del pannello, con un filo sopra e il pulsante a destra (a tutta larghezza sul telefono). I punti accanto al modulo hanno la spunta verde, non il pallino arancio: l'arancio resta al pulsante.
- **Tema chiaro e scuro:** il sito segue il telefono o il computer con i token di `packages/ui`, senza salvare la scelta. Carbone e arancio del marchio non cambiano (piè di pagina, fascia della pubblicazione, cornice del telefono, chiusura); nel tema scuro le fasce pesca diventano un velo caldo dello sfondo (7% di arancio) e il segno «In arrivo» ha il testo pesca chiaro. Il logo in testata passa alla versione bianca.
- **404:** titolo, una frase e «Torna alla pagina iniziale» con il contorno, dentro testata e piè di pagina.

## Regole del ridisegno per ogni pagina (20 novembre 2026, Matteo)

**Ogni pagina del pannello, anche futura, segue lo stile del ridisegno** (D-81, tela `design/feedway-ui-v2.pen`). Una pagina nuova o toccata non riprende lo stile di prima: si costruisce con i componenti e le regole qui sotto e nella sezione sopra. Le regole nate dalla revisione di fedeltà e dal racconto delle correzioni (D-98, D-99):

- **Un solo arancio per pagina:** il pulsante principale è «Nuovo post» (o l'azione principale della pagina, quando non c'è la barra laterale). Ogni altro pulsante ha il contorno (gradini in «Regole per tipo di elemento»). Il segno del giorno di oggi (numero arancio nel mese e nel piano, filetto sotto il giorno della settimana) non è un'azione: porta `data-accent` e il test non lo conta.
- **Pulsanti spenti a metà colore** (opacità 0,5, `app.config.ts`). Un pulsante spento perché manca una scelta porta a quella scelta quando lo si preme (`aria-disabled`, non `disabled`): un pulsante che non risponde sembra rotto.
- **Righe ed elenchi si adattano al loro spazio, non allo schermo:** container query di Tailwind (`@container`, `@min-[…]`). Una riga stretta porta il dato secondario sotto il titolo, come sul telefono; una larga gli dà una colonna. Le soglie sullo schermo restano per il guscio (barra laterale, telefono).
- **Una colonna per un'informazione:** due colonne che dicono quasi la stessa cosa diventano una («oggi, 12:00 · 3 in programma»), e lo spazio va a quella che serve a riconoscere la riga.
- **Nell'editor, quello che manca viene prima:** con una scelta da fare o un blocco, «Controlli» stanno sopra l'anteprima.
- **Etichette:** quadratino di 8 px con l'accento scuro del tema, mai l'arancio del marchio.
- **Soglie delle colonne** (R10 e D-99): «Oggi» ha due colonne quando la pagina è larga almeno 928 px (container query: un portatile da 1280 con la barra di scorrimento sempre visibile ci sta); l'elenco dei clienti ha le colonne da 1280 px e sotto è a righe come sul telefono; nei post del cliente la colonna «Autore» non c'è tra 1024 e 1280 px; in Utenti la colonna «Ultimo accesso» (negli inviti «Scade») non c'è tra 1024 e 1280 px (D-102); «Ultimi file» del cliente ha caselle di almeno 104 px che riempiono la riga; con il dettaglio del file aperto la libreria si restringe di quanto è largo il dettaglio (da 1024 px); in «Per profilo» delle Statistiche le colonne dei numeri cedono spazio prima del nome, che ha almeno 156 px e va su due righe; nei gruppi delle Impostazioni senza spiegazioni sotto le etichette, queste scendono da 200 fino a 104 px quando ai valori resterebbero meno di 320 px, e tra 1024 e 1280 px il menu delle Impostazioni è largo 192 px con 32 px di distacco.
- **Nell'editor l'anteprima ha la forma del post** (4:5, 1:1, 1,91:1) e non è più alta dello schermo meno 20 rem, mai più stretta di 16 rem, così a 1440×900 e 1280×800 i «Controlli» si vedono senza scorrere (R10, A1).
- **Le misure si provano anche a 1280×800 e 1366×768**, i portatili veri, non solo alle misure delle schermate (1440 e 390).
- **Token:** un token di spazio non si chiama come un'utilità che Tailwind ha già (`block`, `flex`, `full`…), perché ne riscrive la larghezza (`tests/design-tokens.test.ts`).
- **Impostazioni in gruppi e righe:** ogni pagina delle impostazioni usa `SettingsGroup` e `SettingsRow` (o righe con le stesse misure), mai un riquadro con il titolo dentro; l'aiuto va sotto l'etichetta del campo a cui serve, e un'etichetta sta su una riga nei 200 px (a 1024 px può scendere a 104 e andare a capo, vedi «Soglie delle colonne»).
- **Le pagine fuori dal pannello** (accedi, scegli l'agenzia, la pagina d'ingresso `/`, i link delle email `/conferma-email` e `/sicurezza/non-sono-stato-io`, l'email di sistema `/piattaforma/email`) usano il guscio `auth`: logo e una colonna in mezzo, nessuna barra in alto. Un modulo lungo chiede la colonna larga (`authWide`). Il guscio `default` con la barra in alto resta solo per la pagina di prova dei componenti (`/__test/componenti`).
- **Strumenti di un elenco in una riga sola:** a sinistra il filtro a schede dove c'è ancora (Notifiche: «Tutte / Da leggere»), la ricerca e i filtri; a destra vista e azione. Su un portatile stretto la parte destra va a capo allineata a destra.

## Regole per tipo di elemento (29 dicembre 2026, Matteo)

Cose simili hanno un solo aspetto in ogni pagina, anche futura. Dove un'altra sezione dice diversamente vale questa. `a11y-pages.spec.ts` misura su ogni pagina del pannello quelle che si possono misurare (`support/one-style.ts` dice quali e cosa resta fuori), `windows.spec.ts` lo fa sulle finestre.

### Avvisi: tre livelli

| Livello      | Aspetto                                                                                                                                                                 | Componente                                                                |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| **Stato**    | pallino e una parola                                                                                                                                                    | `StatusDot`                                                               |
| **Problema** | la riga di «Da sistemare»: icona, cosa non va, perché, una sola azione. Sta in cima alla pagina o alla sezione, anche in Meta. Sul telefono l'azione va sotto le parole | `ProblemRow` in `ProblemList`; da sola in cima a una pagina `PageProblem` |
| **Nota**     | una riga da 13 px con la «i» grigia, senza fondo né bordo                                                                                                               | `NoteLine`                                                                |

- Un riquadro colorato sta solo dentro una finestra, prima di un'azione con conseguenze: `WarningNote`, sempre lo stesso.
- L'errore di un campo è sotto il campo, in rosso, 13 px. L'errore di una pagina fuori dal pannello è una frase rossa centrata sotto il titolo.

### Sottotesti: tre posti

- **Sotto il titolo della sezione**, una riga da 13 px, se vale per tutta la sezione (`description` di `SettingsGroup` e `SectionHead`).
- **Sotto l'etichetta del campo**, se vale per quel campo.
- **A destra del titolo** solo uno stato o un dato corto («Salvato», «sincronizzato 19 nov»), mai una frase. Un conteggio sta accanto al titolo, in grigio.
- Dentro il riquadro di un elenco non c'è un paragrafo di introduzione.
- Il testo grigio di una frase è da 13 px (`text-detail`) o da 12 px (`text-caption`), mai da 14.

### Elenchi: uno solo

- `ListSurface` e `ListRow`. La prima colonna ha il titolo da 14 px semigrassetto e il dettaglio da 13 px grigio. Le altre colonne hanno peso normale e il colore del testo; il grigio è solo per i dettagli e per «—».
- L'intestazione delle colonne c'è da tre colonne in su, mai per un elenco fatto di titolo e azione.
- I gruppi (giorni, clienti) sono una fascia grigia dentro l'elenco (`ListBand`).
- La colonna dello stato si chiama «Stato» ed è vuota quando tutto è come deve essere. Se nessuna riga ha uno stato, la colonna non c'è.
- Le azioni sono sempre l'ultima colonna: al massimo un pulsante visibile, solo se risolve un problema («Ricollega», «Riprova»), poi «⋯». «Elimina» sta nel «⋯».
- Caricamento: `ListSkeleton`. Vuoto: `EmptyState` (titolo senza punto, una riga sotto se serve, l'azione che lo riempie). Il vuoto non ripete il pulsante principale della pagina. Errore: `LoadFailed`.
- **Finché una lettura non è arrivata, o se è fallita, non si dice niente di falso**: niente «0», niente «Nessun post in programma», niente pagina vuota o in caricamento per sempre. Prima della risposta c'è la forma dell'elenco (`ListSkeleton`, `TableSkeleton`, `TileSkeleton` per i file); dopo un errore c'è `LoadFailed` con «Riprova».
- La frase di `LoadFailed` è una sola: «Non siamo riusciti a caricare …» con ciò che manca, senza «Riprova tra poco» (c'è il pulsante). Se manca la rete il componente lo dice da solo.
- Chi non può fare una cosa trova una pagina che lo dice (`PageMissing`), mai un modulo che non salva.

### Pulsanti: quattro gradini

1. **Arancio**, uno per schermata: «Nuovo post» nelle pagine, la conferma nelle finestre e nell'editor.
2. **Contorno** per tutto il resto: alto 36 px in testate e barre, 30 px (`size="sm"`) nelle righe e nei titoli di sezione. Sul telefono 44 px, i piccoli con l'area di tocco da 44.
3. **Testo senza contorno**, solo «Annulla» nelle finestre e i pulsanti con la sola icona.
4. **Link sottolineato**, solo per andare da un'altra parte.

- **Azione pericolosa:** contorno rosso nelle pagine, rosso nel «⋯», rosso pieno solo come conferma di una finestra.
- «Salva» si chiama sempre così e si accende solo quando c'è una modifica (`SaveRow`).

### Finestre

- In fondo a destra «Annulla» (testo), poi la conferma senza icona, anche quando è rossa. La ✕ c'è sempre; si chiude con Esc e con un clic fuori. Una finestra da sola lettura ha «Chiudi» con il contorno.
- Il titolo ha le parole del pulsante che la apre. Un pulsante apre una finestra per una cosa sola.
- Il pannello laterale serve solo per contenuti lunghi da consultare (dettaglio di un file, link del cliente).
- Nessun asterisco: i campi che si possono saltare dicono «(facoltativo)» nell'etichetta.

### Un colore, un significato

| Colore | Significato                                                   |
| ------ | ------------------------------------------------------------- |
| Grigio | neutro, in attesa, in pausa, da configurare                   |
| Blu    | programmato, in verifica                                      |
| Verde  | l'esito di un post uscito o pronto, una statistica che cresce |
| Ambra  | da controllare, da ricollegare                                |
| Rosso  | non uscito, bloccato                                          |

- Lo stato atteso non si scrive: né «Collegato» né «Attiva».
- La stessa cosa ha la stessa forma ovunque: «con problema» è il pallino rosso anche nelle caselle del calendario, senza fondo rosa.
- Sul telefono uno stato non sparisce: va sotto il titolo della riga, a sinistra.

### Collegamenti di sezione

- «Tutti i …» o «Tutte le …», mai «Apri …» e mai «Tutti» da solo.
- Accanto al titolo di una sezione ci sono solo il conteggio e, se serve, un'azione da 30 px.

### Impostazioni

- Ogni pagina delle impostazioni e i «Contenuti» del cliente sono larghi 48 rem (`max-w-settings`), i moduli 40 rem, un campo solo 360 px.
- Due modi di salvare: le preferenze personali si salvano da sole, con «Salvato» accanto al titolo del gruppo; le regole dell'agenzia e del cliente hanno un «Salva» per gruppo.
- Sul telefono, dove c'è il menu delle sezioni, non c'è «← Integrazioni».

## Revisione prima della 1.0 (1 dicembre 2026, Matteo)

Il pannello era cresciuto: troppi pulsanti, sottotitoli e schermate. Questa revisione toglie peso **senza togliere funzioni né informazioni**. Tavole prima/dopo ed elenco delle 30 modifiche approvate in `design/reviews/2026-12-01-revisione-pre-1.0/`. Le regole sotto valgono per ogni pagina, anche futura, e si aggiungono a «Regole del ridisegno per ogni pagina».

### Ridurre senza perdere

- **Ogni cosa che si toglie da una schermata dice dove va.** Una proposta che sposta o accorpa porta la tabella «oggi → dove va». Se una cosa non va da nessuna parte, è una funzione persa: non si toglie.
- **Prima di approvare si confronta il «dopo» con il «prima», riga per riga.** Tabelle, colonne, impostazioni, stati, azioni e informazioni devono esserci tutti. Si sposta in «Dettagli tecnici» solo il linguaggio da sviluppatore (nomi dei permessi, ID, note per chi programma), mai i dati che la persona usa.

### Barre degli elenchi e del calendario

- **Niente filtri rapidi a schede nel calendario e negli elenchi dei post.** Gli stati («Da pubblicare», «Pubblicati») e «Mostra: Post · Piano» stanno in «Filtri». «Tutti» è la vista normale e non si scrive. «Oggi» e «Questa settimana» li fanno le frecce e i gruppi dell'Elenco.
- **Un problema compare solo quando c'è:** «● 2 con problema» accanto alla barra, con il pallino `danger`. Un clic mostra solo quelli, un altro torna a tutti.
- **Le azioni secondarie vanno nel «⋯» della barra:** Condividi, In blocco, Libreria, Eliminati. «Eliminati» c'è in ogni vista e apre l'elenco.
- **Una riga sola:** al computer frecce, periodo, «Oggi», viste, «Filtri» e «⋯» stanno su una riga. Sul telefono le righe sono due: il periodo, poi viste, «⋯» e «Filtri» (solo l'icona). Con quattro viste le etichette scendono a 13 px, come il controllo segmentato di iOS. Un controllo non va mai da solo su una riga.
- **La ricerca c'è solo dove si legge un elenco** (Elenco del calendario, Libreria, Utenti).

### Testi

- **Un aiuto resta solo se dice una conseguenza che non si vede** («Non si può annullare», «Il cliente non lo vede») **o un limite** («Almeno 12 caratteri»). Se ripete il titolo, spiega come funziona l'interfaccia o parla da tecnico, si toglie.
- **Un aiuto che vale solo in un caso compare solo in quel caso.** Per esempio, la nota sulla collaborazione («su Facebook il post esce senza») compare solo se il post va anche su Facebook. La riga «Domani, …» sotto «Quando» compare solo quando l'ora scelta porta a domani (D-120.5), in ogni fuso: è una conseguenza che non si vede e resta.
- **Un testo si scrive una volta:** non nella pagina e di nuovo nella finestra che si apre da lì.
- **Un testo lungo che si legge una volta** (informativa privacy, condizioni) è una riga con «Leggi», che lo apre in una finestra.
- **Le guide passo per passo stanno sotto ciò che servono e sono chiuse:** «› Come si collega, passo per passo». Prima viene l'elenco (agenti, token), poi le regole, poi la guida. Un vuoto che rimanda alla guida dice «qui sotto».

### Campi e liste

- **L'ora si scrive, non si sceglie da un elenco:** `TimeField`, due caselle «HH : MM» nel formato 24 ore.
  - Le ore arrivano al massimo a 23 e i minuti a 59. Una prima cifra delle ore sopra il 2 diventa «0x».
  - Il cursore passa da solo ai minuti.
  - ↑/↓ cambiano il valore (i minuti di 5 in 5). «:», «.» e → portano ai minuti.
  - Si può incollare «18:07» o «1807».
  - Con `emptyLabel` il campo può restare vuoto e ha la ✕.
  - Vale per ogni ora: editor, piano, in blocco, duplica, sposta, esito, notifiche, orario abituale, fasce orarie. Nessuna tendina di 96 quarti d'ora.
- **Menu e tendine sono curati, mai quelli di base** (`app.config.ts`, `dropdownMenu`, `select`, `selectMenu`, `inputMenu`):
  - la superficie è quella delle card: raggio `card`, bordo `border`, ombra 2, margine interno 6 px, larghezza minima 13 rem;
  - le righe sono alte come un controllo (36 px, 44 sul telefono), con il testo a 14 px, l'icona a 16 px in `text-muted` e 10 px di spazio;
  - la riga evidenziata ha il fondo `nav-hover` con il suo raggio, senza l'anello del focus intorno;
  - la scelta fatta è in semigrassetto, con la spunta in `text`;
  - le azioni pericolose sono in rosso, in fondo, dopo un separatore.
- **Una domanda, una finestra:** «Per quale cliente?» è sempre la stessa finestra con ricerca, uguale al selettore del cliente: per «Nuovo post», nel Piano e ovunque serva un cliente. Non è mai una pagina intera. Dietro la finestra la pagina resta vuota, con il suo pulsante, per chi la chiude.

### Errori, avvisi e vuoti

- **Un avviso rosso compare solo quando c'è davvero un problema** (Matteo, 1/12). Un post nuovo non parte con i riquadri rosa. Finché la persona non preme «Programma», quello che manca è una riga neutra («Mancano: file · testo · account»). Il rosa arriva dopo il primo tentativo, o quando il problema è vero (data passata, account da ricollegare).
- **Un errore sta dentro la superficie che non si carica, con la sua azione:** una frase che dice cosa succede, l'azione che lo risolve («Ricollega», contornata) e «Riprova». Mai una frase senza via d'uscita.
- **Un percorso finito esce dal menu:** quando i passi di «Configurazione» sono fatti, la voce sparisce. Resta una riga «Configurazione completata · Rivedi» dove serve (Integrazioni → Meta).

### Telefono

- **Le schede di una pagina che non ci stanno sulla riga:** restano visibili le prime tre e le altre vanno in «Altro ▾», a destra, con un menu che si apre sotto. Quando una di quelle è aperta, «Altro» prende il suo nome («Contenuti ▾») e ha la riga arancio. Le schede del cliente si fanno così, e le schede non scorrono mai di lato senza un segno.
- **La settimana parte da oggi.** I giorni passati senza post diventano una riga sola («lun 16 – mer 18 · nessun post»), che si apre con un tocco.
- **I filtri di un elenco stanno in «Filtri»** (icona accanto al filtro a schede), non in tre tendine a tutta larghezza: vale per Notifiche e per ogni elenco nuovo.

- **Il telefono arriva fino a 1024 px** (revisione di leggibilità dell'11/12, Matteo: opzione A). Sotto i 1024 px, quindi anche su un tablet in verticale, il pannello usa il guscio del telefono (barra in alto, barra in basso, contenuto a tutta larghezza) e le misure del dito. La colonna a sinistra parte da 1024. In Tailwind è `--breakpoint-md: 64rem` in `main.css`; nel codice le domande `matchMedia` usano 64rem.
- **Un titolo di post in un elenco resta su una riga** (Matteo, 11/12: provate due righe in Oggi e nell'Elenco, scartate per tenere l'elenco compatto).
- **Un problema non si taglia mai con «…»:** la riga che dice cosa non va e cosa fare va a capo (Meta, Oggi, Clienti).
- **Nelle miniature della libreria al telefono l'uso è corto:** «● oggi, 18:00» invece di «Nel post di oggi, 18:00» (Matteo, 11/12); lo screen reader legge la frase intera.
- **La sfumatura di una riga che scorre di lato è di 4,5 rem** (Matteo, 11/12), così al telefono si legge come «continua» e non come una parola tagliata.
- **Sugli schermi a tocco ogni controllo si prende in 44 px** anche quando si vede più piccolo (caselle, radio, interruttori, pulsanti piccoli): area invisibile `::after` in `main.css`.

### Impostazioni

- **Un gruppo senza voci è una riga sola con l'azione:** «Nessuna fascia · Aggiungi una fascia», non sette righe vuote.
- **Le schede del pannello delle Impostazioni hanno nomi che non si confondono:** «I miei agenti» e «Agenti dell'agenzia». Le notifiche personali hanno una scheda propria, «Notifiche», con 4 famiglie e «Personalizza».

### Gusci

- **Le pagine di errore (404, 403, 500) usano il guscio `auth`:** logo, una colonna al centro, titolo, una frase e «Torna alla home». Non usano più la barra in alto del pannello di prima.

### Come si propone una modifica visibile

- Una tavola per proposta, con il numero, un titolo breve e una riga di perché. A sinistra «Prima», a destra «Dopo».
- Il «Dopo» si cattura dall'app con le modifiche provate (`pnpm design:shots`), o si disegna su Pencil quando la pagina non c'è ancora.
- Matteo risponde sì, no o cambia, numero per numero. Le regole approvate si scrivono qui nella stessa PR.

## Tela unica (18 novembre 2026)

Dal 19/11 il pannello nuovo è su `design/feedway-ui-v2.pen` (sezione sopra); email, landing, direzione hub e bozze restano solo qui. Il 18/11 c'era un solo file di design, `design/feedway-ui.pen`, solo con l'ultima versione di ogni cosa: marchio, variabili, componenti, pannello, email, landing, direzione hub e bozze delle funzioni future. Ha assorbito `design/feedway-ui-hallmark.pen`; le versioni superate (prima tela del 15/10, coppie Prima/Dopo del 26/10, landing e tavole hub superate dal codice) sono state tolte, con le loro esportazioni, e restano nella storia di Git (Matteo, 18/11). Tavole esportate in `design/tavole/2026-11-18-tela-unica/`.

- **Sezioni, dall'alto:** Leggimi; Brand e sistema; Pannello com'è nel codice (0.11.0); Email transazionali; Landing giro 3; Direzione hub giro 3; Bozze · funzioni future. Ogni sezione ha una fascia con il titolo e lo stato.
- **Stato nel nome di ogni tavola:** `[Nel codice]` (la tela copia il codice), `[Approvata · da costruire]` (scelta di Matteo, codice ancora da fare), `[Bozza · futura]` (funzione delle tappe future, da rifare con i componenti quando arriva la sua tappa). Una versione superata si toglie dalla tela, non si archivia.
- **Fonte di verità:** il codice per le pagine fatte, questo file per quelle da fare. Il pannello sulla tela è ricostruito dal codice e dalle schermate delle tappe 4 e 5; gli esempi (Studio Riva, Forno Luce…) sono fittizi.
- **Variabili**, raggruppate per prefisso: `fw-*` colori del marchio (non cambiano mai) e `logo-ink`; i token di `packages/ui/src/tokens.ts` con gli stessi nomi del CSS e due assi di tema, `mode` (light, dark) e `palette` (feedway, blu, verde, viola, grafite), più `overlay` per il velo sotto pannelli e menu; `font-*`; spazi `sp-1`…`sp-12` (4, 8, 12, 16, 24, 32, 48), `page-pad` 32 e `page-pad-phone` 16, `r-control` 8, `r-card` 12, `row-h` 56 e `row-h-phone` 64, `nav-width` 256, `content-max` 960 (la misura di oggi: D-63 la cambierà), `email-pad`; `hm-*` solo per landing e hub Hallmark. Il tema si sceglie sul frame della tavola.
- **Componenti** (tavola «Componenti del pannello»), nominati «Gruppo / Variante»: Marchio (logo orizzontale, simbolo); Pulsante (Principale, Contorno, Pericolo, Testo); Campo (Ricerca, Con etichetta, Tendina); Filtro / Scanalatura; Identità (Avatar, Logo agenzia); Stato (Pallino, Etichetta, Presto); Navigazione (Voce, Voce attiva, Schede del cliente, Barra laterale, Telefono in alto, Telefono in basso); Pagina / Testata; Tabella (Intestazione, Riga); Libreria / Miniatura; Avviso (Da sistemare, Aspetta te); Email (Intestazione, Pulsante, Riquadro, Piè di pagina, Modello).
- **Varianti di tema:** Clienti in scuro e nelle palette, e Clienti da telefono in scuro, sono istanze della tavola originale con un altro tema: si aggiornano da sole.
- **Limiti di Pencil:** Sora si vede a 600 invece di 650; il corpo è Inter al posto di `system-ui`; le variabili numeriche funzionano su raggi, spazi e padding, non sulle larghezze.

## Direzione

Studio editoriale visivo: fotografie e copertine dei clienti protagoniste, struttura e controlli regolari. Una sola grammatica per app e landing; la landing ha più libertà compositiva (campiture arancio e carbone), l'app resta su fondi chiari.

## Token (variabili Pencil, da riportare in CSS)

Valori del tema Feedway dopo il ridisegno (R1 e R9, `packages/ui/src/tokens.ts`, che è la fonte: le altre palette cambiano le superfici e l'accento, non gli stati). `paper`, `card` e `groove` dello stile unione non ci sono più: la pagina è `bg`, un elenco o un gruppo è `surface`, il fondo dei filtri e degli scheletri è `surface-sunken`.

| Token                               | Chiaro                                                                            | Scuro                             | Uso                                                                                  |
| ----------------------------------- | --------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------ |
| `bg`                                | `#FBFAF8`                                                                         | `#171615`                         | Fondo pagina                                                                         |
| `surface`                           | `#FFFFFF`                                                                         | `#1F1E1C`                         | Elenchi, gruppi di impostazioni, pannelli                                            |
| `surface-sunken`                    | `#F4F2EE`                                                                         | `#1A1918`                         | Filtri a schede, righe secondarie, scheletri                                         |
| `nav-bg`                            | `#F6F4F0`                                                                         | `#131211`                         | Barra laterale                                                                       |
| `nav-hover`                         | `#EFECE6`                                                                         | `#2A2826`                         | Riga al passaggio del mouse, voce attiva del menu (mai l'accento)                    |
| `text`                              | `#242321`                                                                         | `#F4F2EE`                         | Testo; nello scuro anche selezioni, spunte e interruttori (`--ui-bg-inverted`, D-97) |
| `text-muted`                        | `#625E58`                                                                         | `#B4AFA7`                         | Metadati                                                                             |
| `border` / `border-strong`          | `#E7E3DC` / `#D5D0C7`                                                             | `#32302D` / `#46433F`             | Bordi                                                                                |
| `field-border`                      | `#8A857D`                                                                         | `#827E77`                         | Bordo di campi, tendine e pulsanti con contorno (≥ 3:1, WCAG 1.4.11)                 |
| `brand`                             | `#FF762E`                                                                         | uguale                            | Il solo pulsante arancio della pagina                                                |
| `on-brand`                          | `#242321`                                                                         | uguale                            | Etichette sui pulsanti arancioni                                                     |
| `brand-hover`                       | `#FF8A4C`                                                                         | uguale                            | Pulsante principale sotto il puntatore o premuto                                     |
| `brand-soft`                        | `#FFEFE5`                                                                         | `#3A281D`                         | Scelta selezionata                                                                   |
| `focus`                             | `#242321`                                                                         | `#FF762E`                         | Anello di focus 2 px                                                                 |
| `success` / `-soft`                 | `#17693F` / `#E3F3EA`                                                             | `#6FD39C` / `#173326`             | Confermato                                                                           |
| `warning` / `-soft`                 | `#8A5200` / `#FFF4DC`                                                             | `#F2B860` / `#3A2C12`             | Avviso, da accertare                                                                 |
| `warning-dot`                       | `#D98A00`                                                                         | `#F2B860`                         | Punto di «Da ricollegare» e degli avvisi                                             |
| `danger` / `-soft`                  | `#B5174B` / `#FCE8EC`                                                             | `#FF94AE` / `#3D1A24`             | Con problema, blocco (cremisi freddo, lontano da ogni accento: D-25)                 |
| `info` / `-soft`                    | `#1F5AA6` / `#E7EFFA`                                                             | `#8CB8F2` / `#18273B`             | Programmato, in verifica                                                             |
| `neutral-dot`                       | `#A39E95`                                                                         | `#7D7972`                         | Punto di una bozza e di ciò che è in pausa                                           |
| `toast` / `on-toast` / `toast-icon` | `#242321` / `#FFFFFF` / `#6FD39C`                                                 | `#F4F2EE` / `#242321` / `#17693F` | Conferma in fondo alla pagina                                                        |
| `img-outline`                       | nero al 10%                                                                       | bianco al 10%                     | Filo attorno a una foto, perché una foto bianca non si perda                         |
| `status-*`                          | `draft`, `scheduled`, `publishing`, `verifying`, `confirmed`, `problem`, `paused` |                                   | Pallini degli stati dei post                                                         |

I colori di stato hanno significato indipendente dal marchio e sono sempre accompagnati da icona e testo. Raggi (`main.css`): 6 per le miniature, 8 per i controlli, 10 per elenchi e gruppi, 12 per i menu, 14 per i dialoghi, 16 per i fogli del telefono. Spaziatura 4/8/12/16/24/32/40/48, con i ruoli della pagina in «Struttura delle pagine».

## Struttura delle pagine (18 novembre 2026; tappa 6, Task 1, D-63)

Matteo, dopo la prova della 0.11.0: una struttura sola, con margini e spaziature uguali in tutte le pagine, la larghezza piena, meno sottotitoli e i nomi dei file su due righe al massimo.

- **Scala:** 4, 8, 12, 16, 24, 32, 40, 48 px. I ruoli della pagina sono token in `apps/web/app/assets/main.css` e diventano classi Tailwind:

| Token                | Classe        | Telefono | Da 640 px | Da 1024 px | Uso                                                                 |
| -------------------- | ------------- | -------- | --------- | ---------- | ------------------------------------------------------------------- |
| `--spacing-gutter`   | `px-gutter`   | 16       | 24        | 32         | Margine laterale della pagina (anche la barra in alto del telefono) |
| `--spacing-page-top` | `pt-page-top` | 24       | 24        | 32         | Sopra il titolo                                                     |
| `--spacing-header`   | `gap-header`  | 24       | 24        | 24         | Dalla testata al contenuto                                          |
| `--spacing-section`  | `gap-section` | 32       | 32        | 40         | Tra le sezioni di una pagina                                        |
| `--spacing-stack`    | `gap-stack`   | 16       | 16        | 16         | Dentro una sezione: strumenti, elenco, messaggi                     |
| `--container-form`   | `max-w-form`  | 40 rem   |           |            | Campi di un modulo                                                  |

- **Componenti:** `PageShell` (testata, poi le sezioni con `gap-section`) e `PageHeader` (titolo 26/30 px, una frase di riepilogo solo se dice qualcosa che il titolo non dice, azione principale a destra). `SettingsShell` usa gli stessi. Il layout dell'agenzia dà il margine; nessuna pagina mette a mano `max-w-*`, `px-*` o `py-*` attorno al contenuto.
- **Larghezza piena:** la pagina occupa tutto lo spazio accanto alla barra laterale. Restano più stretti solo i campi dei moduli (`max-w-form`) e i paragrafi (al massimo 75 caratteri, regola in `main.css`; i testi lunghi come l'informativa usano `max-w-prose`). Elenchi, tabelle, la griglia della libreria e le schede delle impostazioni si allargano.
- **Elenchi:** la testata e poi un solo blocco con strumenti, avvisi ed elenco a `gap-stack`, così il filtro resta attaccato all'elenco che filtra.
- **Sottotitoli:** via quelli che ripetono il titolo o dicono l'ovvio («Il tuo ruolo: Owner. Da qui raggiungi le pagine dell'agenzia.», «Chi ha fatto cosa e quando, dal più recente.», nome ed email sotto «Impostazioni» nelle schede Sicurezza, Dispositivi e Privacy). Restano quelli che riassumono o spiegano una conseguenza: il riepilogo di Clienti e Utenti, «Solo l'Owner può cambiarle.», la prima configurazione, l'email di sistema, nome ed email in «Profilo e preferenze» (dove si sceglie il soprannome: al passaggio del mouse c'è il nome intero).
- **Nomi dei file:** al massimo due righe, poi i puntini (`line-clamp-2`), in griglia, in elenco e nei caricamenti; il nome intero resta nel `title` e per lo screen reader.
- Prova: `apps/web/tests/e2e/page-layout.spec.ts` (stessi margini e larghezza piena su otto pagine, nei progetti Playwright a 1280 px e da telefono a 412 px; la fascia da 640 a 767 px, con il margine di 24 px, non ha ancora una prova). Le caselle che prendono il posto di un elenco vuoto («Nessun cliente trovato») hanno `max-w-none`: sono larghe come l'elenco. Revisione e schermate in `design/reviews/2026-11-18-ritocchi-d63.md`.

## Temi colore (16 novembre 2026; tappa 4, Task 13b)

- Ogni persona sceglie i colori del pannello in Impostazioni → Profilo e preferenze → «Colori»: **Feedway** (predefinito, la tabella sopra), **Blu**, **Verde**, **Viola**, **Grafite**. Ognuno ha giorno e notte. I valori sono in `packages/ui/src/tokens.ts`.
- Un tema ridefinisce solo i token (`data-palette` su `<html>`): pagine e componenti non cambiano, e un colore scritto a mano in una pagina è un difetto. I colori di stato restano gli stessi in ogni tema.
- Gli altri temi tengono la luminosità di ogni superficie di Feedway e la tingono della propria tinta. L'accento è chiaro con l'etichetta scura di giorno e scuro con l'etichetta bianca di notte, al contrario dei colori di stato: così il verde di Verde non si confonde con «confermato», né il blu di Blu con «programmato». Grafite non ha tinta: l'accento è il colore del testo.
- Logo, landing, email e calendario del cliente restano sempre con i colori di Feedway.
- Un test controlla ogni tema: testo e metadati ≥ 4,5:1 su tutti i fondi, etichetta del pulsante ≥ 4,5:1 anche in hover, bordi dei campi e focus ≥ 3:1, stati lontani dall'accento (distanza OKLab ≥ 0,075).
- La scelta: un gruppo di schede con l'anteprima di giorno e di notte affiancate; la scheda scelta ha il bordo `focus` e la spunta. Il clic applica e salva. Schermate in `schermate/tappa-4-temi/` nella cartella del progetto.

## Tipografia

- Titoli: Sora 650 (sulla tela Pencil si vede 600, perché Pencil non rende il peso 650 del font variabile).
- Corpo: `system-ui` nel codice; sulla tela Inter come sostituto provvisorio dichiarato (Pencil non offre `system-ui`).
- Testo operativo 13–16 px, titoli di pagina 24–28 px, hero landing 56 px.

## Componenti condivisi (prima tela, 15 ottobre)

Dal 18/11 i componenti di riferimento sono nella tavola «Componenti del pannello» (vedi «Tela unica»); la pagina «00 · Sistema condiviso» del 15/10 è stata tolta. Aveva:

Logo orizzontale e simbolo (tracciati degli SVG originali), pulsante primario (arancio, etichetta e bordo carbone), secondario, focus visibile, disabilitato, etichette di stato (bozza, programmato, in preparazione, in verifica, da accertare, con problema, in pausa, confermato), scheda post, riga account (attivo / da ricollegare), barra laterale app.

## Regole

- Scheda post sempre nello stesso ordine: ora e tipo, miniatura con cliente, caption (2 righe), destinazioni, esito.
- Pulsanti arancioni con testo carbone; testo arancio mai come etichetta o link ordinario.
- Esiti multi-destinazione scritti per esteso: «4 confermate · 1 con problema», «4 confermate · 1 da accertare».
- Ombre solo sulle superfici sovrapposte (finestra prodotto nella landing).

## Scelte adottate (15 ottobre 2026, Matteo)

- Hero della landing: testo e calendario affiancati.
- Calendario: Mese è la vista predefinita (panoramica); Settimana è lo zoom di dettaglio con miniature grandi; Elenco per giornate dense e telefono. La libreria si apre con un pulsante.
- Navigazione stile Meta: selettore con «Tutti i clienti» (visione d'insieme), un cliente o un singolo profilo, con ricerca. Il contesto restringe l'app e preseleziona le destinazioni di Nuovo post.
- Destinazioni: elenco a spunta con ricerca, un profilo per riga. Spuntare il profilo seleziona l'account Instagram e la Pagina Facebook collegata; IG e FB si possono togliere singolarmente.
- Telefono: barra a cinque voci con il pulsante + al centro; barra azioni dell'editor su una riga, con l'etichetta che dice cosa manca.
- Copertina del reel (16 ottobre): fotogramma scelto con un cursore oppure immagine propria, con anteprima 9:16, griglia e quadrato. La copertina personalizzata dei reel Facebook va verificata con un account di prova.
- Anteprima video: il video si rivede nell'editor; i .mov HEVC non riproducibili dal browser mostrano un messaggio, e nel prodotto l'anteprima usa l'MP4 convertito dal server.
- Calendario cliente: mese completo «da lontano», mesi che continuano scorrendo, logo Feedway a sinistra, logo del cliente e «gestito da» con il logo dell'agenzia a destra, anteprima al clic; data dell'ultimo aggiornamento.
- Note sui post con visibilità «solo per me» o «per il team» (proposta, vedi design/ruoli-e-permessi.md).
- Copertina e video si caricano anche trascinando il file sull'area tratteggiata (16 ottobre).
- Calendario cliente: «Stampa o salva PDF», A4 orizzontale, un mese per pagina, solo pubblicazioni da oggi in poi; i contenuti pianificati compaiono come «In preparazione».
- Piano editoriale (proposta): sezione separata nel menu con mese da riempire e scelta del cliente; nel calendario principale schede tratteggiate «Da preparare» e selettore Tutto · Solo post · Solo piano; stampa del piano con schede piene e loghi. Dettagli in design/proposta-piano-editoriale.md.

## Centro notifiche (23 novembre 2026; tappa 8, Task 6)

- **Campanella:** accanto al logo al computer, in alto a destra sul telefono; un punto arancio da 8 px quando c'è qualcosa da leggere (schermata 05). Il numero lo dicono il lettore di schermo e il titolo del riquadro («Notifiche 2»).
- **Riquadro (computer) e foglio (telefono):** largo 400 px accanto alla barra laterale; «Notifiche» in Sora con «Segna tutte come lette» come link a destra; le ultime 8 righe; in fondo «Tutte le notifiche».
- **Riga:** icona del tipo da 18 px nel colore del testo (mai colorata), titolo semigrassetto con il punto arancio attaccato all'ultima parola finché non è letta, sotto la riga del messaggio e il cliente in `text-muted` (al massimo due righe), a destra l'ora oggi e il giorno prima («ieri», «lun 16 nov»). Aprirla la segna come letta.
- **Pagina `/<agenzia>/notifiche`:** titolo con il numero da leggere, «Segna tutte come lette» con il contorno, filtri in una riga (Tutte / Da leggere, livello, tipo, agenzia; sul telefono livello, tipo e agenzia stanno in «Filtri», revisione 1/12), elenco su una superficie, sotto ogni riga cosa è successo fuori dal pannello («Email mandata», «Telegram non collegato»), «Mostra altre».
- **Preferenze:** dalla revisione 1/12 in una scheda propria, «Notifiche», con 4 famiglie e «Personalizza» per i singoli tipi; restano le ore di silenzio («Dalle» … «alle») e il riepilogo con ora, giorni e canali. «Tutto ovunque» non c'è più. «Email quando un post non esce» è una riga di testo, sempre accesa (schermata 23).

## Menu dell'utente (13 novembre 2026, Matteo)

- In fondo alla barra laterale una riga sola: foto, nome e sotto, in piccolo, «Ruolo · Agenzia». Nessuna freccia: al passaggio del mouse la riga si scurisce appena (`nav-hover`).
- Al clic un menu verso l'alto, largo quanto la barra: foto, nome ed email in testa; «Impostazioni»; le pagine dell'agenzia che si aprono di rado, «Registro attività» e «Privacy», tolte dalla barra; «Cambia agenzia» solo con più agenzie; separatore; in fondo, sulla stessa riga, «Esci» neutro con icona e a destra un solo pulsante con il sole o la luna che passa al tema chiaro o scuro.
- Niente selettore a tre segmenti per il tema (Matteo, 13/11: «non mi piace proprio»). «Automatico» si sceglie in «Impostazioni» → Profilo e preferenze.
- Sul telefono lo stesso menu si apre dal basso, a tutta larghezza, dalla voce «Tu» della barra in basso (14/11, vedi «Navigazione su telefono»); la foto in alto a destra sparisce.
- «Impostazioni» resta dentro la barra dell'agenzia.

## Impostazioni (13 novembre 2026, Matteo; tappa 4, Task 2)

- Una sola voce «Impostazioni» nel menu dell'utente, al posto di «Il mio account» e delle impostazioni dell'agenzia. Apre sempre «Profilo e preferenze», anche per chi non ha agenzie.
- Un guscio comune (`SettingsShell`): titolo «Impostazioni», sotto il nome e l'email (o «Solo l'Owner può cambiarle.» nelle schede dell'agenzia), poi due gruppi di schede:
  - «Il tuo account»: Profilo e preferenze, Notifiche, Sicurezza, Dispositivi, Privacy, I miei agenti (revisione 1/12);
  - «Agenzia · <nome>»: Generali, Integrazioni, solo per Owner e Admin (`organization.settings.view`) dell'agenzia attiva o ricordata.
- Computer (da 1024 px): i gruppi sono una colonna a sinistra da 12rem, la scheda attiva su `brand-soft`. Sotto i 1024 px i gruppi stanno sopra il contenuto, in riquadri `surface-sunken`; sul telefono le schede sono in due colonne, così nessuna va a capo da sola.
- Gli indirizzi non cambiano (`/account/*`, `/<agenzia>/impostazioni/*`): i link delle email continuano a funzionare.
- Sul telefono «Impostazioni» si apre dal menu «Tu» della barra in basso (14/11). Dal Task 6b della tappa 4 il quinto posto della barra è «Tu».
- Sulla tela: «Impostazioni · Profilo e preferenze» e «Impostazioni · Integrazioni · Meta» (18/11). Schermate di riferimento nella cartella del progetto, `schermate/tappa-4-impostazioni/`.

## Logo dell'agenzia (13 novembre 2026; tappa 4, Task 3)

- In «Impostazioni → Agenzia → Generali», sopra il modulo, un riquadro «Logo dell'agenzia», solo per l'Owner. Lo stesso componente della foto profilo (`AvatarUploader`, forma `square`): scegli o trascina, poi una finestra «Controlla il logo» con le due misure, senza ritaglio.
- Il logo non si ritaglia mai: si adatta intero dentro il quadrato, la trasparenza resta (`object-contain`, bordo `border` su `surface`, angoli `rounded-md` a 32 px e `rounded-xl` a 96 px).
- Nella barra (`OrgSwitcher`) il logo prende il posto del quadratino scuro con le iniziali (`AgencyLogo`). Senza logo, o se non si carica, restano le iniziali. Sul telefono con una sola agenzia la barra in alto non mostra l'agenzia, come prima.
- Schermate nella cartella del progetto, `schermate/tappa-4-logo/`. Sulla tela il logo dell'agenzia è il componente «Logo agenzia · Iniziali» nella barra laterale.

## Stile unione (14 novembre 2026, Matteo)

Dopo la prova della 0.9.0 (critica e confronto in `design/reviews/2026-11-13-*.md`) Matteo ha scelto una direzione sola, presa da tre. Il brand kit non cambia. Riferimento visivo: `design/esplorazioni/2026-11-13-revisione/clienti-profili.html` (`?p=clienti|cliente|nuovo`).

- **Guscio Hallmark:** barra laterale com'è oggi, fondo carta, cartoncino per la superficie dell'elenco, filtro a scanalatura e ricerca sopra gli elenchi.
- **Grammatica «Officina»:** una superficie per elenco, righe separate da filetti, nessuna scatola dentro una scatola; lo stato è un pallino più una parola; il colore va solo dove c'è da agire; una frase di riepilogo con link al posto dei conteggi.
- **Regola di riga:** 56 px su computer e 64 su telefono; foto o iniziali da 32 px; il nome è il collegamento principale; al massimo un'azione visibile, solo se serve davvero; il resto in «⋯».

### Elenchi e tabelle

I valori di carta, cartoncino e scanalatura vengono dal riferimento visivo approvato (`clienti-profili.html`); nel tema scuro restano i fondi di oggi. I componenti sono in `apps/web/app/components/` (tappa 4, Task 5a; elenchi, stati e azioni seguono «Regole per tipo di elemento») e si provano sulla pagina `/__test/componenti`, che esiste solo nei test.

| Elemento                | Regola                                                                                                                                                                                                                                                                                                                                                       |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Testata (`PageHeader`)  | Titolo, sotto la frase di riepilogo (per esempio «5 clienti. Pizzeria Da Gino ha un profilo da ricollegare.», con il nome che porta al problema), a destra l'azione principale. Niente numeri grandi o riquadri di conteggio                                                                                                                                 |
| Strumenti               | Sopra l'elenco, su una riga: filtro a scanalatura (`SegmentedFilter`, per esempio «Attivi 5 · Archiviati 1») e ricerca (`SearchField`). Su telefono la ricerca va sotto il filtro, a tutta larghezza                                                                                                                                                         |
| Superficie              | Un solo cartoncino (`card`, bordo `border`, raggio 12) per elenco. Righe separate da un filetto `border`; intestazione delle colonne in `text-muted` 13 px con una linea `border-strong` sotto                                                                                                                                                               |
| Riga (`ListRow`)        | 52 px su computer, 60 su telefono. A sinistra foto o iniziali, poi il nome in 14 px semigrassetto, che è il collegamento; i dettagli in `text-muted` 13 px. Area di tocco di almeno 44 px                                                                                                                                                                    |
| Colonne (`ListSurface`) | Solo dati che cambiano da riga a riga: una colonna uguale per tutti si toglie. Sotto i 1024 px la tabella diventa righe a due livelli: nome sopra, dettagli sotto, stato solo se c'è da agire                                                                                                                                                                |
| Stato (`StatusDot`)     | Pallino da 8 px più una parola (con un alone tenue quando c'è da agire). Neutro (`text-muted`) quando va tutto bene, e spesso non si scrive nemmeno; colore di stato (tabella dei token) solo dove serve agire, sempre con la parola. Verde e blu, per un esito o un programmato da mostrare, colorano solo il pallino: la parola resta del colore del testo |
| Azioni (`RowActions`)   | «⋯» in fondo alla riga, raggiungibile da tastiera, con etichetta «Azioni per <nome>». Un pulsante visibile solo per l'azione che risolve un problema (per esempio «Ricollega»)                                                                                                                                                                               |
| Caricamento             | Scheletri con la forma della riga di quella pagina (`ListSkeleton`), mai una scritta                                                                                                                                                                                                                                                                         |
| Vuoto ed errore         | Vuoto (`EmptyState`): un titolo e il primo passo. Errore (`LoadFailed`): cosa è successo, cosa fare e «Riprova», dentro la stessa superficie                                                                                                                                                                                                                 |

### Clienti e profili (proposta P)

Pagina Clienti (tappa 4, Task 5b): tabella Cliente · Profili · Collegamento · «⋯» su computer, righe a due livelli su telefono; «Da ricollegare» in ambra, «Con problema» in rosso, «Attenzione» in ambra; schermate in `schermate/tappa-4-clienti/` nella cartella del progetto. Il fondo carta è nel layout dell'agenzia, sotto tutte le pagine (Matteo, 14/11).

Specifica §14.7. Il cliente contiene i suoi profili: non c'è più la voce «Account social».

- **Clienti:** ogni riga ha foto o iniziali, nome, i profili (icona della piattaforma più nome, «@uno +1» oltre il primo) e lo stato del collegamento solo se c'è da agire; il pulsante «Ricollega» solo per chi gestisce i collegamenti. In cima, quando serve, l'avviso «N profili trovati non sono in un cliente · Sistemali», su `brand-soft` come le cose che «aspettano te».
- **Abbina ai clienti:** dopo il collegamento, «Abbiamo trovato N profili»: una riga per cliente proposto (spunta, foto, nome modificabile, profili, «Perché insieme» in `text-muted`, in ambra se è un account da solo), «⋯» con Rinomina, «Unisci con…» e «Aggiungi a un cliente esistente»; i profili già nei clienti in un gruppo a parte su `surface-sunken`. In fondo una barra fissa con «Decido dopo» e «Crea N clienti». Su telefono (variante B, 14/11) righe da elenco (foto 32, nome, icone e handle sotto) con un interruttore a destra; la riga apre un foglio dal basso con nome, «Unisci con un altro profilo…», cliente esistente, «Non è un cliente» e «Fatto». «Crea N clienti» su una riga sopra la barra in basso, «Decido dopo» nell'intestazione. Matteo: approvato il 14/11.
- **Nuovo cliente:** una finestra che elenca i profili non ancora in un cliente, uno per riga con icona della piattaforma e nome; il nome del cliente si propone dal profilo. In fondo «Senza profilo, per ora».
- **Vista della Libreria (prova 0.10.0, E-1; una barra sola dal 1/12):** sopra i file, a destra, il gruppo «Vista» con Griglia, Elenco e «▾», il menu «Dimensione delle miniature» (Piccole, Medie, Grandi, Molto grandi: colonne di almeno 7,5 / 10 / 13,5 / 18 rem; con «Medie» la libreria di tutti i clienti resta a 10,5 rem). Prima, sulla stessa riga: il tipo, la ricerca e «Filtri» («Nei post» e i tag; sul telefono solo l'icona, con un pallino quando un filtro è acceso). In griglia il nome va su due righe; in elenco una riga per file con miniatura 56 px, nome intero, stato o tipo, peso e giorno. La scelta resta nel browser. Un file «Non riuscito» ha il riquadro in rosso tenue con l'icona rossa, anche negli «Ultimi file» della Panoramica, dove porta la parola. Le conferme in alto («…eliminato», «spostato in…», «Tag salvati.») spariscono da sole dopo 5 s; gli errori restano.
- **Colonna «Cartelle» (tappa 7, Task 10, D-103):** in cima «Cartelle» e il pulsante testo «Nuova cartella» (icona e parola, mai solo l'icona). Ogni cartella è una riga da 36 px con il suo «⋯» da 32 px (Nuova cartella dentro, Rinomina, Sposta…, Elimina cartella), che col mouse compare al passaggio o col focus al posto del numero dei file, e sugli schermi a tocco resta sempre accanto al numero. «Sposta…» offre solo i posti dove la cartella e quello che contiene restano entro 5 livelli. Sul telefono la colonna è il menu «Cartella» con accanto «Nuova cartella» con la parola; le altre azioni sono nel «⋯» accanto al nome della cartella aperta.
- **Una libreria sola (tappa 7, Task 10, D-103):** con «Tutti i clienti» a sinistra la colonna «Clienti e cartelle» (13,5 rem): una riga per cliente con la freccia che apre il ramo (32 px, 44 al tocco), il quadrato con le iniziali da 20 px e il nome; sotto, le cartelle rientrate come nella colonna «Cartelle». Con un cliente scelto la colonna è quella del cliente, con «← Tutti i clienti» in cima. Sul telefono l'albero non c'è: il cliente si sceglie dal menu «Cliente» sopra la ricerca.
- **«Dalla libreria» con le cartelle (tappa 7, Task 10, D-103):** finestra larga 56 rem; a sinistra (12 rem) le righe «Tutti i file», «Senza cartella» e le cartelle del cliente, come la colonna della libreria ma senza «⋯»; a destra ricerca «Cerca in «…»», tipo e «Carica», poi i file a quattro colonne. Con una ricerca dentro una cartella compare la casella «In tutto <cliente>». Sul telefono il menu «Cartella» e sotto il percorso (Tutti i file › Novembre › Reel), con i passi da 44 px.
- **Una cartella o uno zip in libreria (tappa 7, Task 10, D-104):** «Carica» è un menu con la freccia: «Carica file», «Carica una cartella», «Carica uno zip» (anche sul telefono con la parola, dal 1/12). L'anteprima è una finestra normale: «Dove» (menu della cartella di arrivo), se serve la scelta «Crea «novembre (2)» accanto» / «Unisci a «Novembre»» con righe da 44 px, poi la frase «Creo 3 cartelle e carico 14 file (1,2 GB) in …» in grassetto da 18 px; i file lasciati fuori in un «Lascio fuori N file» che si apre, con il motivo in grigio. Per lo zip una riga grigia dice di tenere aperta la pagina. Un problema che ferma tutto è in rosso al posto della frase, e «Carica» resta spento.
- **Caricamento (tappa 4, Task 13):** «Carica file» è il pulsante principale della Libreria (nella testata della pagina Libreria, nella barra dei filtri nella scheda del cliente). Sopra la griglia un riquadro «Caricamenti»: riepilogo «1 di 3 file caricati · 5 kB di 75 MB · mancano 2 min» e barra complessiva con più file; una riga per file con miniatura 48 px (anteprima `blob:` o icona con «Anteprima in preparazione»), stato in una riga (in rosso i rifiuti e gli errori, in verde «Pronto»), barra da 6 px in `text` (grigia in pausa o senza rete; dal 1/12 non è più arancio, un solo arancio per pagina), pulsanti icona pausa, riprendi, annulla da 44 px. «Caricamenti rimasti a metà» è un riquadro a parte, sopra. Trascinando file sulla libreria compare un bordo tratteggiato arancio con al centro, sempre in vista, la scheda «Rilascia qui» e i limiti.
- **Pagina del cliente:** testata con foto, nome, i nomi dei profili e «Nuovo post»; schede Panoramica, Calendario, Libreria, Persone, con «Presto» su quelle non ancora costruite. Nella Panoramica i profili come righe dell'elenco, con «⋯» (Ricollega, Sostituisci profilo, Togli dal cliente) solo per Owner e Admin, e chi ci lavora. Fatta nella tappa 4, Task 6a: foto da 56 px; sotto il nome un nome per profilo (l'Instagram, se c'è); schede come link sottolineati dall'arancio, «Presto» in una pillola che sul telefono si legge solo a voce; profili in tabella Profilo · Collegamento · Pubblicati in 24 ore · Ultima sincronizzazione · «⋯», righe a due livelli sul telefono; «Chi ci lavora» come elenco con ruolo; «Togli dal cliente» chiede conferma; «Sostituisci profilo» e «Aggiungi profilo» in una finestra con i profili senza cliente.
- **Collegamenti:** in Impostazioni → Agenzia → Integrazioni, una voce per piattaforma (oggi Meta). Fatto nella tappa 4, Task 6c:
  - **Integrazioni** è un elenco di voci, una superficie per voce: icona, nome, una riga in `text-muted` («Pagine Facebook e profili Instagram · 1 collegamento») e a destra lo stato in una pillola. Lo stato dice prima dell'app («Da configurare», «Non funziona»), poi dei collegamenti («1 da ricollegare», in ambra), infine «Funziona».
  - **Integrazioni → Meta** (`/<agenzia>/impostazioni/integrazioni/meta`), dentro lo stesso guscio con la scheda Integrazioni attiva: in testa «← Integrazioni», il titolo «Meta» e «Aggiungi account» (Owner e Admin); poi «Da sistemare su Meta» in rosso, se c'è; «App Meta» (l'Owner la cambia, l'Admin la legge con «Solo l'Owner può cambiarle.»); «Collegamenti» con stato, «Sincronizza», «Ricollega» e «Sostituisci token»; «Profili», raggruppati come prima; in fondo la guida dell'app.
  - **Aggiungi account** sta in `…/integrazioni/meta/aggiungi`, con «← Torna a Meta». Dopo «Crea N clienti» si va a Clienti.
  - **Ricollega** dalla pagina del cliente apre Integrazioni → Meta con `?account=`: il collegamento di quel profilo si porta in vista, prende il fuoco e ha un bordo `brand`.
  - I vecchi indirizzi `/<agenzia>/account` e `/<agenzia>/account/aggiungi` rimandano lì (a Clienti chi non gestisce i collegamenti).
  - La prima configurazione, al passo 5, usa «Abbina ai clienti» e alla fine resta sulla pagina con «Configurazione completata».
- **Nomi neutri:** «Profili», «Collegamento». Nessun testo dice «Instagram e Facebook» o «Meta» dove potrebbero stare altre piattaforme.

### Navigazione su telefono

- Barra in basso: Oggi, Calendario, + (Nuovo post, al centro), Clienti, Tu. Dalla tappa 9 Calendario e + sono accesi (il «Presto» non c'è più); il + è un rettangolo arancio da 44 × 36 con gli angoli da 10 px; un Viewer non vede il + e la barra ha quattro voci. Il Piano editoriale sta nel menu «Tu».
- «Tu» mostra la foto della persona e apre dal basso il menu dell'utente: Utenti (per chi li gestisce), Impostazioni, Registro attività (per chi lo vede), Privacy, «Cambia agenzia», tema, «Esci». In alto non c'è più la foto.
- In alto a destra la campanella delle notifiche (Matteo, 14/11). Dalla tappa 8 (Task 6) apre il centro notifiche: un foglio dal basso con le ultime 8 e «Tutte le notifiche»; un punto arancio quando c'è qualcosa da leggere.
- Fatto nella tappa 4, Task 6b: voci da 60 px, icona da 20 px ed etichetta da 12 px; la voce attiva in grassetto e `text`, le altre `text-muted`. (Fino alla tappa 9 Calendario e + erano a metà opacità con «Presto»: superato.) «Tu» ha la foto da 24 px. Il nome per lo screen reader è «Tu, menu di <nome>». La barra si nasconde quando la tastiera riduce la pagina sotto i tre quarti. In un'agenzia sospesa non c'è la barra: «Tu» sta in alto al posto della campanella.
- Menu dell'agenzia su computer: Home, Clienti, Utenti (per chi li gestisce). Il menu dell'utente su computer resta com'era (Impostazioni, Registro, Privacy…); Utenti è nella barra laterale.
- Schermate in `schermate/tappa-4-menu-telefono/` nella cartella del progetto.

Le schermate di ogni pagina, chiare e scure, da computer e da telefono, vanno nella cartella del progetto prima della fusione. La tela in `design/feedway-ui.pen` è allineata al codice della 0.11.0 (18/11): chi cambia una pagina aggiorna anche la sua tavola.

## Email transazionali (26 ottobre 2026)

Tela: pagine «E0 · Email transazionali · componenti» e «E1–E5 · Email transazionali» in `design/feedway-ui.pen`; tavole in `design/tavole/email/`. Componenti Pencil: `Email · Intestazione`, `Email · Pulsante` (con la variante sicurezza), `Email · Riquadro`, `Email · Piè di pagina`, `Email · Modello`. Per ogni email la tela riporta oggetto, anteprima, quando parte, variabili, versione 600 px, versione 320 px e versione solo testo: i testi esatti sono lì.

| Email                                       | Oggetto                                                                                        | Pulsante                                    |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------- | ------------------------------------------- |
| E1 Invito, persona nuova                    | «[Agenzia] ti invita su Feedway», mittente «[Agenzia] tramite Feedway» (D-149 punto 6, 0.19.0) | Crea il tuo account (arancio)               |
| E2 Invito, account esistente                | come E1                                                                                        | Accedi per accettare (arancio)              |
| E3 Nuovo accesso o dispositivo              | «Nuovo accesso al tuo account Feedway»                                                         | Non sono stato io (rosso, blocca l'account) |
| E4 Reset della password                     | «Scegli una nuova password per Feedway»                                                        | Scegli una nuova password (arancio)         |
| E5 Conferma cambio email (nuovo indirizzo)  | «Conferma il nuovo indirizzo del tuo account Feedway»                                          | Conferma il nuovo indirizzo (arancio)       |
| E5b Avviso cambio email (vecchio indirizzo) | «È stato chiesto di cambiare l'email del tuo account Feedway»                                  | Non sono stato io (rosso)                   |

E5b è l'«avviso inviato anche al vecchio indirizzo»: parte insieme a E5, al momento della richiesta, e non ha un link di conferma, solo il blocco («Non sono stato io» annulla il cambio e blocca l'account).

### Struttura

- Fondo esterno `#FAF9F6`, una colonna centrata larga al massimo **600 px** (tabella con `width="100%"` e `max-width:600px`), fluida sotto i 600.
- Scheda: fondo `#FFFFFF`, bordo 1 px `#E3DFD7`, raggio 12 (Outlook lo ignora: va bene squadrato).
- Margini esterni: 32 sopra, 40 sotto (telefono 16 / 24, laterali 12).
- Margini interni (`email-pad`): **40 px** a 600, **20 px** sotto i 480 (media query; senza media query resta 40 anche a 320 e si legge).
- Intestazione: padding 32 / 8 (telefono 24 / 8). Logo PNG `design/feedway-ui-assets/feedway-logo-email@2x.png` (352×102, fondo bianco pieno) mostrato a **176×51**, `alt="Feedway"`, allineato a sinistra, nessun link.
- Contenuto: padding 24 sopra, 40 sotto (telefono 32); spazio verticale fra i blocchi **20 px**.
- Piè di pagina fuori dalla scheda, padding 24 sopra, **due righe** (revisione prima della 1.0): chi la manda («Feedway», o il piè dell'agenzia seguito da « · Inviato con Feedway») e poi, 8 px sotto, il motivo specifico dell'email seguito da «È un messaggio di servizio: lo inviamo solo quando serve al tuo account.». Le notifiche non hanno questa frase: il loro motivo dice già che sono attive. Nessun link, nessun pixel o parametro di tracciamento, nessuna disiscrizione (sono email di servizio).

### Testo

- Pila: titoli `Sora, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif` (Sora solo se il client ce l'ha; nessun font scaricato); corpo `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif`. Versione solo testo senza font.
- Titolo: **24/31 px**, peso 650 (in pratica 600–700 col ripiego), `#242321`; al telefono **22/29**.
- Paragrafo: **16/24**, `#242321`. Attacco in grassetto («Sei stato tu?», «Non l'hai chiesto tu?») su una riga sua, 16/24 peso 600.
- Nota e link in chiaro: **14/20**, `#5F5B55`; l'indirizzo del link in `#242321` sottolineato, con `word-break: break-all`.
- Piè di pagina: **13/20**, `#5F5B55`.

### Pulsante

- Link a blocco «bulletproof» (tabella con cella colorata più `<a>` con padding; VML per Outlook se serve), altezza **48 px**, padding orizzontale 28, raggio 8, testo **16 px peso 600**.
- Principale: fondo `#FF762E`, **senza bordo** (revisione prima della 1.0: il bordo carbone lo faceva sembrare premuto), testo `#242321` (5,89:1). Il colore di un'agenzia troppo chiaro per staccarsi dalla scheda bianca (contrasto sotto 1,5:1) ha un filo di 1 px `#E3DFD7`.
- Sicurezza («Non sono stato io»): fondo `#B5174B`, senza bordo, testo `#FFFFFF` (6,3:1; il rosso cremisi di D-25).
- A 600 px largo quanto il testo, a sinistra; sotto i 480 px a tutta larghezza.
- Sotto ogni pulsante, a 16 px: «Se il pulsante non funziona, copia questo indirizzo nel browser:» e l'URL completo in chiaro.

### Riquadri

- Scadenza e dettagli: fondo `#F3F1EC`, bordo 1 px `#E3DFD7`, raggio 8, padding 16 / 20, spazio 6. Titolo 15/21 peso 600, testo 15/22.
- Dettagli di accesso (E3): etichetta 13 px peso 600 `#5F5B55`, valore 16/23, coppie distanziate di 12.
- Avviso informativo (E5): fondo `#E7EFFA`, bordo 1 px `#1F5AA6`; il significato è nel titolo del riquadro, non nel colore.

### Contrasto e tema scuro dei client

Tutte le coppie superano AA: testo 15,7:1 su bianco, testo secondario 6,74:1 su bianco e 5,97:1 sui riquadri. Per reggere lo scurimento automatico: `<meta name="color-scheme" content="light">` e `supported-color-schemes`, colori sempre dichiarati sia per testo sia per fondo, logo con fondo bianco pieno (non trasparente), pulsante con fondo ed etichetta dichiarati, che resta leggibile anche se il client inverte il fondo. Nessuna informazione solo nelle immagini o nei fondi.

### Contenuto e dati

- Tempi: invito 72 h, reset 60 minuti (dal piano della tappa 2). Cambio email: **60 minuti**, fissato nel Task 25 (la tela diceva 24 h).
- Date scritte per esteso («giovedì 29 ottobre alle 19:20»). Inviti (E1, E2) nel fuso predefinito dell'installazione, finché le agenzie non avranno un fuso proprio; email di sicurezza (E3, E4, E5, E5b) nel fuso dell'utente, con ripiego su `Europe/Rome` come nel piano della tappa 2.
- E3: luogo approssimativo con la dicitura «stimato dalla rete: può essere impreciso»; se manca, la riga si omette. **Non è nel piano**: oggi ci sono solo IP abbreviato e `deviceLabel`. Una fonte GeoIP richiede una ADR; finché non c'è, la riga non compare.
- Ogni email è `multipart/alternative` con la versione solo testo della tela (titolo, paragrafi, «Etichetta del pulsante:» + URL, «--», piè di pagina).
- Anteprima (preheader) nascosta in testa al corpo HTML, testi nella scheda tecnica di ogni email.
- Domini, percorsi e nomi sulla tela (feedway.studioriva.it, `/sicurezza/blocca/…`, Studio Riva, Giulia Ferri) sono fittizi: valgono l'URL dell'installazione e i percorsi del piano (per esempio `PANEL_URL/sicurezza/non-sono-stato-io?t=<token>`).
- **Avviso al vecchio indirizzo (scelta di Matteo, 26 ottobre 2026):** E5b parte subito, insieme a E5, quando il cambio viene chiesto, così si può bloccarlo prima che avvenga. Il piano della tappa 2 (Task 25, `email_changed` inviato a cambio avvenuto) va aggiornato di conseguenza.

## Direzione Hallmark per l'hub (29 ottobre 2026)

Matteo: «mi piace, seguire le linee guida di Hallmark con più gerarchia di colore; non tutto arancione». Tavole in `design/feedway-ui.pen`, sezioni «Landing · più colore, giro 3» e «Direzione hub · giro 3» (fino al 18/11 erano in `design/feedway-ui-hallmark.pen`); esportazioni in `design/feedway-ui-hallmark-assets/app/` (app) e `hub/` (landing). Ancora da costruire nel codice.

**Tema.** Hallmark Coral adattato al marchio: carta e scrivania calde, cartoncino con una luce da sinistra e ombra a destra, scelte in una scanalatura, orari e numeri in colonna in Geist Mono. Restano Sora per i titoli e il corpo di sistema.

**Regole del colore**

| Colore               | Dove va                                                                                                                                                     | Dove non va                                                                                                          |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Arancio pieno        | Logo (una volta per schermata), azione principale, voce o giorno selezionato (segno sottile), conteggi delle cose nuove per te (barra laterale, campanella) | Sfondi di riquadri, filetti decorativi, icone delle liste, barre di avanzamento, testo sotto i 24 px su fondo chiaro |
| Pesca (`brand-soft`) | Voce attiva, riepilogo del giorno, avvisi «aspetta te» (approvazioni, richieste, shooting da accettare), fondo caldo di alcune sezioni della landing        | Al posto dell'arancio sulle azioni                                                                                   |
| Rosso                | Problema: pieno solo nel conteggio del riquadro, tenue nella riga e nell'etichetta                                                                          | Errori di forma da poco                                                                                              |
| Ambra                | In ritardo, da accertare, in scadenza, sotto il pacchetto                                                                                                   | Avvisi generici                                                                                                      |
| Blu                  | Programmato                                                                                                                                                 | Link o azioni                                                                                                        |
| Verde                | Fatto: confermato, approvato                                                                                                                                | Successi ovvi (nessun avviso di festa)                                                                               |
| Carbone              | Testo, icone, numeri grandi, barre di avanzamento in regola, pulsante ripetuto in testata della landing                                                     |                                                                                                                      |

Gli stati usano sempre colore, icona e testo, con fondo tenue. Per schermata: un solo grande blocco arancio (sulla landing è la scritta del footer; la sezione del portale passa a pesca). Logo arancio in testata, barra laterale e footer: scelta di Matteo, la guida del marchio preferirebbe il carbone sul chiaro.

## Caricamenti nell'angolo (18 novembre 2026; tappa 6, Task 5, D-21)

Matteo, 18/11: i caricamenti continuano mentre si gira nel pannello, con un riquadro in basso a destra come su Drive. `UploadsDock` (nel layout dell'agenzia) mostra i file di ogni cliente che nessuna pagina aperta sta già mostrando: la libreria e l'editor hanno il loro elenco, e lì il riquadro non c'è. Testata con «Caricamento di N file · 45%», «Riduci» e «Chiudi» (chiudere toglie i finiti e nasconde quelli in corso, che vanno avanti); per ogni file nome su due righe, riga di stato, barra, pausa o ripresa e annulla; il nome del cliente con «Apri la libreria». Sul telefono sta sopra la barra in basso, largo quanto lo schermo meno 8 px per lato; da computer è largo 384 px, a 16 px dagli angoli.

## Editor dei post (tappa 6, Task 2) · approvato

Disegno del 18 novembre 2026, **approvato da Matteo il 18 novembre 2026** (tutte le tavole, con le cinque risposte qui sotto e «Pubblica subito»): il Task 5 può partire. Tela `design/feedway-ui.pen`, sezione «Editor dei post · tappa 6 · approvata (18/11)», tavole `[Approvata · da costruire]` (a destra del pannello, x ≥ 8000); tavole esportate in `design/tavole/2026-11-18-editor/`; revisione in `design/reviews/2026-11-18-disegno-editor.md`. Esempio fittizio: Forno Luce, con @fornoluce, la Pagina Forno Luce e il profilo Forno Luce Bistrot (Pagina da ricollegare).

**Variabili D-63 sulla tela:** `page-pad` 32, `page-pad-tablet` 24, `page-pad-phone` 16, `page-top` 32 / `page-top-phone` 24, `gap-header` 24, `gap-section` 40 / `gap-section-phone` 32, `gap-block` 16 (nel codice `--spacing-stack`, D-98), `form-max` 640, `sp-10` 40. `content-max` non vale più per le pagine.

### Scelte adottate

- **Pagina dedicata** (`…/spazi/<cliente>/post/nuovo`), con «← Forno Luce» sopra il titolo. A 1440: editor 720 e anteprima 360 (40 tra le due); l'anteprima resta ferma mentre il modulo scorre. A 1280: editor 600 e anteprima 320; l'anteprima è sempre presente, non si nasconde (Matteo, 18/11).
- **Ordine dei blocchi:** cliente (solo da «Tutti i clienti»: finché manca, il resto è spento), Tipo, File, Copertina (solo reel), Testo, Dove pubblicare, Quando, Etichette e note, Riepilogo delle destinazioni. Ogni blocco ha un titolo Sora 18 e niente riquadro intorno, salvo le superfici che sono elenchi (profili, note, destinazioni).
- **Tipo:** quattro pulsanti alti 48 (Foto, Carosello, Reel, Storia); lo scelto ha fondo `brand-soft`, bordo `text` da 2 e la spunta; gli spenti sono a metà opacità con il motivo scritto sotto, sempre visibile (non solo al passaggio del mouse).
- **File:** miniature 128×160 (4:5) con il numero in alto a sinistra e la maniglia in alto a destra; il file con il focus mostra «Sposta prima», «Sposta dopo», «Togli» (pulsanti da 40; da 44 sul telefono, dove stanno sotto la fila, per il file scelto). A destra «Trascina qui», «Carica» e «Dalla libreria». Un file da ritagliare ha l'etichetta ambra «Da ritagliare». Nome su due righe al massimo.
- **Testo:** casella unica con una barra («Testo comune» e «Inserisci») e un piede con i contatori di ogni piattaforma. L'interruttore «Testo diverso per piattaforma» apre le schede Instagram e Facebook (solo quelle delle destinazioni scelte), ognuna con i suoi contatori e «Torna al testo comune». Con Storia la casella sparisce.
- **Dove pubblicare:** ricerca, «Gruppi» e «Seleziona tutti» in una riga; un cartoncino con un blocco per profilo (casella del profilo con lo stato «in parte», foto, nome, «2 di 2») e sotto gli account con la loro casella. Un account da ricollegare ha la casella spenta e il motivo in ambra sotto il nome.
- **Quando:** Giorno (scritto per esteso) e Ora, e sotto la frase «Esce venerdì 27 novembre alle 18:00. 18:00 è l'orario predefinito di Forno Luce.». Il fuso non si mostra quando è Roma, il predefinito (Matteo, 18/11); un altro fuso scelto nelle impostazioni dell'agenzia si scrive accanto all'ora («ora di New York»). «Prossima fascia libera» arriva con la tappa 9 (P1); «Pubblica subito» è nel punto qui sotto.
- **Pubblica subito** (Matteo, 18/11; tavole E1b, E1c, E3d e nota sulla tela): in cima al blocco «Quando» un selettore a scanalatura con due segmenti, «Pubblica subito» · «Programma».
  - Si parte sempre da «Programma», con giorno, ora e fuso sotto.
  - Con «Pubblica subito» giorno e ora spariscono e al loro posto c'è una riga: «Esce appena i file sono pronti: …, circa 2 min», oppure «Esce adesso» quando tutto è pronto. Il post aspetta da solo la fine della conversione, anche se si chiude la pagina. Il pulsante principale diventa «Pubblica su 3 account» e prima di partire chiede conferma: «Pubblicare adesso?», con le destinazioni e «Dopo non si può annullare: si può solo togliere dal profilo.».
  - È solo per chi può programmare (`post.publish`): un Editor non vede il selettore e ha solo «Salva bozza».
  - Nella 0.12 (tappa 6) il segmento «Pubblica subito» è spento con la pillola «Presto» (E1, E2, E3); si accende con la tappa 7.
- **Etichette e note:** etichette come pillole con il pallino del colore e la ×, «+ Etichetta»; note interne in un cartoncino con autore e ora, e una riga per scriverne una nuova.
- **Riepilogo delle destinazioni:** prima gli avvisi da scegliere (bordo ambra, soggetto, spiegazione dai messaggi di `rules`, scelte come radio grandi), poi i blocchi (bordo rosso, con il pulsante che porta dove si risolve), poi una riga per destinazione con cosa esce e lo stato (pallino più parola), infine le correzioni automatiche in una frase con «Mostra i dettagli».
- **Barra delle azioni** fissa in fondo, larga quanto la pagina: a sinistra lo stato del salvataggio («Salvataggio…», «Bozza salvata alle 18:04» con la nuvola verde, «Non salvata: riprova» in rosso con «Riprova»), poi cosa manca («Scegli cosa fare per 1 avviso», «Risolvi 1 blocco»), «Salva bozza» e «Programma su 3 account». Per un Editor c'è solo «Salva bozza» (principale), con un messaggio sopra il riepilogo. Un programmato ha «Salva modifiche» e il «⋯» con «Riporta in bozza» e, in fondo in rosso, «Annulla programmazione» (revisione 1/12); un annullato è in sola lettura con «Elimina post».
- **Telefono:** una colonna con margini 16 e sezioni a 32; in alto «←», titolo e cliente, e «Anteprima», che apre l'anteprima a tutta pagina con «← Modifica». La barra in basso del pannello lascia il posto alla barra delle azioni (stato e cosa manca sopra, «Salva bozza» e «Programma» sotto). Con la tastiera aperta la barra si toglie e torna quando la tastiera si chiude: sopra la tastiera di iOS si sovrapponeva alla barra di Safari e copriva i campi (prova 0.19.0, 2.2.4). Una bozza salvata ha il cestino in vista accanto ai pulsanti, non nel «⋯».
- **Anteprima:** sopra la cornice le schede (filtro a scanalatura, solo le pertinenti), il selettore dell'account e, per reel e storie, «Mostra le zone coperte». Niente telefono (Matteo, 18/11): un riquadro squadrato con bordo da 1 px e l'interfaccia della piattaforma, con i colori dell'app nel suo modo chiaro o scuro, come il tema del pannello (D-102.10: nel tema scuro era l'unico riquadro bianco); reel e storie sempre neri. Reel e storie stanno in un 9:16 esatto, mai più alto dello schermo sopra la barra delle azioni. Zone coperte in cremisi trasparente con «Coperto dall'interfaccia», misurate sul 9:16 e disegnate sotto i nomi e i pulsanti dell'app, che restano leggibili. «Sposta prima» e «Sposta dopo» del carosello stanno sotto il riquadro, fuori dall'interfaccia di Instagram. Sotto, «Anteprima approssimativa: Meta cambia spesso l'interfaccia». La copertina del reel si vede in 9:16 e nella griglia del profilo 3:4, con la nota di D-62.
- **Ritaglio (D-61):** finestra sopra l'editor, perché il riquadro chiede attenzione e il fuoco protetto. A sinistra la foto su fondo scuro con il riquadro (bordo bianco, terzi, quattro maniglie, anello di focus arancio) e il resto velato; a destra il risultato, i tasti (frecce 1%, Maiusc+frecce 10%, + e − per la misura) e una riga per il mouse; in fondo «Rimetti al centro», «Annulla», «Usa questo ritaglio». Sul telefono è a tutto schermo, scuro, con «Annulla», «Ritaglia · 4:5», «Usa» e l'aiuto per il tocco. Il video del reel non 9:16 ha solo le scelte «Così com'è», «Con le bande», «Ritagliato al centro».
- **Copertina del reel:** copertina 9:16 a sinistra; a destra la pellicola con il cursore, il tempo («4,2 s · fotogramma 126 di 540»), i tasti, «Carica copertina» e «Ripristina», e la regola «Solo immagini».
- **Tipo salvato (D-71, Matteo 18/11):** il tipo si salva con la bozza; riaprendo una bozza con dei file lo si ritrova com'era e l'editor non lo cambia più da solo; una bozza senza file riparte con il tipo da scegliere.
- **Viewer (D-72, Matteo 18/11):** l'elenco dei post e l'editor in sola lettura sono senza miniature, con l'icona del tipo al loro posto.
- **Scheda «Post» del cliente (superata nella tappa 9):** dalla tappa 9 è la vista Elenco della scheda «Calendario» del cliente (D-123.2, sezione «Calendario e pianificazione»); quanto segue descrive la scheda di prima. Al posto di «Calendario (Presto)». Filtro «Tutti 6 · Bozze 2 · Programmati 3 · Annullati 1» e ricerca; tabella Post (miniatura 40, inizio del testo come link, tipo ed etichette sotto) · Quando · Profili · Stato · Autore · «⋯». Sul telefono righe a due livelli con il pallino dello stato. «Nuovo post» acceso nella testata del cliente e + acceso nella barra del telefono.
- **Impostazioni dei contenuti:** nuova scheda del cliente con Orario predefinito, Etichette, Modelli (firma, hashtag, testo) e Gruppi di account, ognuno un elenco in stile unione con «Nuova…» a destra. Nell'editor «Inserisci» apre i modelli raggruppati per tipo; «Gruppi» dice quanti account spunta e quali salta.
- **Tema scuro:** l'editor e l'anteprima da telefono sono istanze delle tavole chiare con `mode: dark`.

### Domande per Matteo (tutte decise il 18/11)

Erano la voce D-73 di `docs/decisioni-aperte.md`, chiusa con l'approvazione.

1. **Nome del primo tipo:** deciso da Matteo il 18/11: «Foto» (specifica §11.2).
2. **Dove sta il riepilogo delle destinazioni:** deciso da Matteo il 18/11: in fondo al modulo, con «Scegli cosa fare per 1 avviso» nella barra che porta lì.
3. **A 1280 px:** deciso da Matteo il 18/11: modulo e anteprima affiancati, con l'anteprima a 320 e **sempre presente** (niente «Nascondi anteprima», niente alternanza); sul telefono due colonne non ci stanno e l'anteprima resta raggiungibile con il pulsante «Anteprima».
4. **Filtro della scheda «Post»:** deciso da Matteo il 18/11: «Tutti» in più, predefinito, poi Bozze · Programmati · Annullati.
5. **Dove stanno etichette, modelli, gruppi e orario predefinito:** deciso da Matteo il 18/11: nuova scheda del cliente «Impostazioni dei contenuti».

## Collaboratori su Instagram (27 novembre 2026; tappa 9, Task 15, D-125)

Niente tavola: è una riga nuova dell'editor fatta con i pezzi che c'erano (D-123 punto 1, tavole solo per le schermate grandi). Prima e dopo visti da Matteo il 27/11: approvato, con la riga spostata dopo «Quando» (D-125 chiusa).

- **Editor:** riga «Collaborazione» dopo «Quando» e prima delle etichette (Matteo, 27/11), con «2 di 3» come dettaglio. I nomi sono gettoni come le etichette (bordo `border-strong`, «@» in `text-muted`, × al passaggio del mouse o sempre sul telefono, area di tocco 44). Sotto, il campo come quello delle note interne, con «@» davanti e «Aggiungi» solo quando c'è qualcosa da aggiungere; Invio, spazio o virgola chiudono un nome; più nomi scritti insieme diventano un gettone ciascuno, in minuscolo e senza «@». Sotto ancora l'icona di Instagram e «La richiesta arriva solo su Instagram: su Facebook il post esce senza». Con 3 nomi il campo sparisce e il fuoco va sulla × dell'ultimo gettone. La riga non c'è per un cliente senza Instagram; con Storia il campo sparisce e i nomi già scritti restano con «Le storie non hanno collaboratori: questi inviti non partono».
- **Anteprima:** sopra il post di Instagram (feed e reel) «fornoluce e mulino» o «fornoluce e altri 2»; nel testo sotto resta il solo account.
- **Esito:** nella riga dell'account, sotto i link e le note, «Invitati in collaborazione» in `text-muted`, poi un nome per riga con lo stato a destra (pallino più parola: Da leggere neutro, In attesa blu, Accettato verde, Rifiutato rosso, Non partito ambra, Stato non noto neutro), poi «Aggiorna» (pulsante fantasma piccolo con l'icona) e «Letto oggi alle 12:01» nel fuso del post.

## Calendario e pianificazione (27 novembre 2026; tappa 9)

Niente tavole su Pencil: Matteo le ha tolte (D-123.1, chiusa il 27/11) e ha approvato le pagine dalle schermate (`schermate-*` in `handoff/tappa-9/` e `schermate/tappa-9-piano/` nella cartella del progetto). Le regole sotto vengono dal codice e da quelle schermate; i dettagli sono nei punti di D-123 e D-124 indicati.

### Calendario (D-123.2, 25, 27, 30)

- **Barra (rivista il 1/12, vedi «Revisione prima della 1.0»):** frecce, periodo (14 px semigrassetto), «Oggi», le viste «Mese · Settimana · Elenco» (più «Griglia» dentro un cliente), «Filtri» e «⋯» su una riga. Nel «⋯» ci sono Condividi, In blocco, Libreria ed Eliminati. Stati e «Mostra: Post · Piano · Entrambi» stanno in «Filtri». Non ci sono filtri rapidi. «● N con problema» compare solo quando c'è un problema. La ricerca c'è solo in Elenco. Sul telefono le righe sono due: il periodo, poi viste, «⋯» e l'icona di «Filtri».
- **Mese:** fino a quattro schede per giorno; quando non ci stanno, tre e «+N». Il numero del giorno e «+N» aprono il giorno intero (finestra, sul telefono foglio dal basso). Oggi ha il numero su fondo arancio (segno, `data-accent`). Sul telefono un giorno è il numero e un pallino per post nel colore dello stato, e la lista del giorno scelto sta sotto.
- **Settimana a colonne, non a ore:** sette colonne con le schede in ordine d'ora e la foto 4:5; sotto i 56 rem i giorni vanno uno sotto l'altro. Oggi ha un filetto arancio sotto il giorno.
- **Scheda:** icona del formato (`PostTypeIcon`, mai un pallino), ora e cliente in «Tutti i clienti», ora e testo dentro un cliente. Lo stato si scrive solo dove serve guardarlo: fondo e bordo rosso per ciò che non è uscito, bordo pieno e «Bozza» in grigio per una bozza con il giorno, i post usciti più chiari; «Programmato» non si ripete.
- **Elenco:** in cima «Bozze senza data» con «Seleziona» ed «Elimina le bozze vuote», poi i giorni sotto «Oggi», «Domani», «Questa settimana», «Più avanti» (e all'indietro), ogni giorno per ora, «Mostra altri» in fondo. La riga è quella di «In uscita»: ora (colonna da 3 rem), miniatura 40, testo con cliente ed etichette sotto, stato a destra, «⋯». «Bozze senza data» ed «Eliminati» non disegnano la colonna dell'ora (niente «—»).
- **«+»** su un giorno: in alto a destra del giorno nel mese, nella testa del giorno della settimana, nella finestra del giorno; al passaggio del mouse o col fuoco, sempre sugli schermi a tocco; mai sui giorni passati.
- **Spostare:** si trascina al computer su oggi o un giorno dopo (cambia il giorno, l'ora resta); «Sposta…» nel «⋯» per giorno e ora, da telefono e tastiera. La scheda va subito al posto nuovo, «Annulla» per 5 secondi; un rifiuto si scrive in rosso sopra il calendario.
- **«Libreria»:** colonna da 17 rem a destra del calendario, non una finestra, così i giorni restano visibili mentre si trascina un file su un giorno.

### Piano editoriale (D-123.23, 26)

- **Pagina:** voce sotto «Calendario» (sul telefono nel menu «Tu»), con il cliente del contesto; da «Tutti i clienti» la finestra «Per quale cliente?» (la stessa di «Nuovo post», dal 1/12). Barra con frecce, mese, «Oggi» (solo fuori dal mese di oggi) e il conteggio «9 contenuti · 4 preparati». Al computer il mese a griglia, sul telefono l'elenco dei giorni.
- **Scheda nei suoi stati, sempre tratteggiata finché non è preparata:** «Da preparare» bordo `border-strong`; «Meno di 36 ore» bordo e riga in `warning`; «In ritardo» bordo `danger` su `danger-soft`; «Preparato» bordo pieno su `surface-sunken` con la riga in `success`. Icona del tipo, titolo, «Reel · 18:00» o «18:00 · In ritardo». La scheda apre il suo menu («Modifica», «Sposta…», «Prepara questo contenuto» o «Apri il post», «Togli dal piano»).
- **Modulo breve:** finestra al centro (sul telefono foglio dal basso) con tipo, titolo, giorno, ora e nota; Invio salva e la finestra resta aperta per il contenuto dopo.
- **Riga «Dal piano» nell'editor:** prima riga dell'editor di un post nato da «Prepara»: icona del tipo, titolo, cosa chiedeva il piano, «Apri nel piano» e la nota in evidenza; dice senza bloccare se il post esce in un altro giorno o con un altro tipo.

### Fasce orarie (D-123.20)

- Nelle «Impostazioni dei contenuti» del cliente, sotto l'orario abituale: una riga per giorno della settimana con gli orari come chip (× per togliere), «Aggiungi» che apre l'ora scritta (`TimeField`, dal 1/12) e «Copia il lunedì su mar–ven». Senza fasce il gruppo è una riga sola, «Nessuna fascia · Aggiungi una fascia». Ogni cambio si salva subito, senza «Salva». Nell'editor «Prossima fascia libera» c'è solo se il cliente ne ha una.

### In blocco (D-123.28, 29, 31)

- **Pagina a sé** come l'editor (`…/post/in-blocco`), senza barra laterale: in alto «←», il titolo e «Programma N post», l'unico arancio. Prima del primo file l'area «Un file, un post» per trascinare, con «Scegli i file» e «Da un foglio».
- **Tabella:** una riga per post con miniatura, tipo, testo, account (uno o un gruppo salvato), giorno e ora; sopra la casella per scegliere tutte le righe, «Unisci in un carosello», «Distribuisci sulle fasce libere», «Account per tutte», «Da un foglio» e «⋯». Una riga stretta (telefono, finestra piccola) mette i campi uno sotto l'altro (container query). Il problema di una riga si dice sulla riga; «Programma» spento porta alla prima riga da sistemare.
- **Riepilogo:** mentre il server crea i post, quanti sono fatti; poi «18 programmati, 2 da sistemare» con l'esito di ogni riga e «Annulla» per 2 minuti, poi «Riprendi la tabella». «Annulla» toglie tutti i post non toccati, programmati compresi (decisione di Matteo, 27/11).
- **«Duplica»:** dal «⋯» di un post, una finestra con fino a 31 date (la prima il giorno dopo all'ora del post), «Duplica come bozze» e «Duplica e programma»; l'esito è lo stesso riepilogo.

### Griglia di Instagram (D-123.32, 33)

- Quarta vista del calendario del cliente (`?vista=griglia`). La barra ha le viste e il «⋯» (con «In blocco»), come le altre viste (revisione 1/12). Un account alla volta: il nome, o una tendina con più Instagram.
- Tre colonne 3:4, larghe al più 38 rem: in alto i programmati, il più lontano per primo, con giorno e ora su una sfumatura scura in basso; sotto gli ultimi usciti. Carosello, reel e video hanno il segno nell'angolo. Una foto che non arriva lascia il posto con un segno; se gli usciti non si leggono una riga dice perché, con «Riprova».
- Lo scambio di due programmati si fa trascinando (computer) o con «Scambia con…» dal «⋯», sempre con una conferma che dice dove va ciascuno, poi «Annulla» per 5 secondi.

### Bozze ed Eliminati (D-124)

- **«Elimina»** nel «⋯» di una bozza manda subito negli «Eliminati», senza domanda, con «Bozza eliminata · Annulla» in basso. «Seleziona» nelle «Bozze» mette una casella davanti a ogni riga ed «Elimina (n)»; sul telefono si comincia anche con una pressione lunga sulla riga.
- **Bozza dimenticata:** 7 giorni prima la riga dice «Va negli Eliminati tra N giorni» con l'orologio, in `warning`, al posto dello stato sul telefono.
- **«Eliminati»:** nel «⋯» della barra, in ogni vista; apre l'Elenco degli eliminati (`?eliminati=1`). Mostra solo gli eliminati, senza frecce, periodo né «Oggi», perché non dipendono dai giorni; sotto il titolo «Si cancellano da soli dopo 30 giorni.», su ogni riga «Si cancella tra N giorni» in `text-muted`; «Seleziona» e «Svuota» a destra del titolo. Nel «⋯» «Ripristina» ed «Elimina per sempre»; «Elimina per sempre» e «Svuota» chiedono conferma.
- **Editor di un post eliminato:** in sola lettura con la riga «Questa bozza è negli Eliminati» e «Ripristina».
- **«Bozze dimenticate»** nelle «Impostazioni dei contenuti»: dopo quanti giorni una bozza non toccata va negli Eliminati (30, 60, 90 o «Mai»).
