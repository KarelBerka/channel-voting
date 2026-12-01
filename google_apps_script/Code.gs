/**
 * ChannelsDB 2DProts + Mol* Voting — Google Apps Script Webhook (Sheets + Slides)
 * ================================================================================
 * Accepts POST requests (Content-Type: text/plain;charset=utf-8) from the
 * ChannelsDB 2DProts + Mol* Curator web app and records multi-user tunnel votes
 * into the "Channels Voting" Google Sheets workbook:
 *   1) "Votes_Summary" sheet (1 row = 1 unique tunnel):
 *      source, protein_id, channel_group, channel_id, tunnel_name,
 *      votes_for, votes_uncertain, votes_against, total_votes, consensus, pct_for, ...
 *      Writes direct locale-independent vote counts recomputed from "Raw_Votes".
 *   2) "Raw_Votes" sheet (1 row = 1 vote per voter_id + tunnel):
 *      Changing a vote by the same user updates their existing row in place;
 *      votes from different users accumulate cleanly.
 *   3) Google Slides (optional, only when targets.slides === true).
 *
 * Deployment from your Google Sheet ("Channels Voting"):
 *   1. Open Extensions -> Apps Script in your Google Sheet.
 *   2. Paste this entire file into Code.gs and save (Ctrl+S).
 *   3. (Optional) Run `setupSheets` once to pre-initialize headers, or let the first vote create them.
 *   4. Click Deploy -> New deployment -> Web app:
 *        - Execute as: Me
 *        - Who has access: Anyone
 *   5. Authorize permissions and copy the Web App URL ending in `/exec`.
 */

const CONFIG = {
  // Target "Channels Voting" Google Spreadsheet:
  SPREADSHEET_ID: "1f9pI9qDsGWbBLe2aUdv7vITprEfAkZsxuzgIv7TGXHE",

  // Tab names inside the spreadsheet:
  SUMMARY_SHEET_NAME: "Votes_Summary",
  RAW_SHEET_NAME: "Raw_Votes",

  // Optional Google Slides presentation ID (used only when targets.slides === true):
  SLIDES_ID: "19K65Wr-mFFolgEY-wgXBVgtAiwtRtLboRYR7AevHKpA",

  // Optional secret token (must match "Optional Webhook token" in app settings; "" = disabled):
  SECRET_TOKEN: "",
};

const SUMMARY_HEADERS = [
  "source",
  "protein_id",
  "channel_group",
  "channel_id",
  "tunnel_name",
  "votes_for",
  "votes_uncertain",
  "votes_against",
  "total_votes",
  "consensus",
  "pct_for",
  "flags_summary",
  "latest_comment",
  "length_A",
  "min_radius_A",
  "channelsdb_url",
  "last_updated",
  "record_key",
];

const RAW_VOTE_HEADERS = [
  "vote_key",
  "record_key",
  "voter_id",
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

function styleHeaderRow_(sheet, headers, freezeCols) {
  if (sheet.getLastRow() > 0) return;
  sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  const hdr = sheet.getRange(1, 1, 1, headers.length);
  hdr.setFontWeight("bold");
  hdr.setBackground("#0F172A");
  hdr.setFontColor("#F8FAFC");
  sheet.setFrozenRows(1);
  if (freezeCols > 0) {
    sheet.setFrozenColumns(freezeCols);
  }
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
    ss = SpreadsheetApp.create("Channels Voting");
    ssId = ss.getId();
    props.setProperty("AUTO_SPREADSHEET_ID", ssId);
  }

  // 1) Summary sheet ("Votes_Summary"): reuse empty first tab regardless of locale name (Sheet1 / List 1 / etc.)
  let summarySheet = ss.getSheetByName(CONFIG.SUMMARY_SHEET_NAME);
  if (!summarySheet) {
    const first = ss.getSheets()[0];
    if (first && first.getLastRow() === 0) {
      first.setName(CONFIG.SUMMARY_SHEET_NAME);
      summarySheet = first;
    } else {
      summarySheet = ss.insertSheet(CONFIG.SUMMARY_SHEET_NAME, 0);
    }
  }
  if (summarySheet.getLastRow() === 0) {
    styleHeaderRow_(summarySheet, SUMMARY_HEADERS, 5);
    const forCol = SUMMARY_HEADERS.indexOf("votes_for") + 1;
    const uncCol = SUMMARY_HEADERS.indexOf("votes_uncertain") + 1;
    const agCol = SUMMARY_HEADERS.indexOf("votes_against") + 1;
    summarySheet.getRange(1, forCol).setBackground("#059669").setFontColor("#FFFFFF");
    summarySheet.getRange(1, uncCol).setBackground("#D97706").setFontColor("#FFFFFF");
    summarySheet.getRange(1, agCol).setBackground("#DC2626").setFontColor("#FFFFFF");
  }

  // 2) Raw individual votes sheet ("Raw_Votes")
  let rawSheet = ss.getSheetByName(CONFIG.RAW_SHEET_NAME);
  if (!rawSheet) {
    rawSheet = ss.insertSheet(CONFIG.RAW_SHEET_NAME);
  }
  if (rawSheet.getLastRow() === 0) {
    styleHeaderRow_(rawSheet, RAW_VOTE_HEADERS, 3);
  }

  return { ss, summarySheet, rawSheet, url: ss.getUrl(), id: ssId };
}

/**
 * Optional manual helper you can run once from the Apps Script editor
 * to pre-create and format Votes_Summary and Raw_Votes headers.
 */
function setupSheets() {
  const info = getOrCreateSpreadsheet_();
  Logger.log("Initialized spreadsheet: " + info.url);
  return info.url;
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
    const elems = targetSlide.getPageElements();
    for (let i = 0; i < elems.length; i++) {
      elems[i].remove();
    }
  } else {
    targetSlide = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
  }

  const vm = verdictMeta_(payload.verdict);
  targetSlide.getBackground().setSolidFill("#F8FAFC");

  const topBar = targetSlide.insertShape(SlidesApp.ShapeType.RECTANGLE, 0, 0, 720, 48);
  topBar.getFill().setSolidFill("#0F172A");
  topBar.getBorder().setTransparent();

  const accentLine = targetSlide.insertShape(SlidesApp.ShapeType.RECTANGLE, 0, 48, 720, 3);
  accentLine.getFill().setSolidFill(vm.bg);
  accentLine.getBorder().setTransparent();

  const headerTitle =
    String(payload.entry_id || "").toUpperCase() +
    (payload.gene ? " (" + payload.gene + ")" : "") +
    "  ·  " + (payload.channel_group || "") + " #" + (payload.channel_id || "");
  const titleBox = targetSlide.insertTextBox(headerTitle, 18, 6, 515, 22);
  titleBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(13).setBold(true).setForegroundColor("#F8FAFC");

  const subTitle = (payload.protein_title || "").slice(0, 95) + (payload.uniprot_id ? "  [" + payload.uniprot_id + "]" : "");
  const subBox = targetSlide.insertTextBox(subTitle, 18, 27, 515, 16);
  subBox.getText().getTextStyle().setFontFamily("Roboto").setFontSize(8.5).setForegroundColor("#CBD5E1");

  const badge = targetSlide.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, 542, 10, 162, 28);
  badge.getFill().setSolidFill(vm.bg);
  badge.getBorder().setTransparent();
  badge.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
  badge.getText().setText(vm.label);
  badge.getText().getParagraphStyle().setParagraphAlignment(SlidesApp.ParagraphAlignment.CENTER);
  badge.getText().getTextStyle().setFontFamily("Roboto").setFontSize(10).setBold(true).setForegroundColor(vm.fg);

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

function upsertRawVote_(rawSheet, payload, slideUrl) {
  const voterId = String(payload.voter_id || payload.curator_email || payload.curator || "anonymous").trim() || "anonymous";
  const recordKey = String(payload.record_key || "").trim();
  const voteKey = recordKey + "|" + voterId;
  const flagsStr = Array.isArray(payload.flags) ? payload.flags.join(";") : String(payload.flags || "");
  const verdictToNum = { true_tunnel: 1, artifact: 0, uncertain: -1 };

  const rowObj = {
    vote_key: voteKey,
    record_key: recordKey,
    voter_id: voterId,
    updated_at: payload.updated_at || new Date().toISOString(),
    curator: payload.curator || voterId,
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
  const rowVals = RAW_VOTE_HEADERS.map(function (h) { return rowObj[h]; });

  // Match existing row by vote_key in column A
  const lastRow = rawSheet.getLastRow();
  let targetRow = -1;
  if (lastRow >= 2) {
    const keys = rawSheet.getRange(2, 1, lastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === voteKey) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) {
    targetRow = lastRow + 1;
  }

  rawSheet.getRange(targetRow, 1, 1, RAW_VOTE_HEADERS.length).setValues([rowVals]);
  const vm = verdictMeta_(payload.verdict);
  const verdictCol = RAW_VOTE_HEADERS.indexOf("verdict") + 1;
  rawSheet.getRange(targetRow, verdictCol).setBackground(vm.bg).setFontColor(vm.fg).setFontWeight("bold");
  return { row: targetRow, vote_key: voteKey, voter_id: voterId };
}

function computeConsensus_(votesFor, votesUncertain, votesAgainst) {
  const total = votesFor + votesUncertain + votesAgainst;
  if (total === 0) return "";
  if (votesFor > votesUncertain && votesFor > votesAgainst) return "for";
  if (votesAgainst > votesFor && votesAgainst > votesUncertain) return "against";
  if (votesUncertain > votesFor && votesUncertain > votesAgainst) return "uncertain";
  return "tie";
}

function recomputeAndUpsertSummary_(summarySheet, rawSheet, payload) {
  const recordKey = String(payload.record_key || "").trim();
  const idxRawKey = RAW_VOTE_HEADERS.indexOf("record_key");
  const idxRawUpdated = RAW_VOTE_HEADERS.indexOf("updated_at");
  const idxRawVerdict = RAW_VOTE_HEADERS.indexOf("verdict");
  const idxRawLabel = RAW_VOTE_HEADERS.indexOf("tunnel_label");
  const idxRawExName = RAW_VOTE_HEADERS.indexOf("existing_cdb_name");
  const idxRawDesc = RAW_VOTE_HEADERS.indexOf("description");
  const idxRawFlags = RAW_VOTE_HEADERS.indexOf("flags");

  let votesFor = 0;
  let votesUncertain = 0;
  let votesAgainst = 0;
  let latestLabel = "";
  let latestLabelTime = "";
  let latestComment = "";
  let latestCommentTime = "";
  let fallbackExName = String(payload.existing_cdb_name || "");
  const flagCounts = {};

  const rawLastRow = rawSheet.getLastRow();
  if (rawLastRow >= 2) {
    const rawVals = rawSheet.getRange(2, 1, rawLastRow - 1, RAW_VOTE_HEADERS.length).getValues();
    for (let i = 0; i < rawVals.length; i++) {
      const r = rawVals[i];
      if (String(r[idxRawKey]) !== recordKey) continue;
      const v = String(r[idxRawVerdict] || "");
      if (v === "true_tunnel") votesFor++;
      else if (v === "uncertain") votesUncertain++;
      else if (v === "artifact") votesAgainst++;

      const ts = String(r[idxRawUpdated] || "");
      const lbl = String(r[idxRawLabel] || "").trim();
      if (lbl && (!latestLabel || ts >= latestLabelTime)) {
        latestLabel = lbl;
        latestLabelTime = ts;
      }
      const exn = String(r[idxRawExName] || "").trim();
      if (exn && !fallbackExName) fallbackExName = exn;

      const desc = String(r[idxRawDesc] || "").trim();
      if (desc && (!latestComment || ts >= latestCommentTime)) {
        latestComment = desc;
        latestCommentTime = ts;
      }

      const fStr = String(r[idxRawFlags] || "").trim();
      if (fStr) {
        const parts = fStr.split(";");
        for (let k = 0; k < parts.length; k++) {
          const fl = parts[k].trim();
          if (fl) flagCounts[fl] = (flagCounts[fl] || 0) + 1;
        }
      }
    }
  }

  const totalVotes = votesFor + votesUncertain + votesAgainst;
  const consensus = computeConsensus_(votesFor, votesUncertain, votesAgainst);
  const tunnelName =
    latestLabel ||
    fallbackExName ||
    ((payload.channel_group || "") + " #" + (payload.channel_id || ""));

  const flagsSummary = Object.keys(flagCounts)
    .sort(function (a, b) { return flagCounts[b] - flagCounts[a]; })
    .map(function (f) { return f + " (" + flagCounts[f] + ")"; })
    .join(", ");

  // Locate existing row in Votes_Summary by record_key column
  const summaryKeyColIdx = SUMMARY_HEADERS.indexOf("record_key") + 1;
  const sumLastRow = summarySheet.getLastRow();
  let targetRow = -1;
  if (sumLastRow >= 2) {
    const keys = summarySheet.getRange(2, summaryKeyColIdx, sumLastRow - 1, 1).getValues();
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i][0]) === recordKey) {
        targetRow = i + 2;
        break;
      }
    }
  }
  if (targetRow === -1) {
    targetRow = sumLastRow + 1;
  }

  const rowObj = {
    source: payload.source_db || "",
    protein_id: String(payload.entry_id || "").toUpperCase(),
    channel_group: payload.channel_group || "",
    channel_id: payload.channel_id || "",
    tunnel_name: tunnelName,
    votes_for: votesFor,
    votes_uncertain: votesUncertain,
    votes_against: votesAgainst,
    total_votes: totalVotes,
    consensus: consensus,
    pct_for: totalVotes > 0 ? votesFor / totalVotes : 0,
    flags_summary: flagsSummary,
    latest_comment: latestComment,
    length_A: payload.length_A ?? "",
    min_radius_A: payload.min_radius_A ?? "",
    channelsdb_url: payload.channelsdb_url || "",
    last_updated: payload.updated_at || new Date().toISOString(),
    record_key: recordKey,
  };
  const rowVals = SUMMARY_HEADERS.map(function (h) { return rowObj[h]; });

  summarySheet.getRange(targetRow, 1, 1, SUMMARY_HEADERS.length).setValues([rowVals]);
  const pctCol = SUMMARY_HEADERS.indexOf("pct_for") + 1;
  summarySheet.getRange(targetRow, pctCol).setNumberFormat("0.0%");

  const forCol = SUMMARY_HEADERS.indexOf("votes_for") + 1;
  const uncCol = SUMMARY_HEADERS.indexOf("votes_uncertain") + 1;
  const agCol = SUMMARY_HEADERS.indexOf("votes_against") + 1;
  summarySheet.getRange(targetRow, forCol).setBackground("#ECFDF5").setFontWeight("bold");
  summarySheet.getRange(targetRow, uncCol).setBackground("#FFFBEB").setFontWeight("bold");
  summarySheet.getRange(targetRow, agCol).setBackground("#FEF2F2").setFontWeight("bold");

  return {
    row: targetRow,
    votes_for: votesFor,
    votes_uncertain: votesUncertain,
    votes_against: votesAgainst,
    total_votes: totalVotes,
    consensus: consensus,
    tunnel_name: tunnelName,
  };
}

function rebuildAllSummaries_(summarySheet, rawSheet) {
  const sumLastRow = summarySheet.getLastRow();
  if (sumLastRow >= 2) {
    summarySheet.getRange(2, 1, sumLastRow - 1, SUMMARY_HEADERS.length).clearContent().clearFormat();
  }
  const rawLastRow = rawSheet.getLastRow();
  if (rawLastRow < 2) return 0;

  const idxKey = RAW_VOTE_HEADERS.indexOf("record_key");
  const idxUpdated = RAW_VOTE_HEADERS.indexOf("updated_at");
  const idxSrc = RAW_VOTE_HEADERS.indexOf("source_db");
  const idxEntry = RAW_VOTE_HEADERS.indexOf("entry_id");
  const idxGrp = RAW_VOTE_HEADERS.indexOf("channel_group");
  const idxChId = RAW_VOTE_HEADERS.indexOf("channel_id");
  const idxExName = RAW_VOTE_HEADERS.indexOf("existing_cdb_name");
  const idxLen = RAW_VOTE_HEADERS.indexOf("length_A");
  const idxMinR = RAW_VOTE_HEADERS.indexOf("min_radius_A");
  const idxUrl = RAW_VOTE_HEADERS.indexOf("channelsdb_url");

  const metaByKey = {};
  const orderedKeys = [];
  const rawVals = rawSheet.getRange(2, 1, rawLastRow - 1, RAW_VOTE_HEADERS.length).getValues();
  for (let i = 0; i < rawVals.length; i++) {
    const r = rawVals[i];
    const k = String(r[idxKey] || "").trim();
    if (!k) continue;
    const ts = String(r[idxUpdated] || "");
    if (!metaByKey[k]) {
      orderedKeys.push(k);
      metaByKey[k] = {
        record_key: k,
        source_db: r[idxSrc] || "",
        entry_id: r[idxEntry] || "",
        channel_group: r[idxGrp] || "",
        channel_id: r[idxChId] || "",
        existing_cdb_name: r[idxExName] || "",
        length_A: r[idxLen] ?? "",
        min_radius_A: r[idxMinR] ?? "",
        channelsdb_url: r[idxUrl] || "",
        updated_at: ts,
      };
    } else if (ts >= metaByKey[k].updated_at) {
      metaByKey[k].updated_at = ts;
      if (r[idxLen] !== "" && r[idxLen] !== null) metaByKey[k].length_A = r[idxLen];
      if (r[idxMinR] !== "" && r[idxMinR] !== null) metaByKey[k].min_radius_A = r[idxMinR];
      if (r[idxExName]) metaByKey[k].existing_cdb_name = r[idxExName];
      if (r[idxUrl]) metaByKey[k].channelsdb_url = r[idxUrl];
    }
  }

  for (let i = 0; i < orderedKeys.length; i++) {
    recomputeAndUpsertSummary_(summarySheet, rawSheet, metaByKey[orderedKeys[i]]);
  }
  return orderedKeys.length;
}

/**
 * Rebuilds all rows in Votes_Summary directly from Raw_Votes.
 * Safe to run manually from the Apps Script editor to refresh or repair summaries.
 */
function rebuildSummary() {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ssInfo = getOrCreateSpreadsheet_();
    const count = rebuildAllSummaries_(ssInfo.summarySheet, ssInfo.rawSheet);
    Logger.log("Rebuilt " + count + " tunnel summary rows in " + ssInfo.url);
    return count;
  } finally {
    lock.releaseLock();
  }
}

function getAllTallies_(rawSheet) {
  const tallies = {};
  const lastRow = rawSheet.getLastRow();
  if (lastRow < 2) return tallies;

  const idxKey = RAW_VOTE_HEADERS.indexOf("record_key");
  const idxVerdict = RAW_VOTE_HEADERS.indexOf("verdict");
  const idxLabel = RAW_VOTE_HEADERS.indexOf("tunnel_label");
  const idxUpdated = RAW_VOTE_HEADERS.indexOf("updated_at");

  const vals = rawSheet.getRange(2, 1, lastRow - 1, RAW_VOTE_HEADERS.length).getValues();
  for (let i = 0; i < vals.length; i++) {
    const r = vals[i];
    const key = String(r[idxKey] || "").trim();
    if (!key) continue;
    if (!tallies[key]) {
      tallies[key] = {
        votes_for: 0,
        votes_uncertain: 0,
        votes_against: 0,
        total_votes: 0,
        consensus: "",
        tunnel_name: "",
        _ts: "",
      };
    }
    const t = tallies[key];
    const v = String(r[idxVerdict] || "");
    if (v === "true_tunnel") t.votes_for++;
    else if (v === "uncertain") t.votes_uncertain++;
    else if (v === "artifact") t.votes_against++;

    const ts = String(r[idxUpdated] || "");
    const lbl = String(r[idxLabel] || "").trim();
    if (lbl && (!t.tunnel_name || ts >= t._ts)) {
      t.tunnel_name = lbl;
      t._ts = ts;
    }
  }

  const keys = Object.keys(tallies);
  for (let i = 0; i < keys.length; i++) {
    const t = tallies[keys[i]];
    t.total_votes = t.votes_for + t.votes_uncertain + t.votes_against;
    t.consensus = computeConsensus_(t.votes_for, t.votes_uncertain, t.votes_against);
    delete t._ts;
  }
  return tallies;
}

function doGet(e) {
  try {
    const params = (e && e.parameter) ? e.parameter : {};
    if (CONFIG.SECRET_TOKEN && params.token !== CONFIG.SECRET_TOKEN) {
      return jsonOut_({ ok: false, error: "Invalid webhook token" });
    }
    const action = params.action || "status";
    const ssInfo = getOrCreateSpreadsheet_();

    if (action === "tallies") {
      const tallies = getAllTallies_(ssInfo.rawSheet);
      return jsonOut_({
        ok: true,
        spreadsheet_url: ssInfo.url,
        tallies: tallies,
      });
    }

    if (action === "rebuild") {
      const lock = LockService.getScriptLock();
      lock.waitLock(25000);
      try {
        const count = rebuildAllSummaries_(ssInfo.summarySheet, ssInfo.rawSheet);
        return jsonOut_({
          ok: true,
          rebuilt: count,
          spreadsheet_url: ssInfo.url,
        });
      } finally {
        lock.releaseLock();
      }
    }

    let presInfo = null;
    try {
      presInfo = getOrCreatePresentation_();
    } catch (slideErr) {
      presInfo = null;
    }

    if (action === "list") {
      const rawSheet = ssInfo.rawSheet;
      const lastRow = rawSheet.getLastRow();
      const records = [];
      if (lastRow >= 2) {
        const vals = rawSheet.getRange(2, 1, lastRow - 1, RAW_VOTE_HEADERS.length).getValues();
        for (let i = 0; i < vals.length; i++) {
          const obj = {};
          for (let j = 0; j < RAW_VOTE_HEADERS.length; j++) {
            obj[RAW_VOTE_HEADERS[j]] = vals[i][j];
          }
          if (obj.record_key) records.push(obj);
        }
      }
      const tallies = getAllTallies_(rawSheet);
      return jsonOut_({
        ok: true,
        slides_url: presInfo ? presInfo.url : "",
        spreadsheet_url: ssInfo.url,
        count: records.length,
        records: records,
        tallies: tallies,
      });
    }

    const summaryRows = Math.max(0, ssInfo.summarySheet.getLastRow() - 1);
    const rawVoteRows = Math.max(0, ssInfo.rawSheet.getLastRow() - 1);
    return jsonOut_({
      ok: true,
      version: "2.0-numeric",
      service: "ChannelsDB 2DProts Voting Webhook",
      slides_id: presInfo ? presInfo.id : "",
      slides_url: presInfo ? presInfo.url : "",
      spreadsheet_id: ssInfo.id,
      spreadsheet_url: ssInfo.url,
      summary_rows: summaryRows,
      raw_vote_rows: rawVoteRows,
      rows: summaryRows,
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

    const targets = body.targets || { slides: false, sheets: true };
    const items = Array.isArray(body.records) ? body.records : [body];

    let presInfo = null;
    if (targets.slides === true) {
      presInfo = getOrCreatePresentation_();
    }
    const ssInfo = targets.sheets !== false ? getOrCreateSpreadsheet_() : null;

    const results = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item || !item.record_key) continue;

      let slideRes = { slide_url: "" };
      if (presInfo) {
        slideRes = upsertSlide_(presInfo.pres, item);
      }

      let rawRes = { row: null };
      let sumRes = null;
      if (ssInfo) {
        rawRes = upsertRawVote_(ssInfo.rawSheet, item, slideRes.slide_url);
        sumRes = recomputeAndUpsertSummary_(ssInfo.summarySheet, ssInfo.rawSheet, item);
      }

      results.push({
        record_key: item.record_key,
        slide_url: slideRes.slide_url,
        sheet_row: sumRes ? sumRes.row : null,
        raw_row: rawRes.row,
        tally: sumRes ? {
          votes_for: sumRes.votes_for,
          votes_uncertain: sumRes.votes_uncertain,
          votes_against: sumRes.votes_against,
          total_votes: sumRes.total_votes,
          consensus: sumRes.consensus,
          tunnel_name: sumRes.tunnel_name,
        } : null,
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
