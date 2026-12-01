/**
 * ChannelsDB 2DProts Curator — Google Apps Script Webhook (Slides + Sheets)
 * =========================================================================
 * Accepts POST requests (Content-Type: text/plain;charset=utf-8) from the
 * purely static ChannelsDB 2DProts Curator web app and saves each tunnel
 * curation record simultaneously to:
 *   1) Google Slides (visual slide with 2DProts/Mol* PNG, label, verdict,
 *      flags, physicochemical properties, and ChannelsDB link;
 *      repeated saves of the same tunnel update the original slide in place).
 *   2) Google Sheets (structured table, 1 row = 1 tunnel, for filtering
 *      and ML filter training; repeated saves update the existing row).
 *
 * Quick deployment (~2 minutes):
 *   1. Open https://script.google.com -> "New project".
 *   2. Paste this entire file into Code.gs and save (Ctrl+S).
 *   3. (Optional) set SECRET_TOKEN to protect write access.
 *   4. Click "Deploy" -> "New deployment" -> type "Web app":
 *        - Execute as: Me (your Google account)
 *        - Who has access: Anyone
 *   5. Authorize permissions for Google Slides and Google Sheets.
 *   6. Copy the resulting URL (ending in /exec) and paste it into the
 *      ChannelsDB Curator app under "Google Slides & Sheets" settings.
 */

const CONFIG = {
  // Preconfigured presentation created via Antigravity (keep or replace with your own ID):
  SLIDES_ID: "19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA",

  // Leave empty "" to automatically create a new spreadsheet in Google Drive on first save,
  // or paste the ID of your existing Google Sheets spreadsheet:
  SPREADSHEET_ID: "",

  // Sheet tab name in Google Sheets:
  SHEET_NAME: "ChannelsDB_Curation",

  // Optional secret token (must match the "Optional Webhook token" field in the app; "" = disabled):
  SECRET_TOKEN: "",
};

const SHEET_HEADERS = [
  "record_key",
  "updated_at",
  "curator",
  "source_db",
  "entry_id",
  "uniprot_id",
  "gene",
  "protein_title",
  "channel_group",
  "channel_id",
  "channel_type",
  "existing_cdb_name",
  "verdict",
  "label_num",
  "tunnel_label",
  "description",
  "flags",
  "is_membrane",
  "z_half_A",
  "exit_class",
  "length_A",
  "min_radius_A",
  "min_free_radius_A",
  "max_radius_A",
  "bottleneck_ratio",
  "straightness",
  "hydropathy",
  "hydrophobicity",
  "polarity",
  "charge",
  "mutability",
  "mean_lining_plddt",
  "n_lining_residues",
  "n_lining_sses",
  "n_lining_tm_sses",
  "lining_sses",
  "phi_deg",
  "channelsdb_url",
  "slide_url",
];

function jsonOut_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  let ssId = (CONFIG.SPREADSHEET_ID || "").trim() || props.getProperty("AUTO_SPREADSHEET_ID") || "";
  let ss = null;
  if (ssId) {
    try {
      ss = SpreadsheetApp.openById(ssId);
    } catch (err) {
      ss = null;
    }
  }
  if (!ss) {
    ss = SpreadsheetApp.create("ChannelsDB 2DProts — Tunnel Curation Table");
    ssId = ss.getId();
    props.setProperty("AUTO_SPREADSHEET_ID", ssId);
  }

  let sheet = ss.getSheetByName(CONFIG.SHEET_NAME);
  if (!sheet) {
    const first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0 && first.getName() === "Sheet1") {
      first.setName(CONFIG.SHEET_NAME);
      sheet = first;
    } else {
      sheet = ss.insertSheet(CONFIG.SHEET_NAME);
    }
  }

  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, SHEET_HEADERS.length).setValues([SHEET_HEADERS]);
    const hdr = sheet.getRange(1, 1, 1, SHEET_HEADERS.length);
    hdr.setFontWeight("bold");
    hdr.setBackground("#0F172A");
    hdr.setFontColor("#F8FAFC");
    sheet.setFrozenRows(1);
    sheet.setFrozenColumns(5);
  }
  return { ss, sheet, url: ss.getUrl(), id: ssId };
}

function getOrCreatePresentation_() {
  const props = PropertiesService.getScriptProperties();
  let presId = (CONFIG.SLIDES_ID || "").trim() || props.getProperty("AUTO_SLIDES_ID") || "";
  let pres = null;
  if (presId) {
    try {
      pres = SlidesApp.openById(presId);
    } catch (err) {
      pres = null;
    }
  }
  if (!pres) {
    pres = SlidesApp.create("ChannelsDB 2DProts — Tunnel & Artifact Curation");
    presId = pres.getId();
    props.setProperty("AUTO_SLIDES_ID", presId);
  }
  return { pres, id: presId, url: pres.getUrl() };
}

function verdictMeta_(verdict) {
  switch (verdict) {
    case "true_tunnel":
      return { label: "✓ TRUE TUNNEL", bg: "#059669", fg: "#FFFFFF", rowBg: "#ECFDF5" };
    case "uncertain":
      return { label: "? UNCERTAIN / VERIFY", bg: "#D97706", fg: "#FFFFFF", rowBg: "#FFFBEB" };
    case "artifact":
      return { label: "✕ ARTIFACT", bg: "#DC2626", fg: "#FFFFFF", rowBg: "#FEF2F2" };
    default:
      return { label: "• NOTE", bg: "#475569", fg: "#FFFFFF", rowBg: "#F8FAFC" };
  }
}

function upsertSlide_(pres, payload) {
  const keyMarker = "[CDB_KEY:" + payload.record_key + "]";
  const slides = pres.getSlides();
  let targetSlide = null;

  for (let i = 0; i < slides.length; i++) {
    const notesText = slides[i].getNotesPage().getSpeakerNotesShape().getText().asString();
    if (notesText.indexOf(keyMarker) !== -1) {
      targetSlide = slides[i];
      break;
    }
  }

  const updatedExisting = Boolean(targetSlide);
  if (targetSlide) {
    // Remove elements only on this existing curation slide and redraw current data
    const elems = targetSlide.getPageElements();
    for (let i = 0; i < elems.length; i++) {
      elems[i].remove();
    }
  } else {
    targetSlide = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
  }

  const vm = verdictMeta_(payload.verdict);
  targetSlide.getBackground().setSolidFill("#F8FAFC");

  // Top header bar (720 x 405 pt is standard 16:9 slide)
  const topBar = targetSlide.insertShape(SlidesApp.ShapeType.RECTANGLE, 0, 0, 720, 48);
  topBar.getFill().setSolidFill("#0F172A");
  topBar.getBorder().setTransparent();

  const accentLine = targetSlide.insertShape(SlidesApp.ShapeType.RECTANGLE, 0, 48, 720, 3);
  accentLine.getFill().setSolidFill(vm.bg);
  accentLine.getBorder().setTransparent();

  // Header title
  const headerTitle =
    String(payload.entry_id || "").toUpperCase() +
    (payload.gene ? " (" + payload.gene + ")" : "") +
    "  ·  " + (payload.channel_group || "") + " #" + (payload.channel_id || "");
  const titleBox = targetSlide.insertTextBox(headerTitle, 18, 6, 515, 22);
  titleBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(13).setBold(true).setForegroundColor("#F8FAFC");

  const subTitle = (payload.protein_title || "").slice(0, 95) + (payload.uniprot_id ? "  [" + payload.uniprot_id + "]" : "");
  const subBox = targetSlide.insertTextBox(subTitle, 18, 27, 515, 16);
  subBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8.5).setForegroundColor("#CBD5E1");

  // Verdict badge (top right)
  const badge = targetSlide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, 542, 10, 162, 28);
  badge.getFill().setSolidFill(vm.bg);
  badge.getBorder().setTransparent();
  badge.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
  badge.getText().setText(vm.label);
  badge.getText().getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
  badge.getText().getTextStyle().setFontFamily("Roboto").setFontSize(10).setBold(true).setForegroundColor(vm.fg);

  // Left panel: 2DProts / Mol* PNG image (rendered from <svg>/<canvas> in browser)
  const imgFrame = targetSlide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, 16, 62, 422, 286);
  imgFrame.getFill().setSolidFill("#FFFFFF");
  imgFrame.getBorder().getLineFill().setSolidFill("#CBD5E1");
  imgFrame.getBorder().setWeight(1);

  if (payload.image_png_base64) {
    try {
      const b64 = String(payload.image_png_base64).replace(/^data:image\/\w+;base64,/, "");
      const blob = Utilities.newBlob(Utilities.base64Decode(b64), "image/png", payload.record_key + ".png");
      targetSlide.insertImage(blob, 20, 66, 414, 278);
    } catch (imgErr) {
      const errBox = targetSlide.insertTextBox("Failed to decode preview PNG: " + imgErr, 28, 180, 390, 40);
      errBox.getText().getTextStyle().setFontSize(10).setForegroundColor("#DC2626");
    }
  }

  // Top-right panel: Curation tunnel label & flags
  const descCard = targetSlide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, 450, 62, 254, 174);
  descCard.getFill().setSolidFill("#FFFFFF");
  descCard.getBorder().getLineFill().setSolidFill("#CBD5E1");
  descCard.getBorder().setWeight(1);

  const labelHeading = targetSlide.insertTextBox("TUNNEL DESCRIPTION & FLAGS", 460, 69, 234, 16);
  labelHeading.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8.5).setBold(true).setForegroundColor("#0284C7");

  const tunnelNameText = payload.tunnel_label || payload.existing_cdb_name || "(untitled)";
  const tNameBox = targetSlide.insertTextBox(tunnelNameText, 460, 86, 234, 24);
  tNameBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(12).setBold(true).setForegroundColor("#0F172A");

  const descText = payload.description || "No description provided.";
  const dBox = targetSlide.insertTextBox(descText.slice(0, 340), 460, 111, 234, 72);
  dBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(9.5).setForegroundColor("#334155");

  const flagsArr = Array.isArray(payload.flags) ? payload.flags : String(payload.flags || "").split(";").filter(Boolean);
  const flagsLine = "Flags: " + (flagsArr.length ? flagsArr.join(" · ") : "none");
  const flBox = targetSlide.insertTextBox(flagsLine, 460, 186, 234, 44);
  flBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8.5).setBold(true).setForegroundColor("#475569");

  // Bottom-right panel: Geometry & physicochemical properties
  const propCard = targetSlide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, 450, 244, 254, 104);
  propCard.getFill().setSolidFill("#F1F5F9");
  propCard.getBorder().getLineFill().setSolidFill("#CBD5E1");
  propCard.getBorder().setWeight(1);

  const propHeading = targetSlide.insertTextBox("TUNNEL FEATURES & GEOMETRY", 460, 250, 234, 15);
  propHeading.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8).setBold(true).setForegroundColor("#475569");

  const propLines = [
    "Length: " + payload.length_A + " Å   |   Bottleneck: " + payload.min_radius_A + " Å (free " + payload.min_free_radius_A + " Å)",
    "Max R: " + payload.max_radius_A + " Å   |   Straightness: " + payload.straightness + "   |   BN ratio: " + payload.bottleneck_ratio,
    "Hydropathy: " + payload.hydropathy + "   |   Charge: " + payload.charge + "   |   Polarity: " + payload.polarity,
    "Membrane: " + (payload.is_membrane ? "Yes (±" + payload.z_half_A + " Å, " + payload.exit_class + ")" : "Soluble / no OPM"),
    "Lining SSEs: " + (payload.lining_sses || "—") + "  (" + payload.n_lining_residues + " residues)",
  ].join("\n");
  const pBox = targetSlide.insertTextBox(propLines, 460, 266, 234, 78);
  pBox.getText().getTextStyle().setFontFamily("Roboto Mono").setFontSize(7.5).setForegroundColor("#1E293B");

  // Footer with ChannelsDB 2.0 link and curator name
  const footerLeft = targetSlide.insertTextBox(
    "ChannelsDB 2.0: " + (payload.channelsdb_url || ""),
    16, 360, 440, 24
  );
  footerLeft.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8.5).setForegroundColor("#0284C7");
  if (payload.channelsdb_url) {
    footerLeft.getText().getTextStyle().setLinkUrl(payload.channelsdb_url);
  }

  const footerRight = targetSlide.insertTextBox(
    "Curator: " + (payload.curator || "not specified") + "  ·  " + (payload.updated_at || new Date().toISOString()).slice(0, 19).replace("T", " ") + " UTC",
    460, 360, 244, 24
  );
  footerRight.getText().getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.END);
  footerRight.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8).setForegroundColor("#64748B");

  // Speaker notes (also serves as machine-readable key for update-in-place)
  const speakerNotes = [
    keyMarker,
    "Entry: " + payload.entry_id + " (" + payload.source_db + ") | Channel: " + payload.channel_group + " #" + payload.channel_id,
    "Verdict: " + payload.verdict + " | Label: " + (payload.tunnel_label || ""),
    "Flags: " + flagsArr.join(", "),
    "Description: " + (payload.description || ""),
    "ChannelsDB URL: " + (payload.channelsdb_url || ""),
  ].join("\n");
  targetSlide.getNotesPage().getSpeakerNotesShape().getText().setText(speakerNotes);

  const slideId = targetSlide.getObjectId();
  return {
    slide_id: slideId,
    slide_url: "https://docs.google.com/presentation/d/" + pres.getId() + "/edit#slide=id." + slideId,
    updated_existing: updatedExisting,
  };
}

function upsertSheetRow_(sheet, payload, slideUrl) {
  const flagsStr = Array.isArray(payload.flags) ? payload.flags.join(";") : String(payload.flags || "");
  const verdictToNum = { true_tunnel: 1, artifact: 0, uncertain: -1 };
  const rowObj = {
    record_key: payload.record_key || "",
    updated_at: payload.updated_at || new Date().toISOString(),
    curator: payload.curator || "",
    source_db: payload.source_db || "",
    entry_id: payload.entry_id || "",
    uniprot_id: payload.uniprot_id || "",
    gene: payload.gene || "",
    protein_title: payload.protein_title || "",
    channel_group: payload.channel_group || "",
    channel_id: payload.channel_id || "",
    channel_type: payload.channel_type || "",
    existing_cdb_name: payload.existing_cdb_name || "",
    verdict: payload.verdict || "",
    label_num: payload.verdict in verdictToNum ? verdictToNum[payload.verdict] : "",
    tunnel_label: payload.tunnel_label || "",
    description: payload.description || "",
    flags: flagsStr,
    is_membrane: payload.is_membrane ? 1 : 0,
    z_half_A: payload.z_half_A ?? "",
    exit_class: payload.exit_class || "",
    length_A: payload.length_A ?? "",
    min_radius_A: payload.min_radius_A ?? "",
    min_free_radius_A: payload.min_free_radius_A ?? "",
    max_radius_A: payload.max_radius_A ?? "",
    bottleneck_ratio: payload.bottleneck_ratio ?? "",
    straightness: payload.straightness ?? "",
    hydropathy: payload.hydropathy ?? "",
    hydrophobicity: payload.hydrophobicity ?? "",
    polarity: payload.polarity ?? "",
    charge: payload.charge ?? "",
    mutability: payload.mutability ?? "",
    mean_lining_plddt: payload.mean_lining_plddt ?? "",
    n_lining_residues: payload.n_lining_residues ?? "",
    n_lining_sses: payload.n_lining_sses ?? "",
    n_lining_tm_sses: payload.n_lining_tm_sses ?? "",
    lining_sses: payload.lining_sses || "",
    phi_deg: payload.phi_deg ?? "",
    channelsdb_url: payload.channelsdb_url || "",
    slide_url: slideUrl || "",
  };
  const rowVals = SHEET_HEADERS.map(function (h) { return rowObj[h]; });

  // Find existing row by record_key in column A
  const lastRow = sheet.getLastRow();
  let targetRow = -1;
  if (lastRow >= 2) {
    const keys = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === String(rowObj.record_key)) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) {
    targetRow = lastRow + 1;
  }

  const range = sheet.getRange(targetRow, 1, 1, SHEET_HEADERS.length);
  range.setValues([rowVals]);
  const vm = verdictMeta_(payload.verdict);
  const verdictCol = SHEET_HEADERS.indexOf("verdict") + 1;
  sheet.getRange(targetRow, verdictCol).setBackground(vm.bg).setFontColor(vm.fg).setFontWeight("bold");
  return { row: targetRow };
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (CONFIG.SECRET_TOKEN && params.token !== CONFIG.SECRET_TOKEN) {
      return jsonOut_({ ok: false, error: "Invalid webhook token" });
    }
    const action = params.action || "status";
    const presInfo = getOrCreatePresentation_();
    const ssInfo = getOrCreateSpreadsheet_();

    if (action === "list") {
      const sheet = ssInfo.sheet;
      const lastRow = sheet.getLastRow();
      const records = [];
      if (lastRow >= 2) {
        const vals = sheet.getRange(2, 1, lastRow - 1, SHEET_HEADERS.length).getValues();
        for (let i = 0; i < vals.length; i++) {
          const obj = {};
          for (let j = 0; j < SHEET_HEADERS.length; j++) {
            obj[SHEET_HEADERS[j]] = vals[i][j];
          }
          if (obj.record_key) records.push(obj);
        }
      }
      return jsonOut_({
        ok: true,
        slides_url: presInfo.url,
        spreadsheet_url: ssInfo.url,
        count: records.length,
        records: records,
      });
    }

    return jsonOut_({
      ok: true,
      service: "ChannelsDB 2DProts Curator Webhook",
      slides_id: presInfo.id,
      slides_url: presInfo.url,
      spreadsheet_id: ssInfo.id,
      spreadsheet_url: ssInfo.url,
      rows: Math.max(0, ssInfo.sheet.getLastRow() - 1),
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const body = JSON.parse(raw);
    if (CONFIG.SECRET_TOKEN && body.token !== CONFIG.SECRET_TOKEN) {
      return jsonOut_({ ok: false, error: "Invalid webhook token" });
    }

    const targets = body.targets || { slides: true, sheets: true };
    const items = Array.isArray(body.records) ? body.records : [body];

    const presInfo = targets.slides !== false ? getOrCreatePresentation_() : null;
    const ssInfo = targets.sheets !== false ? getOrCreateSpreadsheet_() : null;

    const results = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.record_key) continue;
      let slideRes = { slide_url: "" };
      if (presInfo) {
        slideRes = upsertSlide_(presInfo.pres, item);
      }
      let sheetRes = { row: null };
      if (ssInfo) {
        sheetRes = upsertSheetRow_(ssInfo.sheet, item, slideRes.slide_url);
      }
      results.push({
        record_key: item.record_key,
        slide_url: slideRes.slide_url,
        sheet_row: sheetRes.row,
      });
    }

    return jsonOut_({
      ok: true,
      saved: results.length,
      slides_url: presInfo ? presInfo.url : "",
      spreadsheet_url: ssInfo ? ssInfo.url : "",
      results: results,
    });
  } catch (err) {
    return jsonOut_({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
