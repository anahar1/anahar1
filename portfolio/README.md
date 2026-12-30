# Scroll or Build

You scroll, it builds. Every project on the page is 3D printed on screen, bead by bead, from real toolpaths.

`public/` is the finished site. Any static host can serve it as it is.

## Add a project

1. Export the model as an STL, standing the way it should be shown, and save it as `slicer/models/my-thing.stl`. For several colors, export one file per color: `my-thing-1.stl`, `my-thing-2.stl`.
2. Add an entry to `builds` in `content/builds.json`:

   ```json
   {
     "id": "my-thing",
     "name": "My thing",
     "title": "The big headline",
     "status": "Printed",
     "text": "Two or three sentences on what it is and who it is for.",
     "made": "Materials and tools",
     "how": ["One fact on how it works.", "Another."],
     "print": "my-thing",
     "filament": ["#ff5a36", "#2440e6"],
     "view": { "turn": 25, "tilt": 25, "zoom": 1 },
     "ground": "#ffffff",
     "ink": "#17182c",
     "plate": "#e4e6ef",
     "ask": "Ask for one like this"
   }
   ```

3. Run `npm run slice`, `npm run build`, then `npm run pictures`.

After changing the résumé, run `npm run resume` and then `npm run build`, so that its link gets a new address and nobody sees a saved copy.

No model yet? Leave out `print` and the page prints the project's name instead. Not finished? `"stopAt": 0.5` stops the print halfway and shows the rest as a ghost.

## Sell something

Add a payment link, such as one from Stripe, to a build. It becomes the main button:

```json
"buy": { "label": "Buy one", "href": "https://buy.stripe.com/..." }
```

## Résumé for applications

The one on the site shows a first name only. For a full version as PDF and Word:

```bash
node tools/resume.cjs --name "Full Name" --add "Phone" --add "City, State" --docx --out ~/resume
```

## Go live

- **GitHub Pages:** copy what is in `public/` to the top of the `anahar1.github.io` repository.
- **scrollorbuild.com:** set `"domain": "scrollorbuild.com"` in `content/builds.json` and build. That updates every link and writes the `CNAME` file GitHub Pages needs. Then point the domain's DNS at GitHub Pages.

## What is where

| Path | What |
| --- | --- |
| `content/builds.json` | All projects, the handmade ones (`shelf`), jobs and the contact address |
| `content/resume.json` | The résumé. `npm run resume` turns it into the PDF on the site |
| `slicer/` | Python. Turns shapes and STL files into toolpaths (`pip install -r slicer/requirements.txt`) |
| `src/print.js` | Toolpaths to beads of plastic |
| `src/stage.js` | The plate, the toolhead, light and camera |
| `src/main.js` | Scrolling, dragging, and the print-your-name box |

The design files behind the poker case and the glasses are not in this repository, so `slice` leaves those prints as they are.

Fonts: Anybody and Atkinson Hyperlegible Next, both under the SIL Open Font License.
