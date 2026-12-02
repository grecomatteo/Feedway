# Accessibilità

Feedway punta a WCAG 2.2 livello AA su tutte le schermate (RNF-07). Questa pagina dice cosa è verificato, come, e cosa non lo è. Aggiornata con il Task 10 della tappa 11 (2/12/2026).

## Cosa è verificato e come

Tutto con le prove automatiche E2E (Playwright), che girano in CI su quattro progetti: computer e telefono, tema chiaro e scuro.

| Cosa | Criteri WCAG | Prova |
|---|---|---|
| axe su **ogni pagina** di `apps/web/app/pages`, con l'agenzia di esempio delle tavole (Studio Riva), a 1440 e 390 px, chiaro e scuro, più le viste Settimana, Elenco e Griglia del calendario. Una pagina nuova senza voce nell'elenco fa fallire la prova. | regole axe con i tag `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` | `apps/web/tests/e2e/a11y-pages.spec.ts` |
| Ordine dei titoli, un `h1` per pagina, nessun titolo vuoto | 1.3.1, 2.4.6 | stessa prova (regole axe `heading-order`, `page-has-heading-one`, `empty-heading`) |
| Il nome di un pulsante parte dal testo che si vede | 2.5.3 | stessa prova (regola axe `label-content-name-mismatch`) |
| Niente scorrimento orizzontale a 320 px sul telefono e al 200% sul computer (640×400) su ogni pagina; una tabella o una striscia può scorrere solo dentro la sua scatola | 1.4.4, 1.4.10 | stessa prova |
| Con la sola tastiera si arriva all'azione principale di Oggi, Clienti, editor e Libreria; ogni fermata è sullo schermo e mostra il focus | 2.1.1, 2.4.7 | `keyboard-zoom.spec.ts` |
| Menu, finestre e fogli tengono il focus dentro di sé e, chiusi con Esc, lo ridanno al pulsante che li ha aperti (menu «⋯» di una cartella, «Nuovo cliente», il giorno del calendario) | 2.1.2, 2.4.3 | `keyboard-zoom.spec.ts` |
| «Vai ai post» nel calendario: un pulsante che compare con il focus e porta al primo post, senza passare per i giorni | 2.4.1 | `keyboard-zoom.spec.ts` |
| Il focus non finisce sotto le barre fisse (barra in alto e in basso del telefono, barra dell'editor e di «In blocco»), andando avanti e indietro con Tab | 2.4.11 | `keyboard-zoom.spec.ts` (Oggi, editor, In blocco, Calendario, Utenti) |
| Bersagli di almeno 24 px | 2.5.8 | regola axe `target-size` su ogni pagina |
| Contrasto del testo, in chiaro e in scuro | 1.4.3, 1.4.11 | regole axe su ogni pagina; token in `packages/ui` |
| Un pulsante che aspetta una scelta resta raggiungibile (`aria-disabled`) e dice cosa manca | 4.1.2, 3.3.1 | prove delle singole pagine (per esempio `share.spec.ts`, «Carica nella libreria») |
| Movimento ridotto: con `prefers-reduced-motion` animazioni e transizioni si fermano (CSS in `app/assets/main.css`), il cambio di tema non fa il cerchio, gli scorrimenti chiesti dal codice non sono animati | 2.3.3 | lettura del codice |

### Trascinare non è l'unico modo (2.5.7)

Ogni azione che si fa trascinando ha un'alternativa con un clic o con la tastiera:

| Dove | Trascinando | Senza trascinare | Prova |
|---|---|---|---|
| Calendario | un post su un altro giorno | «⋯» → «Sposta…» (giorno e ora) | `calendar-move.spec.ts` |
| Piano | un contenuto su un altro giorno | menu della scheda → «Sposta…» | `plan.spec.ts` |
| Griglia | un post programmato al posto di un altro | «Scambia con…» | `calendar-grid.spec.ts` |
| Libreria | un file o una cartella su una cartella | «⋯» → «Sposta in…» / «Sposta…» | `library.spec.ts` |
| Libreria nel calendario | un file su un giorno | «Usa in un post» | `calendar-new-post.spec.ts` |

### Controlli fatti a mano

Questi axe non li vede; li ho controllati nel codice e nelle prove:

- **Caselle delle notifiche:** sono in gruppi con un nome (una famiglia per riga, `role="group"` con `aria-label`; i canali del riepilogo in un `fieldset` con `legend`).
- **Pulsanti spenti:** gli 11 punti della revisione prima della 1.0 usano `aria-disabled` e dicono cosa manca; l'ultimo, «Carica nella libreria» in «Condividi verso Feedway», è stato portato con il Task 10. `disabled` resta solo mentre un'azione è in corso (salvataggio, invio) o dove l'azione non è permessa al ruolo.
- **Miniature:** le immagini delle miniature hanno `alt=""` perché il nome del file o il titolo del post è scritto accanto o è il nome del link; un'immagine senza testo vicino non c'è.
- **Il menu «⋯» della cartella** (l'unico errore di axe nella revisione prima della 1.0): il menu tiene il focus dentro di sé finché è aperto, quindi gli elementi nascosti dietro non si raggiungono con Tab. axe lo segnala lo stesso quando legge la pagina con il menu aperto; la prova della tastiera dimostra che non è un problema reale.

## Cosa non è verificato

- **Lettori di schermo veri.** Nessuna prova con VoiceOver o NVDA (scelta 11 del piano della tappa 11, Matteo, 1/12). Le prove automatiche e della tastiera coprono gran parte di ciò che serve a chi li usa (nomi, ruoli, ordine, focus), non il modo in cui un lettore annuncia davvero le pagine.
- **Zoom del solo testo** (200% di testo senza zoom della pagina, 1.4.4) e **spaziatura del testo** (1.4.12): non provati a parte.
- **Telefono con tastiera esterna:** le prove della tastiera girano sul computer; sul telefono c'è solo la prova del focus sotto le barre.
- **Pagine fuori dal pannello:** la landing (`apps/site`) e la pagina pubblica del link del cliente hanno le loro prove axe (`share-page.spec.ts`), non quelle di questa tabella.
- **Le email** non passano per axe.

## Come si aggiunge una pagina

Una pagina nuova in `apps/web/app/pages` va in `PAGES` dentro `a11y-pages.spec.ts`, con chi la apre e il suo indirizzo, oppure con `skip` e il motivo (per esempio una pagina che rimanda soltanto a un'altra). Senza, la prima prova del file fallisce.
