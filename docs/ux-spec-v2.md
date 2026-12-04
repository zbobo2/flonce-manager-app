# Flonce Manager — UX spec v2 (look & layout only)

Scope: `app/app.js`, `app/app.css`, `app/index.html`, `sw.js` (cache list). Phone first (390 px). French UI.
Rule: no figure, list, alert or action is added or removed. Only place, grouping, order, wording, visuals change.

## 1. Typography
- **Inter** (variable, weights 400/500/600/700) for all text and numbers. Optional pair: **Fraunces 600** for the wordmark "Flonce", page titles and the lock screen only (taste call, see checklist P3).
- Self-host: `app/fonts/*.woff2` (latin subset), `@font-face` with `font-display: swap`, add to the `sw.js` precache. No Google CDN call (offline + privacy).
- `font-family: Inter, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; font-feature-settings: "tnum", "case";`

| Role | Size / line | Weight | Notes |
|---|---|---|---|
| Page title (h1) | 22 / 28 | 700 | letter-spacing -0.2px |
| Section title (h2) | 16 / 22 | 600 | |
| Sub-label (h3) | 12 / 16 | 600 | UPPERCASE, +0.04em, muted |
| Hero total (Comptes) | 32 / 36 | 700 | -0.5px |
| KPI value | 22 / 26 (20 in the 3-col Today tiles) | 700 | -0.3px |
| KPI label | 12 / 16 | 500 | muted |
| Body / row title | 15 / 21 | 400 / 500 | |
| Row meta | 13 / 18 | 400 | muted |
| Small | 12 / 16 | 400 | muted |
| Badge, count pill | 12 / 16 | 600 | |
| Button | 15 / 20 | 600 | |
| Nav label | 11 / 14 | 500 (600 active) | |

Number rules: `tabular-nums` on every numeric element (KPI, right-hand values, days, counts, tables, inputs). Unit "DH" at 60 % of the value size, weight 500, muted, separated by a thin no-break space (wrap in `<span class="u">`; `countUp` must then update only the number node). True minus "−". Deltas keep today's text ("+180 %", "+44 pt", "="), 12/600, colored; "vs avant" muted. Never truncate a number; text wraps instead.

## 2. Icons
One helper `ic(name, size)` returning inline SVG: viewBox 24, `fill:none; stroke:currentColor; stroke-width:1.75; stroke-linecap:round; stroke-linejoin:round`. Names below are Lucide names (ISC license: path data may be copied inline; no CDN). Sizes: nav 22, top bar 20, section title 18, row 20, inline 14–16. Icons take the text color; never multicolor.

| Place | Icon | Shape |
|---|---|---|
| Nav Accueil (was Aujourd'hui) | `house` | roof + box + door |
| Nav Argent | `wallet` | rounded rectangle with a flap and a dot |
| Nav Stock | `package` | cube with center seam |
| Nav Livraison | `truck` | cab + box + 2 wheels |
| Nav Réglages | `settings-2` (sliders) | 2 horizontal lines with knobs |
| Top bar client search | `user-search` | head and shoulders + small magnifier |
| Top bar refresh, pull-to-refresh, spinners | `refresh-cw` | 2 curved arrows (rotates when loading) |
| Top bar status ok / error | `check` 14 / `triangle-alert` 14 | before the time |
| Outbox banner; pending marker in rows | `clock` | circle + hands |
| Alert Hors-zone; Livraison section Hors-zone | `map-pin-off` | pin with a slash |
| Alert / section Colis bloqués | `timer` | stopwatch |
| Alert Attente stock | `package-search` | cube + magnifier |
| Alert Commandes > stock | `package-x` | cube + x |
| Alert / section Réclamations | `message-square-warning` | bubble with "!" |
| Alert / section Échanges | `repeat` | 2 arrows forming a loop |
| Alert / section sans coût; Coûts à confirmer | `receipt` (cost: `tag`) | price tag with a hole |
| Section Retours pas encore revenus | `undo-2` | arrow curving back left |
| Section LIVCASH a payé | `receipt` | ticket with zigzag bottom |
| Health ok / warn / bad | 8 px dot (ok dot keeps the pulse) | no icon |
| Chevron of tappable rows, `<summary>` | `chevron-right` 16 (`chevron-down` when open) | muted |
| Button Dépense / Revenu / Transfert | `plus` | |
| Button Réception / correction | `package-plus` | cube + plus |
| Stock search field | `search` inside the field, left | remove the emoji from the placeholder |
| Stock product back (was ✕ right) | `chevron-left` left of the title | |
| Stock grid "waiting" marker (was ⏳) | `clock` 10 + number | same in the legend line |
| Call button | `phone` | handset |
| Claim answer (was 💬) | `message-square` 14 | |
| Operations: Income / Expense / Transfer | `arrow-down-left` / `arrow-up-right` / `arrow-left-right` | in a 32 px round tile |
| Form close, outbox delete | `x` | |
| "Reçu" / sent mark | `check` | |
| Toasts ok / warning / offline | `check` / `triangle-alert` / `wifi-off` | leading, 16 |

Dropped, no replacement: icons in the titles "30 derniers jours", "Top produits", "Chercher un client", "Opération", "Stock" (form), the 👋 and ⚙️ of the welcome text, ℹ️. Emojis coming inside server labels (exchange steps, claim results, statuts: 🔄 ⏳ ✅ ↩) are stripped at display time only: `label.replace(/^[\p{Extended_Pictographic}️‍↩\s]+/u, '')`; the text stays.

## 3. Home ("Aujourd'hui") — order top to bottom
1. Top bar (see 5). 2. Error banner / outbox banner (unchanged logic, new banner style).
3. Page title "Aujourd'hui".
4. **Card "Aujourd'hui"** (no h2, the page title is enough): 3 columns x 2 rows of borderless tiles separated by hairlines: Nouvelles, Confirmées, À expédier / Envoyées, Livrées, CA livré. Sub "confirmées, pas envoyées" stays under À expédier (11 px, may wrap). Below, two sub-labels with their chips: "CONFIRMATION DU JOUR", "RECONFIRMATION" (same data as today).
5. **Card "À traiter"** (replaces health box + alert stack). Hidden when there is no alert and health is ok (then only the health line of 5c shows, as a slim line without card).
   a. If health is warn/bad: block "SYSTÈME" first: one line per non-ok item (8 px dot in its level color + full text, wraps, not tappable), then the ok items in muted. Same items, same texts as today.
   b. Alert rows, 52 px min, sorted bad then warn then info (today's order inside each level). Anatomy: icon 20 muted | title 15/500 + meta 13 muted | count pill (severity color, soft background) | chevron. Row background stays the card color; pressed = `--card2`.

   | Row title | Meta | Count | Severity | Tap goes to |
   |---|---|---|---|---|
   | Hors-zone | Appeler LIVCASH | `d.horsZoneCount` | bad | Livraison, section Hors-zone |
   | Colis bloqués | Plus de `{lateDays}` j | `d.stuckCount` | warn | Livraison, section Bloqués |
   | Attente stock | Reconfirmation | `att.count` | warn | Stock |
   | Commandes > stock | Variantes concernées | `short` | bad | Stock |
   | Réclamations LIVCASH | Pas encore contactées | `claims.notContacted` | warn | Livraison, section Réclamations |
   | Échanges ouverts | Depuis plus de `{exchanges.lateDays}` j | `exchanges.late` | warn | Livraison, section Échanges |
   | Produits livrés sans coût | Bénéfice faux | `pr.noCostCount` | info | scroll to `#nocost` (as today) |
   | (fallback) Livrées sans coût | Product Costs | `k.cur.noCost` | info | none: no chevron, not a button |

   Show max 5 rows; if more, a last row "Voir tout" / "Réduire" (accent text, chevron-down) expands inline (memory only). All `bad` rows are always inside the visible 5. Same conditions as today for showing each row. Tab targets are today's; scrolling to the section (ids `hz`, `stuck`, `exch`, `claims`) is the only addition.
   c. Health ok: footer line inside the card, hairline above: pulse dot + "Système OK · …" (full text, 12 muted, wraps).
6. Card "30 derniers jours" (legend, chart, readout, 30-day totals: unchanged).
7. Card "Chiffres": segmented Jour / 7 jours / Mois, date line, 10 KPI cards (2 columns), "Détails du bénéfice" (8 cards) with chevron, accent color instead of blue.
8. Card "Top produits" (rank circle, name, meta, CA + marge: unchanged). 9. Card "Livrés sans coût" with a count pill instead of "(n)".

## 4. Other screens
All screens: page title (h1) at the top of the content. Counts written "(n)" in section titles become a neutral count pill at the right of the title. "Aucun ✔" style empty states: muted text + `check` icon.
- **Argent**: h1, then the wide primary button "+ Dépense / Revenu / Transfert". Comptes: hero total (32) then account rows. Invoice and cost rows become two lines: line 1 = text (ref + amount / product, meta), line 2 = controls right-aligned (select grows to fill + "Reçu" button; input 88 px + "OK" button), min height 40. Pending = `clock` + muted. Dernières opérations: leading 32 px round tile with the type arrow (green income, red expense, neutral transfer), category, meta, amount right with sign and color as today.
- **Stock**: h1, wide primary "Réception / correction" with `package-plus`, 2 KPI cards, search field with inner icon. Restock rows: product 15/500, "taille · couleur" as meta line, waiting orders line in bad color with `clock`, quantity right as a count pill (bad if <= 0, warn otherwise). Product grid: title row with `chevron-left` back button on the left; cell colors unchanged; sticky first column.
- **Livraison**: h1, 4 KPI cards, each tappable to scroll to its section (En livraison -> Par statut, Hors-zone, Bloqués, Retours en attente). Section order unchanged. Section titles: icon 18 in the level color (bad for Hors-zone, warn for Bloqués, muted for the others) + title + count pill. Parcel row: line 1 = code chip (tappable, 13/600, `--chip` background, radius 8) + product size color (wraps); line 2 = meta "ville · statut"; right = days, 15/700, red by today's rule. Claims: answer on its own meta line with `message-square`.
- **Client**: search card (field 48 px + primary "Chercher"). Result card: name 18/700 + status badge (VIP good, Returning info, One-Time neutral, New neutral-muted), then a secondary button "Appeler 06…" with `phone` (replaces the blue link) and the city muted on the right; 6 cards unchanged. Orders (90 j): product bold + size/color, meta line, right = price and a status badge under it (same 3-color logic as today: good / bad / warn) with "· n j".
- **Réglages**: h1; cards Connexion, Sécurité, En attente, Envoyé, Démo in today's order. "Effacer les données de ce téléphone" alone on its row, text button in bad color, 16 px above it. Version line unchanged.
- **Forms**: header = title left ("Opération", "Stock") + text button "Annuler" with `x` right. Fields 48 px high, label 13 muted above, 12 px between fields. Errors: bad banner under the header. Save button sticky at the bottom of the screen (above the nav, 12 px margin). Quantity grid: inputs 44 px min, sticky first column.

## 5. Components & tokens
Spacing scale: 4, 8, 12, 16, 20, 24. Page padding 16; gap between cards 12; card padding 16; grid gap 8.

| Token | Light | Dark |
|---|---|---|
| existing `--bg --card --card2 --chip --ink --muted --line --acc --acc2 --good --bad --warn --info` + `*-bg` | unchanged | unchanged |
| `--acc-bg` (new) | #f4ebe2 | rgba(211,155,106,.16) |
| `--on-acc` (new, text on copper) | #ffffff | #1a1208 |
| `--neutral-bg` / `--neutral-ink` (new) | `--chip` / #4a525c | `--chip` / #c3c9d1 |
| card surface | no border, `--shadow` | 1 px `--line`, no shadow |

- **Card** (`section`): radius 16, padding 16. **Tile** (KPI card inside a section): `--card2`, radius 12, padding 12, no border; colored left bar (pos / neg / warnc) kept.
- **Section header**: [icon 18] title 16/600, right slot = count pill or action; 12 px below. Sub-label h3 as in the type scale, 16 px above, 8 below.
- **List row**: min height 52, padding 12 0, hairline `--line` between rows, none after the last. Left = optional icon 20 or 32 px tile; middle = title 15 + meta 13 muted; right = value 15/600 tabular, or pill, or chevron 16. Tappable rows always end with a chevron.
- **Badge** (status): height 22, radius 6, padding 0 8, 12/600, soft background + colored text. good = Delivered, Reçu, VIP; info = Sent, Programmé, À envoyer, Returning; warn = Pas de réponse, Injoignable, Reporté, Pending return, En attente, À confirmer; bad = Hors-zone, Refusé, Annulé, Retour, Cancelled; neutral = everything else. **Count pill**: same, radius 999, min-width 24, centered. **Chip** (label + count): height 28, radius 999, `--chip`, label 13, count 13/700.
- **Buttons** (all 44 px min touch height, radius 12): primary = light `--pri` gradient + white text; dark copper gradient + `--on-acc` text (today's white on copper is hard to read). Wide primary 48 px high, radius 14. Secondary = `--card` + 1 px `--line` + ink text. Text button = accent color, no background. Small OK / Reçu = 36 px high, radius 10, `--good` background, white (dark: #0e1a12) text. Danger = text button in `--bad`.
- **Fields**: 48 px, radius 12, 1 px `--line`, focus = 2 px `--acc` ring. **Segmented**: unchanged shape, 40 px high, active 600.
- **Banner** (error / outbox / form errors): radius 12, padding 10 12, 13/500, leading icon 16, soft background (warn or bad); outbox banner keeps its tap to Réglages and gets a chevron.
- **Top bar**: 52 px, dark gradient kept. Left: wordmark "Flonce" + copper dot + small "Manager". Right: status (icon 14 + time, 12 px), then two 40x40 icon buttons (radius 12, rgba(255,255,255,.10)). The screen title lives in the content (h1), not in the bar.
- **Bottom nav**: 5 tabs, 60 px + safe area, blur kept. Icon 22 over label 11. Active: icon and label in `--acc`, pill 52x30 behind the icon in `--acc-bg`, label 600. Inactive: `--muted`. First label "Accueil" (the page title stays "Aujourd'hui").
- Links and `<summary>`: accent color instead of `--info` blue; blue stays only for the chart revenue line and info badges.

## 6. Do not change
- Every figure, list, chip, alert condition, sort order, period logic, text of health items, "+ n autres" lines.
- All actions: Reçu (with confirm), OK cost, forms and their validation, outbox / retry, client lookup from codes, top product -> stock, PIN lock, demo mode, wipe.
- Dark mode following the phone; rise-in animation, count-up, growing bars, chart draw + tap/slide readout, sparklines, pull-to-refresh, skeleton, loadbar, vibration, reduced-motion handling.
- Palette (warm neutrals + copper), dark header gradient, color logic of statuses and of late days.
- No network font / icon CDN; nothing new stored on the phone.

## Implementation checklist (most visible first)
1. P1 Home: "À traiter" card (rows, count pills, health integrated, max 5 + "Voir tout"); remove `.alerts` / `.alert` / `.health` blocks.
2. P1 Icons: `ic()` helper + replace every emoji in `TABS`, top bar, titles, buttons, toasts, placeholders; strip emojis of server labels at display.
3. P1 Font: self-hosted Inter, type scale, tabular numbers, small "DH" unit (adapt `countUp`).
4. P2 Tokens: card surface (shadow light / border dark), radius 16 / 12, spacing 16, section header + count pill, bottom nav active state, top bar 52 px, h1 per screen.
5. P2 Buttons and fields: primary contrast in dark, 44 px targets, focus ring, accent instead of blue for links.
6. P2 Home "Aujourd'hui" card in 3 columns; badges on Client; two-line invoice / cost rows; operation tiles in Argent.
7. P3 Livraison: section icons, KPI cards and alert rows scrolling to sections; Stock back chevron and restock pills; sticky Save in forms.
8. P3 Optional: Fraunces for wordmark and page titles (show Fahd both versions before keeping).
9. Check: 390 px light + dark, longest values ("123 456 DH" in a 3-col tile), 7 alerts + health bad, zero alerts, offline (fonts from cache), reduced motion.
