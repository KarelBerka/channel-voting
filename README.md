# ChannelsDB 2DProts Curator

Čistě statická webová aplikace (bez Python serveru, bez build kroku) pro vizuální kuraci tunelů, pórů a artefaktů nad **celým ChannelsDB 2.0** (všech **85 344 struktur** — 55 243 PDB + 30 101 AlphaFill) s živým ukládáním do **Google Slides** (1 slide na tunel s 2DProts PNG obrázkem, popiskem a příznaky) i **Google Sheets** (strukturovaná tabulka všech 39 sloupců pro filtrování a ML trénink).

## Soubory
- [`index.html`](index.html) — samotná statická aplikace (stačí otevřít přímo v Chrome/Edge nebo nahrát na GitHub Pages).
- [`google_apps_script/Code.gs`](google_apps_script/Code.gs) — Google Apps Script webhook, který zapisuje a aktualizuje záznamy současně v Google Slides i Google Sheets.
- [`sync_to_gslides.py`](sync_to_gslides.py) — volitelný dávkový skript pro synchronizaci exportovaného JSONu přes Antigravity `gslides` plugin.

## Jak aplikace funguje nad celým ChannelsDB 2.0
1. **Živý katalog (`/api/content`):** načte všech 85 344 záznamů z `channelsdb2.biodata.ceitec.cz`, umožňuje filtrovat dle kategorií (`ReviewedChannels`, `TransmembranePores`, `CSATunnels`, `CofactorTunnels`, `ProcognateTunnels`, `AlphaFill`), vyhledávat podle PDB / UniProt ID nebo generovat náhodné fronty po 25 strukturách.
2. **Synchronizovaná 2DProts + 3D Mol\* vizualizace přímo v prohlížeči:**
   - **2DProts (levý panel):** pro PDB struktury Cα souřadnice z PDBe ModelServer + sekundární struktury z PDBe API a u membránových proteinů Kabschova 3D registrace podle **OPM** (`±z_half`); pro rozpustné proteiny 3D PCA orientace. Pro AlphaFill struktury AlphaFold v6 mmCIF (pLDDT + `_struct_conf`) a TMDET transformace z **TmAlphaFold XML**.
   - **3D Mol\* (pravý panel, přepínač `2D + 3D | 2DProts | 3D Mol*`):** nativní interaktivní 3D zobrazení struktury (cartoon + ligandy/kofaktory), hladké 3D trubicové sítě vybraného i kontextových tunelů v přesných souřadnicích ChannelsDB, zlatě zvýrazněná lemující rezidua, značky origin/bottleneck/výstup a poloprůhledné 3D membránové disky (EC/IC). Do Google Slides lze ukládat buď samotný 2DProts, samotný 3D Mol\*, nebo složený obrázek **2DProts + 3D Mol\***.
3. **Kurace a příznaky:** pro každý tunel uloží verdikt (`✓ Skutečný`, `? Nejistý`, `✕ Artefakt`), název tunelu, podrobný popisek, 7 biologických a 7 artefaktových příznaků + 19 geometrických a fyzikálně-chemických rysů.

## 2minutové napojení na Google Slides & Google Sheets
Předpřipravená cílová prezentace v Google Slides:
`https://docs.google.com/presentation/d/19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA/edit`

1. Otevřete [script.google.com](https://script.google.com) a vytvořte **Nový projekt**.
2. Vložte celý obsah [`google_apps_script/Code.gs`](google_apps_script/Code.gs) (ID výše uvedené prezentace je již předvyplněné; Google Sheets tabulka se vytvoří automaticky při prvním spuštění, nebo doplňte vlastní `SPREADSHEET_ID`).
3. Klikněte **Nasadit → Nové nasazení → Webová aplikace**:
   - *Spustit jako:* **Já**
   - *Kdo má přístup:* **Kdokoli**
4. Schvalte oprávnění pro Google Slides a Google Sheets a zkopírujte vygenerovanou URL (končí na `/exec`).
5. Otevřete [`index.html`](index.html), klikněte na **⚙ Google Slides & Sheets**, vložte URL a potvrďte tlačítkem **🔌 Otestovat připojení**.

Opakované uložení téhož tunelu (`record_key`) nezdvojuje slidy ani řádky — **aktualizuje na místě** původní slide (podle značky `[CDB_KEY:...]` v poznámkách prezentujícího) i odpovídající řádek v Google Sheets.

## Publikace na web (např. GitHub Pages)
Protože aplikace nemá žádný backend ani externí build, stačí nahrát samotný soubor `index.html` do libovolného repozitáře s GitHub Pages (nebo na statický hosting).

Po zapnutí GitHub Pages v nastavení tohoto repozitáře z větve `main` (složka `/ (root)`) poběží aplikace na `https://karelberka.github.io/channel-voting/`.
