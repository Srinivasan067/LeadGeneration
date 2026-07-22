import PDFDocument from 'pdfkit';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const COMPANIES = ['Oxford Economics', 'COPA90', 'Blue Water Shipping', 'AEI Consultants', 'Yet Digital'];

// Supplementary, web-informed enrichment (analyst research from broader public sources,
// beyond the tool's Google News feed). Kept clearly separate from the tool's own output.
const ENRICH = {
  'Oxford Economics': {
    website: 'oxfordeconomics.com',
    profile: 'Global economic advisory and forecasting firm. HQ Oxford, UK. ~687 employees across 50+ offices on 6 continents. Data- and research-intensive business.',
    tech: 'Dedicated technology function: ~36 in Engineering & Technical and ~22 in IT, led by a CIO/Director of IT running global IT development and operations. Already operates an India office (Delhi). Product is data/model-driven, implying ongoing software and data-engineering demand.',
    verdict: 'PURSUE', band: 'good', webScore: 68, segment: 'A',
    fitRead: 'Medium-High. An established European corporate with a real in-house engineering function AND an existing India footprint — the profile of a firm that already understands offshore delivery and could expand a dedicated team. Segment A.',
    talkingPoints: [
      'Explore whether the Delhi office is a candidate for a dedicated engineering / data pod.',
      'Reference their global IT development programmes under the CIO as an expansion surface.',
      'Data-platform and economic-modelling workloads are a natural offshore-team fit.',
    ],
    sources: ['oxfordeconomics.com/about-us', 'zoominfo.com — Oxford Economics'],
  },
  'COPA90': {
    website: 'copa90.com',
    profile: 'Football (soccer) media company. HQ London, UK. ~103 employees, founded 2012. Distributes content to 8.5M+ cross-platform followers.',
    tech: 'Product-led (has a Chief Product Officer) and cloud-based (AWS), but a small organisation whose core is content/creative, not large-scale software engineering. Limited public engineering-scale signal.',
    verdict: 'WATCH', band: 'weak', webScore: 42, segment: 'B',
    fitRead: 'Low-Medium. There is a digital product team, but at ~100 people and a media-first model the engineering surface is thin. Closer to Segment B in spirit (product phase), but likely too small to justify a dedicated offshore team today.',
    talkingPoints: [
      'Understand the size and roadmap of the product / engineering team before pursuing.',
      'Revisit if they enter a heavier product-build phase or raise growth capital.',
    ],
    sources: ['en.wikipedia.org/wiki/COPA90', 'cbinsights.com — Copa90'],
  },
  'Blue Water Shipping': {
    website: 'bws.net',
    profile: 'International transport & logistics / supply-chain company. HQ Denmark, founded 1972. Large and global.',
    tech: 'Explicitly technology-driven; employs software engineers and data scientists alongside logistics staff. Actively hiring an IT Controller and a Director of Digital Products — a live digital-transformation signal that matches the tool’s read.',
    verdict: 'PURSUE (STRONG)', band: 'good', webScore: 75, segment: 'A',
    fitRead: 'High. Confirms and strengthens the tool’s score of 70. A large European corporate modernising logistics/supply-chain software with active senior digital hires — a textbook Segment A offshore-team target.',
    talkingPoints: [
      'Reference the open Director of Digital Products role as evidence of a build-out.',
      'Position a dedicated engineering pod for supply-chain / logistics software modernisation.',
      'Recent partnerships (Radia, Flying Whales, ExxonMobil Guyana 3PL) imply integration/engineering workload.',
    ],
    sources: ['bws.net/career', 'zoominfo.com — Blue Water Shipping'],
  },
  'AEI Consultants': {
    website: 'aeiconsultants.com',
    profile: 'Building, environmental, land, sustainability and commercial-valuation consulting for real estate / finance. HQ Walnut Creek, California, US. ~410 employees, ~$82.9M revenue, founded 1992.',
    tech: 'Technology stack is light and supporting (WordPress, PHP/MySQL, AWS, Google Analytics) — not a software-product organisation. Their "engineering" is environmental / civil, not software engineering.',
    verdict: 'DEPRIORITISE', band: 'weak', webScore: 32, segment: '—',
    fitRead: 'Low. Honestly a weak fit: US-based (secondary geography), a mid-size consulting firm whose engineering is physical/environmental, with no software-scaling or offshore signal. A dedicated offshore software team is unlikely to match their need.',
    talkingPoints: [
      'Deprioritise unless a specific software / digital initiative surfaces.',
      'Their consulting model does not indicate offshore-software demand.',
    ],
    sources: ['aeiconsultants.com', 'zoominfo.com — AEI Consultants'],
  },
  'Yet Digital': {
    website: '(unconfirmed)',
    profile: 'Ambiguous identity. The closest public match is YET Agency, a small Italian digital agency near Milan — but this could NOT be confirmed as the exact company the sales team meant; several small entities share the name.',
    tech: 'If it is the Milan digital agency, it is a small services shop. Note a channel consideration: a digital / dev agency can be a partner or a competitor rather than a client for offshore engineering.',
    verdict: 'CLARIFY IDENTITY', band: 'none', webScore: null, segment: '—',
    fitRead: 'Uncertain / low-confidence. Both the tool and the web research failed to pin down a single clearly-matching company. Confirm the exact legal entity and website before any assessment. If it is a small digital agency, fit is low and there may be channel overlap.',
    talkingPoints: [
      'Confirm the exact company (legal name + website) with the sales team before spending cycles.',
      'Flag potential agency channel-conflict (partner/competitor vs. client).',
    ],
    sources: ['yetagency.it/en/about (possible match, unconfirmed)'],
  },
};

// ---- palette ----
const NAVY = '#1f2a44', TEAL = '#0d9488', GREEN = '#16a34a', AMBER = '#d97706',
  GREY = '#6b7280', LIGHT = '#f1f5f9', DARK = '#111827', LINE = '#e5e7eb';
const bandColor = (b) => (b === 'good' ? GREEN : b === 'weak' ? AMBER : GREY);

const doc = new PDFDocument({ size: 'LETTER', margin: 50, bufferPages: true });
const outPath = path.join(__dirname, 'offshore-intel-report.pdf');
doc.pipe(fs.createWriteStream(outPath));

const M = 50, W = doc.page.width - M * 2;
const today = new Date().toISOString().split('T')[0];

function chip(label, color, x, y) {
  doc.font('Helvetica-Bold').fontSize(9);
  const w = doc.widthOfString(label) + 14;
  doc.roundedRect(x, y, w, 16, 3).fill(color);
  doc.fillColor('#ffffff').text(label, x + 7, y + 4);
  doc.fillColor(DARK);
  return w;
}

function sectionLabel(txt) {
  doc.moveDown(0.6);
  const y = doc.y;
  doc.rect(M, y, 4, 13).fill(TEAL);
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(11).text('  ' + txt, M, y);
  doc.fillColor(DARK).moveDown(0.4);
}

function para(txt) {
  doc.font('Helvetica').fontSize(10).fillColor(DARK).text(txt, M, doc.y, { width: W, lineGap: 2 });
}

function kv(key, val) {
  doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text(key + '  ', { continued: true });
  doc.font('Helvetica').fillColor(DARK).text(val, { width: W });
}

function bullets(items) {
  items.forEach((it) => {
    const y = doc.y;
    doc.circle(M + 3, y + 6, 1.6).fill(TEAL);
    doc.font('Helvetica').fontSize(10).fillColor(DARK).text(it, M + 12, y, { width: W - 12, lineGap: 1 });
    doc.moveDown(0.15);
  });
}

// ---------- COVER ----------
doc.rect(0, 0, doc.page.width, 130).fill(NAVY);
doc.fillColor('#ffffff').font('Helvetica-Bold').fontSize(24).text('Offshore Intel', M, 40);
doc.font('Helvetica').fontSize(13).fillColor('#cbd5e1').text('Account Deep-Dive Report', M, 72);
doc.fontSize(9).fillColor('#94a3b8').text('Prepared for the sales / advisory team  •  ' + today, M, 96);
doc.fillColor(DARK).y = 160;

para('This report covers five accounts supplied by the sales team. Each has two clearly separated sections: the raw output from the Offshore Intel tool (POST /analyze — gpt-4o-mini over Google News), and an Extended Web Research section — supplementary analyst enrichment drawn from broader public sources to fill the gaps where the tool’s single news feed came back thin.');
doc.moveDown(0.5);

// summary table
sectionLabel('SUMMARY');
const cols = [M, M + 165, M + 250, M + 355, M + 425];
const head = ['Company', 'Tool score', 'Web fit', 'Segment', 'Verdict'];
doc.font('Helvetica-Bold').fontSize(9).fillColor(GREY);
head.forEach((h, i) => doc.text(h, cols[i], doc.y, { continued: i < head.length - 1, width: (cols[i + 1] || (M + W)) - cols[i] - 4 }));
doc.moveDown(0.5);
doc.moveTo(M, doc.y).lineTo(M + W, doc.y).strokeColor(LINE).stroke();
doc.moveDown(0.3);
for (const name of COMPANIES) {
  const t = JSON.parse(fs.readFileSync(path.join(__dirname, `raw_${COMPANIES.indexOf(name) + 1}.json`)));
  const e = ENRICH[name];
  const toolScore = t.score != null ? String(t.score) : (t.dataQuality || 'thin');
  const rowY = doc.y;
  doc.font('Helvetica').fontSize(9.5).fillColor(DARK);
  doc.text(name, cols[0], rowY, { width: cols[1] - cols[0] - 4 });
  doc.text(toolScore, cols[1], rowY, { width: cols[2] - cols[1] - 4 });
  doc.text(e.webScore != null ? String(e.webScore) : '—', cols[2], rowY, { width: cols[3] - cols[2] - 4 });
  doc.text(e.segment, cols[3], rowY, { width: cols[4] - cols[3] - 4 });
  doc.fillColor(bandColor(e.band)).font('Helvetica-Bold').text(e.verdict, cols[4], rowY, { width: M + W - cols[4] });
  doc.fillColor(DARK);
  doc.moveDown(0.55);
}
doc.moveDown(0.5);
doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(GREY).text('"Tool score" is the tool’s /analyze output (thin = no offshore signal found in public news). "Web fit" is the supplementary web-informed estimate. They differ on purpose — that gap is the point of this report.', M, doc.y, { width: W });

// ---------- PER COMPANY ----------
COMPANIES.forEach((name, idx) => {
  const t = JSON.parse(fs.readFileSync(path.join(__dirname, `raw_${idx + 1}.json`)));
  const e = ENRICH[name];
  doc.addPage();

  // header
  doc.fillColor(NAVY).font('Helvetica-Bold').fontSize(18).text(name, M, doc.y);
  doc.font('Helvetica').fontSize(9.5).fillColor(TEAL).text(e.website, M, doc.y + 2);
  doc.fillColor(DARK).moveDown(0.4);
  doc.moveTo(M, doc.y).lineTo(M + W, doc.y).strokeColor(NAVY).lineWidth(1).stroke();
  doc.lineWidth(1).moveDown(0.2);

  // ---- TOOL OUTPUT ----
  sectionLabel('TOOL OUTPUT  —  POST /analyze');
  if (t.blocked) {
    para('BLOCKED: ' + t.reason);
  } else {
    const y = doc.y;
    if (t.score != null) chip('Tool score ' + t.score, bandColor(t.score >= 80 ? 'good' : t.score >= 55 ? 'good' : 'weak'), M, y);
    else chip((t.dataQuality || 'thin').toUpperCase() + ' DATA', GREY, M, y);
    chip('Segment ' + (t.segment || '—'), NAVY, M + 130, y);
    doc.y = y + 24;
    if (t.dataNote) { para(t.dataNote); doc.moveDown(0.2); }
    if (t.whyOffshore) { kv('Why offshore:', ''); para(t.whyOffshore); }
    const tl = t.timeline || [];
    if (tl.length) {
      doc.moveDown(0.3); doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('Timeline'); doc.fillColor(DARK).moveDown(0.2);
      tl.forEach((ev) => {
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(TEAL).text(ev.date + '  ', M, doc.y, { continued: true });
        doc.font('Helvetica').fillColor(DARK).text(ev.event + (ev.source ? '  (' + ev.source + ')' : ''), { width: W });
      });
    }
    const tp = t.talkingPoints || [];
    if (tp.length) { doc.moveDown(0.3); doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('Talking points'); doc.fillColor(DARK).moveDown(0.2); bullets(tp); }
  }

  // ---- WEB RESEARCH ----
  sectionLabel('EXTENDED WEB RESEARCH  —  supplementary');
  const y2 = doc.y;
  chip(e.verdict, bandColor(e.band), M, y2);
  if (e.webScore != null) chip('Web fit ' + e.webScore, bandColor(e.band), M + doc.widthOfString(e.verdict) + 24, y2);
  doc.y = y2 + 24;
  kv('Profile:', e.profile);
  doc.moveDown(0.2);
  kv('Tech / engineering:', e.tech);
  doc.moveDown(0.2);
  kv('Offshore-fit read:', e.fitRead);
  doc.moveDown(0.3);
  doc.font('Helvetica-Bold').fontSize(10).fillColor(NAVY).text('Suggested talking points'); doc.fillColor(DARK).moveDown(0.2);
  bullets(e.talkingPoints);
  doc.moveDown(0.2);
  doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(GREY).text('Sources: ' + e.sources.join('  •  '), M, doc.y, { width: W });
  doc.fillColor(DARK);
});

// ---- footers (page numbers) ----
const range = doc.bufferedPageRange();
for (let i = 0; i < range.count; i++) {
  doc.switchToPage(i);
  doc.font('Helvetica').fontSize(8).fillColor(GREY)
    .text('Offshore Intel — confidential internal report  •  page ' + (i + 1) + ' of ' + range.count,
      M, doc.page.height - 35, { width: W, align: 'center' });
}

doc.end();
console.log('PDF written to', outPath);
