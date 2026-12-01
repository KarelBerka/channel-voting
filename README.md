# ChannelsDB 2DProts + Mol* Curator

**Live Web App (GitHub Pages):** https://karelberka.github.io/channel-voting/

A purely static web application (no Python server, no build step) for visual curation of tunnels, pores, and artifacts across **all of ChannelsDB 2.0** (**85,344 structures** — 55,243 PDB + 30,101 AlphaFill) with live synchronization to **Google Slides** (one slide per tunnel with a 2DProts / Mol\* PNG image, label, and flags) and **Google Sheets** (a structured 39-column spreadsheet for filtering and ML training).

## Files
- [`index.html`](index.html) — the standalone static web application (open directly in Chrome/Edge or host on GitHub Pages).
- [`google_apps_script/Code.gs`](google_apps_script/Code.gs) — Google Apps Script webhook that writes and updates records simultaneously in Google Slides and Google Sheets.
- [`sync_to_gslides.py`](sync_to_gslides.py) — optional batch script to sync exported JSON/JSONL records via the Antigravity `gslides` plugin.

## How It Works Across ChannelsDB 2.0
1. **Live Catalog (`/api/content`):** Loads all 85,344 entries from `channelsdb2.biodata.ceitec.cz`, supports filtering by category (`ReviewedChannels`, `TransmembranePores`, `CSATunnels`, `CofactorTunnels`, `ProcognateTunnels`, `AlphaFill`), searching by PDB / UniProt ID, or generating random queues of 25 structures.
2. **Synchronized 2DProts + 3D Mol\* Visualization in the Browser:**
   - **2DProts (left pane):** For PDB structures, Cα coordinates from PDBe ModelServer + secondary structures from PDBe API, with 3D Kabsch alignment to **OPM** (`±z_half`) for membrane proteins or 3D PCA orientation for soluble proteins. For AlphaFill structures, AlphaFold mmCIF (pLDDT + `_struct_conf`) and TMDET transformations from **TmAlphaFold XML**.
   - **3D Mol\* (right pane, toggle `2D + 3D | 2DProts | 3D Mol*`):** Interactive 3D structure viewer (cartoon + ligands/cofactors), smooth 3D tubular meshes for the selected and context tunnels in exact ChannelsDB coordinates, gold-highlighted lining residues, origin/bottleneck/exit markers, and translucent 3D membrane discs (EC/IC). Google Slides export supports 2DProts only, 3D Mol\* only, or a composite **2DProts + 3D Mol\*** image.
3. **Curation & Flags:** For each tunnel, stores the verdict (`✓ True tunnel`, `? Uncertain`, `✕ Artifact`), tunnel label, detailed description, 7 biological flags, 7 artifact flags, and 19 geometric and physicochemical features.

## 2-Minute Setup for Google Slides & Google Sheets
Preconfigured target Google Slides presentation:
`https://docs.google.com/presentation/d/19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA/edit`

1. Open [script.google.com](https://script.google.com) and create a **New project**.
2. Paste the entire contents of [`google_apps_script/Code.gs`](google_apps_script/Code.gs) (the presentation ID above is already prefilled; a Google Sheets spreadsheet is created automatically on first run, or you can set your own `SPREADSHEET_ID`).
3. Click **Deploy → New deployment → Web app**:
   - *Execute as:* **Me**
   - *Who has access:* **Anyone**
4. Grant permissions for Google Slides and Google Sheets and copy the generated Web App URL (ending in `/exec`).
5. Open [`index.html`](index.html) (or https://karelberka.github.io/channel-voting/), click **⚙ Google Slides & Sheets**, paste the URL, and click **🔌 Test connection**.

Saving the same tunnel (`record_key`) again does not create duplicate slides or rows — it **updates in place** the original slide (matched via `[CDB_KEY:...]` in speaker notes) and the corresponding row in Google Sheets.

## GitHub Pages Publishing
Because the application has no backend or build step, GitHub Pages serves `index.html` directly from the `main` branch (`/ (root)`):
- **Live URL:** https://karelberka.github.io/channel-voting/
