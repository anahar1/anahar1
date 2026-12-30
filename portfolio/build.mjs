// content/builds.json + src/ → public/. Run with `npm run build`.
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { buildSync } from "esbuild";

const at = (p) => new URL(p, import.meta.url);
const read = (p) => readFileSync(at(p), "utf8");
const content = JSON.parse(read("content/builds.json"));
const prints = JSON.parse(read("public/assets/prints/prints.json"));
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// A tag made from what is in a file gives every change a new address, so
// nobody sees an old copy that their browser kept.
const versioned = (file) => {
  const tag = createHash("sha256")
    .update(readFileSync(at(`public/${file}`)))
    .digest("hex");
  return `${file}?v=${tag.slice(0, 8)}`;
};
const url = content.domain ? `https://${content.domain}/` : content.url;

const outside = (href) => (/^https?:/.test(href) ? ' target="_blank" rel="noopener"' : "");
const link = (l) => `<a class="button" href="${esc(l.href)}"${outside(l.href)}>${esc(l.label)}</a>`;

// `print` names a sliced model. Without one, a build prints its own name.
function stage(b) {
  const poster = `assets/posters/${b.id}.webp`;
  const what = b.print
    ? `data-print="${esc(b.print)}"${b.stopAt ? ` data-stop="${b.stopAt}"` : ""}`
    : `data-words="${esc(b.word ?? b.name).toUpperCase()}" data-align="center" data-colour="${esc(b.filament?.[0] ?? "#f4f6fa")}"`;
  if (b.print && !prints[b.print]) throw new Error(`No sliced print "${b.print}" for ${b.id}. Run: npm run slice`);
  const view = b.view ?? (b.print ? {} : { tilt: 48 });
  return `<div class="stage" ${what} data-plate="${esc(b.plate ?? b.ground)}" data-view="${esc(JSON.stringify(view))}" data-poster="${poster}">
        <canvas tabindex="0" role="img" aria-label="${esc(b.name)}, 3D printed layer by layer. Drag or use the arrow keys to turn it."></canvas>
        <noscript><img src="${poster}" alt="${esc(b.name)}" /></noscript>
      </div>`;
}

// Money first, then a question, then links. `buy` takes a payment link:
// { "label": "Buy one, ₹4,999", "href": "https://buy.stripe.com/..." }
function actions(b) {
  const all = [];
  if (b.buy) all.push(link(b.buy));
  for (const l of b.links ?? []) all.push(link(l));
  if (b.ask)
    all.push(
      `<a class="button${all.length ? " quiet" : ""}" href="mailto:${esc(content.email)}?subject=${encodeURIComponent(`${b.name}: ${b.ask}`)}">${esc(b.ask)}</a>`,
    );
  return all.length ? `\n        <p class="links">${all.join(" ")}</p>` : "";
}
const how = (b) =>
  b.how
    ? `\n        <details><summary>How it works</summary><ul>${b.how.map((h) => `<li>${esc(h)}</li>`).join("")}</ul></details>`
    : "";

const build = (b) => `
    <section class="build" id="${esc(b.id)}" data-ink="${esc(b.ink)}" style="--ground: ${esc(b.ground)}; --ink: ${esc(b.ink)}">
      ${stage(b)}
      <h2>${esc(b.title)}</h2>
      <div class="copy">
        <p>${esc(b.text)}</p>
        <dl>
          <div><dt>Status</dt><dd>${esc(b.status)}</dd></div>${b.made ? `\n          <div><dt>Made with</dt><dd>${esc(b.made)}</dd></div>` : ""}
        </dl>${how(b)}${actions(b)}${
          b.shot
            ? `\n        <a class="shot" href="${esc(b.shot.src)}"><img src="${esc(b.shot.src)}" alt="${esc(b.shot.alt)}" width="${b.shot.width}" height="${b.shot.height}" loading="lazy" /></a>`
            : ""
        }
      </div>
    </section>`;

const shelf = (s) => `<li>
            ${stage({ ...s, id: s.print }).replace('class="stage"', 'class="stage small"')}
            <div class="note">
              <h3>${esc(s.name)}</h3>
              <span class="year">${esc(s.year)}</span>
              <p>${esc(s.text)}</p>
              <p class="made">${esc(s.made)}</p>${s.href ? `\n              <a href="${esc(s.href)}"${outside(s.href)}>${esc(s.link)}<span class="hide">: ${esc(s.name)}</span></a>` : ""}
            </div>
          </li>`;
const job = (j) =>
  `<li><h3>${esc(j.role)}</h3><p class="where">${esc(j.place)}, ${esc(j.when)}</p><p>${esc(j.text)}</p></li>`;
const entry = (b) =>
  `<li><a href="#${esc(b.id)}"><i style="background: ${esc(b.ground)}"></i><b>${esc(b.name)}</b><span>${esc(b.status)}</span></a></li>`;

const used = {};
for (const [name, p] of Object.entries(prints))
  used[name] = { file: versioned(`assets/prints/${name}.bin`), ratio: p.ratio, colours: p.colours };

const slots = {
  url,
  email: content.email,
  builds: content.builds.map(build).join("\n"),
  shelf: content.shelf.map(shelf).join("\n          "),
  work: content.work.map(job).join("\n          "),
  list: content.builds.map(entry).join("\n        "),
  prints: JSON.stringify({ letters: versioned("assets/prints/letters.json"), prints: used }).replace(/</g, "\\u003c"),
};
let html = read("src/index.html");
html = html.replace(/\{\{(\w+)\}\}/g, (_, k) => {
  if (!(k in slots)) throw new Error(`Unknown slot ${k}`);
  return slots[k];
});
cpSync(at("src/style.css"), at("public/assets/style.css"));

buildSync({
  entryPoints: [at("src/main.js").pathname],
  outfile: at("public/assets/site.js").pathname,
  bundle: true,
  minify: true,
  format: "esm",
  target: "es2022",
  legalComments: "linked",
});

html = html.replace(
  /(href|src)="(assets\/(?:style\.css|site\.js|prints\/letters\.json)|Anish-Resume\.pdf)"/g,
  (whole, key, file) => (existsSync(at(`public/${file}`)) ? `${key}="${versioned(file)}"` : whole),
);
writeFileSync(at("public/index.html"), html);

// GitHub Pages serves a custom domain when this file is present.
if (content.domain) writeFileSync(at("public/CNAME"), content.domain + "\n");
else if (existsSync(at("public/CNAME"))) rmSync(at("public/CNAME"));
console.log(`Built ${content.builds.length} builds for ${url}`);
