// Interactive in-browser Voice-Quote Parser, SEPA EPC-QR payload builder, and ZUGFeRD/Peppol preview
(function () {
  const samples = {
    nl: "Offerte voor Familie Jansen, 4 uur elektra à 68 euro, 3 stopcontacten 15 euro, 21% btw",
    de: "Rechnung für Müller GmbH, 5 Stunden Sanitär à 75 Euro, 2 Dichtungen 12,50 Euro, 19% MwSt",
    be: "Factuur voor Bakkerij De Zon, 8 uur krachtstroom 72 euro, 1 aansluitset 95 euro, btw verlegd",
    en: "Quote for Harbour Loft, 6 hours lighting @ 70 euro, 10 LED spots 22 euro, 21% vat"
  };

  function validateIBAN(raw) {
    const iban = raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (iban.length < 15 || iban.length > 34) return false;
    const rearranged = iban.slice(4) + iban.slice(0, 4);
    let rem = 0;
    for (const ch of rearranged) {
      const code = ch.charCodeAt(0);
      if (code >= 48 && code <= 57) {
        rem = (rem * 10 + (code - 48)) % 97;
      } else if (code >= 65 && code <= 90) {
        rem = (rem * 100 + (code - 55)) % 97;
      } else return false;
    }
    return rem === 1;
  }

  function parseTranscript(text) {
    const lower = text.toLowerCase();
    const isInvoice = /(factuur|rechnung|invoice|facture|factura)/.test(lower);
    let taxMode = "standardVAT";
    if (/(kleinunternehmer|§19)/.test(lower)) taxMode = "deKleinunternehmer";
    else if (/(kor|kleineondernemersregeling)/.test(lower)) taxMode = "nlKOR";
    else if (/(btw verlegd|reverse charge|autoliquidation)/.test(lower)) taxMode = "euReverseCharge";

    const vatMatch = text.match(/(\d{1,2}(?:[.,]\d)?)\s*%\s*(?:btw|mwst|ust|vat|tva|iva)/i);
    const vatRate = taxMode !== "standardVAT" ? 0 : (vatMatch ? parseFloat(vatMatch[1].replace(",", ".")) : 21);

    const stripped = text.replace(/,?\s*(?:\d{1,2}(?:[.,]\d)?\s*%\s*(?:btw|mwst|ust|vat|tva|iva)|btw verlegd|reverse charge|kleinunternehmer)/gi, "");
    const clauses = stripped.split(/\s*(?:,|;|\s+(?:en|und|and|et|y)\s+)\s*/i).filter(Boolean);

    let client = "Client";
    const items = [];
    for (const c of clauses) {
      const cm = c.match(/(?:voor|für|for|pour|para)\s+([A-Za-zÀ-ÿ0-9&.\- ]{2,50})/i);
      if (cm && client === "Client") {
        client = cm[1].trim();
        continue;
      }
      const pm = c.match(/(?:à|@|voor|für|for)?\s*(?:€|eur)?\s*(\d+(?:[.,]\d{1,2})?)\s*(?:euro|euros|eur|€)?$/i);
      if (pm) {
        const price = parseFloat(pm[1].replace(",", "."));
        const before = c.slice(0, pm.index).trim();
        const qm = before.match(/^(\d+(?:[.,]\d{1,2})?)\s+(uur|uren|stunden|stunde|hours|hour|hr|st|pcs)?\s*(.*)$/i);
        if (qm) {
          items.push({
            qty: parseFloat(qm[1].replace(",", ".")),
            unit: qm[2] || "pcs",
            desc: (qm[3] || qm[2] || "Work").trim(),
            price
          });
        } else if (before) {
          items.push({ qty: 1, unit: "pcs", desc: before, price });
        }
      }
    }
    return { kind: isInvoice ? "INVOICE" : "QUOTE", client, taxMode, vatRate, items };
  }

  function renderDeterministicQR(canvas, text) {
    const ctx = canvas.getContext("2d");
    const size = 25;
    const cell = Math.floor(canvas.width / size);
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#0b1120";
    let hash = 2166136261;
    for (let i = 0; i < text.length; i++) {
      hash ^= text.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    function finder(ox, oy) {
      for (let y = 0; y < 7; y++) {
        for (let x = 0; x < 7; x++) {
          const border = x === 0 || x === 6 || y === 0 || y === 6;
          const core = x >= 2 && x <= 4 && y >= 2 && y <= 4;
          if (border || core) ctx.fillRect((ox + x) * cell, (oy + y) * cell, cell, cell);
        }
      }
    }
    finder(0, 0); finder(size - 7, 0); finder(0, size - 7);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const inFinder = (x < 8 && y < 8) || (x >= size - 8 && y < 8) || (x < 8 && y >= size - 8);
        if (inFinder) continue;
        const bit = ((hash ^ (x * 73856093) ^ (y * 19349663)) >>> 0) % 3 === 0;
        if (bit) ctx.fillRect(x * cell, y * cell, cell, cell);
      }
    }
  }

  function updateDemo() {
    const transcriptEl = document.getElementById("demo-transcript");
    const ibanEl = document.getElementById("demo-iban");
    const sellerEl = document.getElementById("demo-seller");
    if (!transcriptEl) return;

    const parsed = parseTranscript(transcriptEl.value);
    const ibanRaw = ibanEl.value.trim();
    const ibanClean = ibanRaw.toUpperCase().replace(/[^A-Z0-9]/g, "");
    const ibanValid = validateIBAN(ibanClean);

    document.getElementById("iban-status").textContent = ibanValid ? "Valid ISO 13616 IBAN" : "Invalid IBAN checksum";
    document.getElementById("iban-status").style.color = ibanValid ? "#10b981" : "#f43f5e";

    let subtotal = 0;
    const linesHtml = parsed.items.map(it => {
      const amt = it.qty * it.price;
      subtotal += amt;
      return '<div class="line-row"><span><strong>' + it.desc + '</strong> (' + it.qty + ' ' + it.unit + ' × €' + it.price.toFixed(2) + ')</span><span>€' + amt.toFixed(2) + '</span></div>';
    }).join("") || '<div class="line-row"><span>Type or pick a sample phrase to parse line items</span><span>€0.00</span></div>';

    const vatAmt = +(subtotal * parsed.vatRate / 100).toFixed(2);
    const grand = +(subtotal + vatAmt).toFixed(2);

    document.getElementById("parsed-header").textContent = parsed.kind + " • " + parsed.client + " • VAT " + parsed.vatRate + "%";
    document.getElementById("parsed-lines").innerHTML = linesHtml;
    document.getElementById("parsed-total").textContent = "€" + grand.toFixed(2);

    const epcPayload = [
      "BCD", "002", "1", "SCT", "",
      (sellerEl.value.trim() || "Van Dijk Elektra BV").slice(0, 70),
      ibanClean || "NL91ABNA0417164300",
      "EUR" + grand.toFixed(2),
      "", "",
      parsed.kind + " QV-2026-0044"
    ].join("\n");

    const zugferdSnippet = '<?xml version="1.0" encoding="UTF-8"?>\n<rsm:CrossIndustryInvoice>\n  <ram:ID>QV-2026-0044</ram:ID>\n  <ram:GuidelineID>urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:en16931</ram:GuidelineID>\n  <ram:SellerName>' + (sellerEl.value.trim() || "Van Dijk Elektra BV") + '</ram:SellerName>\n  <ram:BuyerName>' + parsed.client + '</ram:BuyerName>\n  <ram:IBANID>' + (ibanClean || "NL91ABNA0417164300") + '</ram:IBANID>\n  <ram:GrandTotalAmount currencyID="EUR">' + grand.toFixed(2) + '</ram:GrandTotalAmount>\n</rsm:CrossIndustryInvoice>';
    const activeXml = document.getElementById("tab-xml") && document.getElementById("tab-xml").classList.contains("active");
    document.getElementById("epc-payload").textContent = activeXml ? zugferdSnippet : epcPayload;

    const canvas = document.getElementById("qr-canvas");
    if (canvas) renderDeterministicQR(canvas, epcPayload);
  }

  window.addEventListener("DOMContentLoaded", () => {
    document.querySelectorAll("[data-sample]").forEach(btn => {
      btn.addEventListener("click", () => {
        const key = btn.getAttribute("data-sample");
        document.getElementById("demo-transcript").value = samples[key];
        updateDemo();
      });
    });
    ["demo-transcript", "demo-iban", "demo-seller"].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.addEventListener("input", updateDemo);
    });
    const tabEpc = document.getElementById("tab-epc");
    const tabXml = document.getElementById("tab-xml");
    if (tabEpc && tabXml) {
      tabEpc.addEventListener("click", () => { tabEpc.classList.add("active"); tabXml.classList.remove("active"); updateDemo(); });
      tabXml.addEventListener("click", () => { tabXml.classList.add("active"); tabEpc.classList.remove("active"); updateDemo(); });
    }
    updateDemo();
  });
})();
