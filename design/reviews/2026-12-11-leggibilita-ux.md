# Leggibilità e UX di tutte le pagine (11/12/2026, dopo la 0.20.0)

Revisione chiesta da Matteo dopo i problemi trovati sul telefono nella prova della 0.19.0 (testi tagliati, barre sovrapposte). Riferimento di stile: nuova tela e `DESIGN.md`.

## Come è fatta

- App vera (build di produzione) con l'agenzia di esempio delle tavole (Studio Riva), orologio fermo a giovedì 19/11/2026 10:00.
- 44 pagine e viste a **360, 390** (telefono, tocco), **768** (tablet verticale), **1024** e **1280** (computer), pagina intera e prima schermata.
- Per ogni pagina e misura, oltre a guardare le schermate, uno script misura: scorrimento di lato, testi sotto 12,5 px, campi sotto 16 px al telefono (zoom di Safari), bersagli di tocco sotto 40 px, testi tagliati con «…».
- Cosa **non** copre: iPhone vero (WebKit), tastiera aperta, lettori di schermo. Le misure sono di Chromium con il tocco emulato.

Schermate prima/dopo: `/mnt/project-files/design-revisione/2026-12-11-leggibilita-ux/`.

## Cosa va bene

- **Nessun campo sotto 16 px al telefono**: Safari non fa più lo zoom toccando un campo (regola in `main.css`).
- **Nessuno scorrimento di lato** a 360, 390, 1024 e 1280 su nessuna pagina.
- Contrasto e struttura già coperti da axe su ogni pagina (`a11y-pages.spec.ts`).
- Gusci coerenti: barra in alto, barra in basso, pagina «Impostazioni» con il menu delle schede, editor a tutta pagina.

## Corretto in questa PR

| # | Dove | Problema | Correzione |
|---|---|---|---|
| 1 | Oggi (telefono) | Titoli dei post tagliati a ~25 lettere, problema in «Da sistemare» tagliato («nessun post in pro…»), dettaglio delle bozze tagliato | Titoli fino a 2 righe; dettaglio del problema e delle bozze a capo |
| 2 | Calendario, Elenco (telefono) | Titoli tagliati a ~15 lettere («Il pranzo del giov…») | Titoli fino a 2 righe |
| 3 | Schede del cliente (telefono) | La scheda aperta in «Altro» diventava «Cont…», «Statis…», «Perso…» | Schede a 14 px e margini da 6 px (4 px sotto i 380): il nome si legge intero a 360 |
| 4 | Clienti (telefono) | «Da ricollegare» tagliava «Prossimo: oggi…» | Al telefono lo stato va sotto il nome; al computer non cambia |
| 5 | Impostazioni → Meta | Il problema del collegamento era tagliato proprio dove dice cosa fare («il token non vale più (revocato o…») | Quando c'è un problema o un'attesa, la riga va a capo |
| 6 | Tutte le pagine (tocco) | Caselle e radio da 16 px, interruttori da 36×20, pulsanti piccoli da 30 px: difficili da prendere col dito (es. Notifiche, Agenti, Impostazioni, editor «Dove») | Area di tocco invisibile di 44 px (`::after`) solo sugli schermi a tocco: l'aspetto non cambia |
| 7 | Barra in basso | Etichette a 11 px, `DESIGN.md` dice 12 | 12 px |
| 8 | In blocco (telefono) | «Trascina qui fino a 50 file» dove non si può trascinare | Sugli schermi a tocco: «Scegli fino a 50 file: ognuno diventa un post.» |
| 9 | Editor, Note interne (post nuovo) | Segnaposto tagliato («…quando la bozza è salv») | «Disponibili dopo il primo salvataggio» |
| 10 | Cliente → Persone | «Cosa può fare ogni ruolo» con il triangolino del browser | Freccia › come le altre guide che si aprono, riga da 44 px |

## Decisioni

### Tablet da 768 a 1023 px · deciso (opzione A) e fatto

Dai 768 px compariva la colonna a sinistra da 240 px e al contenuto restavano 528 px: in Utenti le righe uscivano dalla scheda di 205 px, in Statistiche la tabella usciva di 237 px con le intestazioni sovrapposte, in Libreria un file per riga e «Carica» fuori dalla pagina, la testata del cliente tagliata.

| Opzione | Pro | Contro |
|---|---|---|
| **A. Guscio del telefono fino a 1024 (scelta da Matteo, 11/12)** | Una sola regola, già provata; contenuto a tutta larghezza; niente correzioni pagina per pagina che tornano a rompersi | Su iPad in verticale niente colonna a sinistra: si naviga dalla barra in basso |
| B. Colonna di sole icone (64 px) | Resta l'aspetto da computer | 700 px restano pochi: nella prova la tabella di Utenti usciva ancora; un componente nuovo |
| C. Correggere pagina per pagina | Nessun cambio al guscio | Ogni pagina nuova rischia lo stesso problema |

Fatto: `--breakpoint-md: 64rem`, le media query di `main.css` e le domande `matchMedia` a 64rem. Dopo: nessuno scorrimento di lato su 44 pagine a 768 e 1024 (schermata `14-tablet-A-fatto.png`). Le prove dell'editor e di Meta che giravano a 768 e 800 «da computer» ora girano a 1024, il computer più stretto.

### Proposte minori (non fatte, chiedono un sì)

| Dove | Problema | Proposta | Pro / contro |
|---|---|---|---|
| Libreria (telefono, 3 colonne) | «Nel post di oggi, 18:00» tagliato: l'ora si perde | Didascalia corta «● oggi, 18:00» (il resto nel nome per lo screen reader) | Pro: l'informazione utile resta. Contro: «Nel post» si capisce dal pallino solo dopo averlo visto una volta. In alternativa 2 colonne: si legge tutto, ma la metà dei file per schermata |
| Statistiche, scelta del profilo (telefono) | La striscia scorre di lato senza segno (si vede «F Fo» tagliato) | Sfumatura ai bordi come le schede del cliente (`v-scroll-edges`) | Pro: segue la regola «non scorrono mai di lato senza un segno». Contro: nessuno |
| Notifiche (persona in 2 agenzie) | Lista vuota dice «Nessuna notifica con questi filtri» anche senza filtri scelti | Contare «questa agenzia» come filtro solo se la persona l'ha cambiato | Pro: frase vera. Contro: nessuno |
| Impostazioni → Generali (telefono) | Pagina molto lunga: 4 «Salva», l'anteprima del marchio occupa una schermata | Anteprima del marchio chiusa sotto «› Anteprima» | Pro: la pagina si dimezza. Contro: l'anteprima non si vede mentre si sceglie il colore |

## Cosa resta non verificato

- iPhone vero (Safari/WebKit) per l'area di tocco e le 2 righe dei titoli: provato solo con Chromium e il tocco emulato.
- Tastiera aperta nell'editor: già nelle correzioni della 0.20.0 (area E), non rivista qui.
