"""
Dávková synchronizace exportovaných kurátorských záznamů z ChannelsDB 2DProts Curator
(`channelsdb_curation_labels.json` nebo `.jsonl`) do Google Slides pomocí `gslides` CLI
(přes Antigravity plugin) — volitelná alternativa k živému Google Apps Script webhooku.

Použití (v Antigravity prostředí, kde je `gslides` na PATH):
    python sync_to_gslides.py --input channelsdb_curation_labels.json \
        --presentation-id 19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA
"""

from __future__ import annotations

import argparse
import json
import subprocess
import tempfile
from pathlib import Path
from typing import Any, Dict, List

DEFAULT_PRESENTATION_ID = "19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA"

VERDICT_META = {
    "true_tunnel": ("✓ SKUTEČNÝ TUNEL", "#059669"),
    "uncertain": ("? NEJISTÝ / OVĚŘIT", "#D97706"),
    "artifact": ("✕ ARTEFAKT", "#DC2626"),
}


def load_records(path: Path) -> List[Dict[str, Any]]:
    text = path.read_text(encoding="utf-8").strip()
    if not text:
        return []
    if text.startswith("{"):
        obj = json.loads(text)
        return obj.get("records", [])
    if text.startswith("["):
        return json.loads(text)
    return [json.loads(line) for line in text.splitlines() if line.strip()]


def build_batch_ops(records: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    ops: List[Dict[str, Any]] = []
    for idx, rec in enumerate(records, 1):
        sid = f"CDB_SLIDE_{idx}"
        verdict = rec.get("verdict", "")
        v_label, v_bg = VERDICT_META.get(verdict, ("• POZNÁMKA", "#475569"))
        entry_id = str(rec.get("entry_id", "")).upper()
        gene = rec.get("gene", "")
        unp = rec.get("uniprot_id") or ""
        gene_part = f" ({gene})" if gene else ""
        unp_part = f" [{unp}]" if unp else ""
        header = f"{entry_id}{gene_part}  ·  {rec.get('channel_group', '')} #{rec.get('channel_id', '')}"
        sub = f"{str(rec.get('protein_title', ''))[:90]}{unp_part}"
        flags = rec.get("flags", [])
        if isinstance(flags, str):
            flags = [f for f in flags.split(";") if f]
        t_label = rec.get("tunnel_label") or rec.get("existing_cdb_name") or "(bez vlastního názvu)"
        desc = rec.get("description") or "Bez textového popisku."
        mem_txt = (
            f"Ano (±{rec.get('z_half_A', '')} Å, {rec.get('exit_class', '')})"
            if rec.get("is_membrane")
            else "Rozpustný / PCA"
        )
        props_txt = "\n".join([
            f"Délka: {rec.get('length_A', '')} Å   |   Bottleneck: {rec.get('min_radius_A', '')} Å (free {rec.get('min_free_radius_A', '')} Å)",
            f"Max R: {rec.get('max_radius_A', '')} Å   |   Straightness: {rec.get('straightness', '')}   |   BN ratio: {rec.get('bottleneck_ratio', '')}",
            f"Hydropathy: {rec.get('hydropathy', '')}   |   Charge: {rec.get('charge', '')}   |   Polarity: {rec.get('polarity', '')}",
            f"Membrána: {mem_txt}",
            f"Lemující SSE: {rec.get('lining_sses', '—')} ({rec.get('n_lining_residues', 0)} reziduí)",
        ])
        notes = "\n".join([
            f"[CDB_KEY:{rec.get('record_key', '')}]",
            f"Entry: {entry_id} | Channel: {rec.get('channel_group', '')} #{rec.get('channel_id', '')}",
            f"Verdict: {verdict} | Label: {t_label}",
            f"Flags: {', '.join(flags)}",
            f"Description: {desc}",
            f"ChannelsDB URL: {rec.get('channelsdb_url', '')}",
        ])
        ops.extend([
            {"op": "add-slide", "layout": "BLANK", "id": sid},
            {"op": "set-background", "slide": sid, "color": "#F8FAFC"},
            {"op": "add-shape", "slide": sid, "shape_type": "RECTANGLE", "x": 0, "y": 0, "width": 720, "height": 48, "background_color": "#0F172A"},
            {"op": "add-shape", "slide": sid, "shape_type": "RECTANGLE", "x": 0, "y": 48, "width": 720, "height": 3, "background_color": v_bg},
            {"op": "add-textbox", "slide": sid, "text": header, "x": 18, "y": 6, "width": 515, "height": 22, "font_size": 13, "bold": True, "color": "#F8FAFC", "font_family": "Roboto"},
            {"op": "add-textbox", "slide": sid, "text": sub, "x": 18, "y": 27, "width": 515, "height": 16, "font_size": 8.5, "color": "#CBD5E1", "font_family": "Roboto"},
            {"op": "add-textbox", "slide": sid, "text": v_label, "x": 542, "y": 10, "width": 162, "height": 28, "font_size": 10, "bold": True, "color": "#FFFFFF", "background_color": v_bg, "alignment": "center", "content_alignment": "MIDDLE", "font_family": "Roboto"},
            {"op": "add-textbox", "slide": sid, "text": f"POPISEK TUNELU\n{t_label}\n\n{desc[:500]}\n\nPříznaky: {' · '.join(flags) if flags else 'žádné'}", "x": 24, "y": 66, "width": 396, "height": 274, "font_size": 11, "color": "#1E293B", "background_color": "#FFFFFF", "font_family": "Roboto", "line_spacing": 135},
            {"op": "add-textbox", "slide": sid, "text": f"RYSY A GEOMETRIE\n\n{props_txt}", "x": 436, "y": 66, "width": 260, "height": 274, "font_size": 9.5, "color": "#1E293B", "background_color": "#F1F5F9", "font_family": "Roboto Mono", "line_spacing": 140},
            {"op": "add-textbox", "slide": sid, "text": f"ChannelsDB 2.0: {rec.get('channelsdb_url', '')}", "x": 24, "y": 356, "width": 440, "height": 24, "font_size": 8.5, "color": "#0284C7", "font_family": "Roboto", "link": rec.get("channelsdb_url", "")},
            {"op": "add-textbox", "slide": sid, "text": f"Kurátor: {rec.get('curator') or 'neuvedeno'} · {str(rec.get('updated_at', ''))[:19]}", "x": 470, "y": 356, "width": 226, "height": 24, "font_size": 8, "color": "#64748B", "alignment": "right", "font_family": "Roboto"},
            {"op": "set-notes", "slide": sid, "text": notes},
        ])
    return ops


def main() -> None:
    parser = argparse.ArgumentParser(description="Sync exported ChannelsDB curation JSON/JSONL to Google Slides via gslides CLI.")
    parser.add_argument("--input", required=True, type=Path, help="Path to channelsdb_curation_labels.json or .jsonl")
    parser.add_argument("--presentation-id", default=DEFAULT_PRESENTATION_ID, help="Target Google Slides presentation ID")
    parser.add_argument("--dry-run", action="store_true", help="Only print batch JSON op count without calling gslides")
    args = parser.parse_args()

    records = load_records(args.input)
    if not records:
        print("No records found.")
        return
    ops = build_batch_ops(records)
    if args.dry_run:
        print(f"Dry run: {len(records)} records -> {len(ops)} gslides batch ops.")
        return

    with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False, encoding="utf-8") as tmp:
        json.dump(ops, tmp, ensure_ascii=False, indent=2)
        tmp_path = tmp.name

    cmd = ["gslides", "mutate", "batch", args.presentation_id, "-f", tmp_path, "--json"]
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise SystemExit(f"gslides failed: {res.stderr or res.stdout}")
    print(res.stdout)


if __name__ == "__main__":
    main()
