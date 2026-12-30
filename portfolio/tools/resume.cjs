// content/resume.json → a PDF, and a Word file on request.
//   node tools/resume.cjs                                 the one on the site
//   node tools/resume.cjs --name "Full Name" --add "555 0100" --add "City, ST" --docx --out ~/resume
// One column, standard headings and a standard font, so that applicant
// tracking systems read it in the right order.
const fs = require("node:fs");
const path = require("node:path");
const { parseArgs } = require("node:util");
const root = path.join(__dirname, "..");
const cv = JSON.parse(fs.readFileSync(path.join(root, "content/resume.json"), "utf8"));
const { values: opt } = parseArgs({
  options: {
    name: { type: "string" },
    add: { type: "string", multiple: true },
    out: { type: "string" },
    docx: { type: "boolean" },
  },
});
const name = opt.name ?? cv.name;
const contact = [...(opt.add ?? []).map((text) => ({ text })), ...cv.contact];
const out = opt.out ?? path.join(root, "public/Anish-Resume");
const item = (b) => (typeof b === "string" ? { text: b } : b);

function html() {
  const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const link = (c) => (c.href ? `<a href="${c.href}">${esc(c.text)}</a>` : esc(c.text));
  const row = (tag, l, r = "") => `<div class="row"><${tag}>${esc(l)}</${tag}><span>${esc(r)}</span></div>`;
  const list = (b) => `<ul>${b.map((x) => `<li>${link(item(x))}</li>`).join("")}</ul>`;
  const entry = (e) =>
    `<div class="entry">${row("h3", e.left, e.right)}${e.sub ? `<p>${esc(e.sub)}</p>` : ""}${(e.roles ?? []).map((r) => row("h4", r.title, r.when) + list(r.bullets)).join("")}${e.bullets ? list(e.bullets) : ""}</div>`;
  const body = cv.sections
    .map(
      (s) =>
        `<h2>${s.title}</h2>${(s.entries ?? []).map(entry).join("")}${(s.lines ?? []).map(([k, v]) => `<p class="line"><b>${esc(k)}:</b> ${esc(v)}</p>`).join("")}`,
    )
    .join("");
  const font = (w) =>
    `data:font/woff2;base64,${fs.readFileSync(path.join(root, `node_modules/@fontsource/carlito/files/carlito-latin-${w}.woff2`)).toString("base64")}`;
  return `<!doctype html><html lang="en"><meta charset="utf-8"><title>${esc(name)} Resume</title><style>
@font-face{font-family:C;src:url(${font("400-normal")})}
@font-face{font-family:C;font-weight:700;src:url(${font("700-normal")})}
@font-face{font-family:C;font-style:italic;src:url(${font("400-italic")})}
@page{size:Letter;margin:.5in .6in}
*{margin:0;padding:0;box-sizing:border-box}
body{font:10.5pt/1.24 C,Calibri,sans-serif;color:#000;font-variant-ligatures:none}
a{color:inherit;text-decoration:none}
h1{font-size:23pt;line-height:1.05;text-align:center}
header p{text-align:center;margin-top:3pt}
h2{font-size:12pt;border-bottom:.8pt solid #000;margin:10pt 0 4pt;padding-bottom:1pt}
.row{display:flex;justify-content:space-between;gap:14pt;align-items:baseline}
.row span{white-space:nowrap}
h3{font-size:11pt}h4{font-weight:400;font-style:italic;font-size:10.6pt}
.entry{margin-bottom:6pt}.entry .row+ul{margin-bottom:3pt}
ul{padding-left:13pt}li{margin-top:1.2pt;break-inside:avoid}
.line{margin-top:1.5pt}
</style><header><h1>${esc(name)}</h1><p>${contact.map(link).join(" | ")}</p></header>${body}</html>`;
}

async function word() {
  const D = require("docx");
  const font = "Calibri";
  const run = (text, o = {}) => new D.TextRun({ text, font, size: 21, ...o });
  const linked = (c, o) =>
    c.href ? new D.ExternalHyperlink({ link: c.href, children: [run(c.text, o)] }) : run(c.text, o);
  const right = [{ type: D.TabStopType.RIGHT, position: 10512 }];
  const row = (l, r, o, before = 0) =>
    new D.Paragraph({
      tabStops: right,
      keepNext: true,
      spacing: { before },
      children: [run(l, o), ...(r ? [run(`\t${r}`)] : [])],
    });
  const bullet = (b) =>
    new D.Paragraph({
      numbering: { reference: "dots", level: 0 },
      spacing: { before: 20 },
      children: [linked(item(b))],
    });
  const children = [
    new D.Paragraph({
      heading: D.HeadingLevel.TITLE,
      alignment: "center",
      spacing: { after: 40 },
      children: [run(name, { bold: true, size: 46 })],
    }),
    new D.Paragraph({
      alignment: "center",
      children: contact.flatMap((c, i) => [...(i ? [run(" | ")] : []), linked(c)]),
    }),
  ];
  for (const s of cv.sections) {
    children.push(
      new D.Paragraph({
        heading: D.HeadingLevel.HEADING_1,
        spacing: { before: 180, after: 60 },
        border: { bottom: { style: D.BorderStyle.SINGLE, size: 6, color: "000000", space: 1 } },
        children: [run(s.title, { bold: true, size: 24, color: "000000" })],
      }),
    );
    (s.entries ?? []).forEach((e, i) => {
      children.push(row(e.left, e.right, { bold: true, size: 22 }, i ? 100 : 0));
      if (e.sub) children.push(new D.Paragraph({ children: [run(e.sub)] }));
      (e.roles ?? []).forEach((r, k) =>
        children.push(row(r.title, r.when, { italics: true }, k ? 60 : 0), ...r.bullets.map(bullet)),
      );
      children.push(...(e.bullets ?? []).map(bullet));
    });
    for (const [k, v] of s.lines ?? [])
      children.push(new D.Paragraph({ spacing: { before: 20 }, children: [run(`${k}: `, { bold: true }), run(v)] }));
  }
  const doc = new D.Document({
    title: `${name} Resume`,
    creator: name,
    numbering: {
      config: [
        {
          reference: "dots",
          levels: [
            { level: 0, format: "bullet", text: "•", style: { paragraph: { indent: { left: 260, hanging: 200 } } } },
          ],
        },
      ],
    },
    sections: [
      {
        properties: {
          page: { size: { width: 12240, height: 15840 }, margin: { top: 640, bottom: 600, left: 864, right: 864 } },
        },
        children,
      },
    ],
  });
  fs.writeFileSync(`${out}.docx`, await D.Packer.toBuffer(doc));
}

module.exports = async (browser) => {
  const page = await browser.newPage();
  await page.setContent(html());
  await page.evaluate(() => document.fonts.ready);
  await page.pdf({ path: `${out}.pdf`, preferCSSPageSize: true, tagged: true });
  await page.close();
  if (opt.docx) await word();
};

if (require.main === module)
  (async () => {
    const browser = await require("playwright").chromium.launch();
    await module.exports(browser);
    await browser.close();
    console.log(`Wrote ${out}.pdf${opt.docx ? " and .docx" : ""}`);
  })();
