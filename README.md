# ChannelsDB 2DProts + Mol* Voting Curator

**Live Web App (GitHub Pages):** https://karelberka.github.io/channel-voting/ *(pre-connected to the **Channels Voting** Google Sheet — voters can submit votes immediately without any manual setup)*  
**Target Google Sheet (Channels Voting):** https://docs.google.com/spreadsheets/d/1f9pI9qDsGWbBLe2aUdv7vITprEfAkZsxuzgIv7TGXHE/edit?gid=0#gid=0

A purely static web application (no Python server, no build step) for multi-user visual voting and curation of tunnels, pores, and artifacts across **all of ChannelsDB 2.0** (**85,344 structures** — 55,243 PDB + 30,101 AlphaFill) with live synchronization to **Google Sheets** (tunnel vote tallies + individual vote log) and optionally **Google Slides**.

## Files
- [`index.html`](index.html) — the standalone static web application (hosted on GitHub Pages or opened directly in Chrome/Edge).
- [`google_apps_script/Code.gs`](google_apps_script/Code.gs) — Google Apps Script webhook bound to the **Channels Voting** Google Sheet (`1f9pI9qDsGWbBLe2aUdv7vITprEfAkZsxuzgIv7TGXHE`), maintaining both `Votes_Summary` and `Raw_Votes` (and optionally updating Google Slides).
- [`sync_to_gslides.py`](sync_to_gslides.py) — optional batch script to sync exported JSON/JSONL records to Google Slides via the Antigravity `gslides` plugin.

## Google Sheets Structure (`Channels Voting`)
1. **`Votes_Summary`** (1 row = 1 unique tunnel `record_key`):
   - `source` (`pdb` / `alphafill`), `protein_id`, `channel_group`, `channel_id`, `tunnel_name`
   - `votes_for`, `votes_uncertain`, `votes_against`, `total_votes`, `consensus`, `pct_for` — recomputed directly from `Raw_Votes` as locale-independent values (works across all Google Sheets locales)
   - `flags_summary`, `latest_comment`, `length_A`, `min_radius_A`, `channelsdb_url`, `last_updated`, `record_key`
2. **`Raw_Votes`** (1 row = 1 vote per `voter_id` and tunnel `vote_key`):
   - Each voter has a persistent anonymous browser ID (or their curator name if provided). Changing a vote updates that voter's existing row in place rather than double-counting, while votes from different users accumulate in `Votes_Summary`.

## 2-Minute Setup via Google Sheets (`Extensions → Apps Script`)
1. Open the **Channels Voting** spreadsheet:  
   `https://docs.google.com/spreadsheets/d/1f9pI9qDsGWbBLe2aUdv7vITprEfAkZsxuzgIv7TGXHE/edit?gid=0#gid=0`
2. Click **Extensions → Apps Script**, paste the contents of [`google_apps_script/Code.gs`](google_apps_script/Code.gs) into `Code.gs`, and save (`Ctrl+S`).
3. Click **Deploy → New deployment → Web app**:
   - *Execute as:* **Me**
   - *Who has access:* **Anyone**
   Grant permissions for Google Sheets (and Google Slides if enabled), then copy the Web App URL ending in `/exec`.
4. Open https://karelberka.github.io/channel-voting/, click **⚙ Google Slides & Sheets**, paste the `/exec` URL, and click **🔌 Test connection** (or open `https://karelberka.github.io/channel-voting/?webhook=YOUR_EXEC_URL`).

## GitHub Pages Publishing
Because the application has no backend or build step, GitHub Pages serves `index.html` directly from the `main` branch (`/ (root)`):
- **Live URL:** https://karelberka.github.io/channel-voting/
