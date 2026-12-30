import * as THREE from "three";
import { start, Stage } from "./stage.js";
import { Print, decode, type } from "./print.js";

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const data = JSON.parse($("#prints").textContent);

// --- What is on each stage -----------------------------------------------------

const files = new Map();
const load = (path, as) => {
  if (!files.has(path))
    files.set(
      path,
      fetch(path).then((r) => (r.ok ? r[as]() : Promise.reject(new Error(path)))),
    );
  return files.get(path);
};
const font = () => load(data.letters, "json");
const clean = (text) =>
  text
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z0-9&!?.' -]/g, "");

const makers = {
  async words(el, colour) {
    const f = await font();
    const narrow = el.clientWidth < 700;
    const lines = (narrow && el.dataset.narrow ? el.dataset.narrow : el.dataset.words).split("|");
    return new Print(type(f, lines, { align: el.dataset.align }), f.ratio, [colour]);
  },
  async model(el) {
    const m = data.prints[el.dataset.print];
    return new Print(decode(await load(m.file, "arrayBuffer")), m.ratio, m.colours, {
      ghost: Boolean(el.dataset.stop),
    });
  },
};

class Build {
  constructor(el) {
    this.el = el;
    this.canvas = $("canvas", el);
    this.timed = el.dataset.mode === "timed";
    this.small = el.classList.contains("small");
    this.stop = Number(el.dataset.stop) || 1;
    this.stage = new Stage(this.canvas, {
      plate: el.dataset.plate,
      view: JSON.parse(el.dataset.view || "{}"),
      flat: Boolean(el.dataset.words),
      small: this.small,
    });
    this.progress = 0;
    this.time = 0;
    this.seconds = Number(el.dataset.seconds) || 5;
    this.speed = 0;
    this.throw = 0;
    this.near = false;
    this.dirty = true;
    this.head = new THREE.Vector3(0, 40, 0);
    this.goal = new THREE.Vector3();
    this.drag();
  }

  async fill() {
    if (this.filling) return this.filling;
    this.filling = (this.el.dataset.words ? makers.words(this.el, this.el.dataset.colour) : makers.model(this.el)).then(
      (print) => {
        this.stage.load(print);
        this.head.set(0, this.stage.size.y + 30, 0);
        this.dirty = true;
        this.el.classList.add("ready");
      },
    );
    return this.filling;
  }

  reprint() {
    this.filling = null;
    this.progress = this.time = 0;
    return this.fill();
  }

  // Scrolling is the feed rate: the print is done when the section has settled.
  target() {
    if (still) return this.stop;
    if (this.timed) return this.time;
    const h = innerHeight;
    const { top } = this.el.getBoundingClientRect();
    if (this.small) return clamp((h * 0.96 - top) / (h * 0.42));
    const done = top - this.el.parentElement.getBoundingClientRect().top + h * 0.06;
    return clamp((h * 0.86 - top) / (h * 0.86 - Math.min(done, h * 0.4))) * this.stop;
  }

  step(dt, now) {
    if (!this.stage.print) return false;
    const before = this.progress;
    if (still) this.progress = this.stop;
    else if (this.timed) {
      this.time = clamp(this.time + dt / this.seconds);
      const t = this.time;
      // the first layer goes down slowly, as it should
      const first = this.stage.print.strata[0].to / this.stage.print.length;
      this.progress = t < 0.42 ? first * (t / 0.42) : first + (1 - first) * ((t - 0.42) / 0.58) ** 1.25;
    } else {
      const want = this.target();
      const most = dt / 1.5;
      this.progress += clamp((want - this.progress) * (1 - Math.exp(-dt * 9)), -most * 1.6, most);
      if (Math.abs(want - this.progress) < 0.0004) this.progress = want;
    }
    this.speed = Math.abs(this.progress - before);
    const { print, size } = this.stage;
    if (this.speed || this.dirty) print.set(this.progress);

    // toolhead: on the job while it prints, parked out of sight when it is done
    const working = !still && this.progress > 0.0005 && this.progress < this.stop - 0.0005;
    const jump = this.speed * print.length;
    if (working) {
      if (jump > 14) print.calm(this.progress, now / (this.timed ? 900 : 1300), this.goal);
      else this.goal.copy(print.tip);
      this.goal.add(print.position);
      this.goal.y += print.shared ? this.stage.print.position.y + 0.3 : 0;
    } else this.goal.set(this.head.x, size.y + this.stage.radius * 3.2, this.head.z);
    const follow = 1 - Math.exp(-dt * (working ? (jump > 14 ? 16 : 60) : 2.6));
    const moved = this.goal.distanceTo(this.head) > 0.05;
    this.head.lerp(this.goal, still ? 1 : follow);
    this.stage.head.position.copy(this.head);
    this.stage.head.visible = !still && this.head.y < size.y + this.stage.radius * 2.6;
    print.shared.uWarm.value = working ? 1 : Math.max(0, print.shared.uWarm.value - dt * 1.4);

    // the plate turns a little as it comes in, and keeps the visitor's own push
    if (Math.abs(this.throw) > 0.0002) {
      this.stage.spin += this.throw;
      this.throw *= Math.exp(-dt * 3.4);
      this.dirty = true;
    }
    if (!this.timed && !still) {
      const r = this.el.getBoundingClientRect();
      const lean = clamp((r.top + r.height / 2) / innerHeight - 0.5, -1, 1) * 0.55;
      if (Math.abs(lean - (this.lean ?? 9)) > 0.0005) {
        this.stage.spin += lean - (this.lean ?? lean);
        this.lean = lean;
        this.dirty = true;
      }
    }
    const busy =
      this.dirty || this.speed > 0 || (moved && this.stage.head.visible) || (print.shared.uWarm.value > 0 && !working);
    this.dirty = false;
    if (busy) this.stage.draw();
    return busy;
  }

  drag() {
    let last = null;
    this.canvas.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      last = { x: e.clientX, t: e.timeStamp };
      this.throw = 0;
      this.canvas.setPointerCapture(e.pointerId);
      this.canvas.classList.add("held");
    });
    this.canvas.addEventListener("pointermove", (e) => {
      if (!last) return;
      const d = ((e.clientX - last.x) / this.canvas.clientWidth) * (this.stage.flat ? 1.6 : 4.6);
      this.stage.spin += d;
      this.throw = still ? 0 : (d / Math.max(8, e.timeStamp - last.t)) * 16 * 0.6;
      last = { x: e.clientX, t: e.timeStamp };
      this.dirty = true;
      wake();
    });
    const drop = (e) => {
      if (last && e.timeStamp - last.t > 90) this.throw = 0;
      last = null;
      this.canvas.classList.remove("held");
      wake();
    };
    this.canvas.addEventListener("pointerup", drop);
    this.canvas.addEventListener("pointercancel", drop);
    this.canvas.addEventListener("keydown", (e) => {
      const by = { ArrowLeft: -0.25, ArrowRight: 0.25 }[e.key];
      if (!by) return;
      e.preventDefault();
      this.stage.spin += by;
      this.dirty = true;
      wake();
    });
  }
}

// --- One loop, asleep unless something on screen is moving ------------------------

let builds = [];
let ticking = false;
let last = 0;
function wake() {
  if (ticking) return;
  ticking = true;
  last = performance.now();
  requestAnimationFrame(tick);
}
function tick(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
  last = now;
  let busy = false;
  for (const b of builds) if (b.near) busy = b.step(dt, now) || (b.timed && b.time < 1 && b.stage.print) || busy;
  if (busy) requestAnimationFrame(tick);
  else ticking = false;
}

function fallback() {
  document.documentElement.classList.add("flat");
  for (const el of $$("[data-poster]")) {
    const img = new Image();
    img.src = el.dataset.poster;
    img.alt = "";
    el.append(img);
  }
}

try {
  start();
  builds = $$(".stage").map((el) => new Build(el));
  // fetch and build the geometry a screen ahead, draw only what can be seen
  const ahead = new IntersectionObserver(
    (entries) => {
      for (const e of entries)
        if (e.isIntersecting) {
          ahead.unobserve(e.target);
          builds
            .find((b) => b.el === e.target)
            .fill()
            .then(wake)
            .catch(console.error);
        }
    },
    { rootMargin: "110% 0px" },
  );
  const seen = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        const b = builds.find((x) => x.el === e.target);
        b.near = e.isIntersecting;
        b.dirty = true;
      }
      wake();
    },
    { rootMargin: "12% 0px" },
  );
  for (const b of builds) {
    ahead.observe(b.el);
    seen.observe(b.el);
  }
  addEventListener("scroll", wake, { passive: true });
  let narrow = innerWidth < 700;
  new ResizeObserver(() => {
    for (const b of builds) b.dirty = b.stage.resize() || b.dirty;
    if (narrow !== innerWidth < 700) {
      narrow = !narrow;
      builds.filter((b) => b.el.dataset.narrow && b.stage.print).forEach((b) => b.reprint().then(wake));
    }
    wake();
  }).observe(document.documentElement);
} catch (error) {
  console.warn("No WebGL, showing pictures instead.", error);
  fallback();
}

// --- Your turn ---------------------------------------------------------------------

const form = $("#yours");
const word = $("#word");
form?.addEventListener("submit", (e) => {
  e.preventDefault();
  const text = clean(word.value).trim();
  const note = $("#word-note");
  if (!text) {
    note.textContent = "Type a letter or a number first.";
    word.focus();
    return;
  }
  note.textContent = "";
  const b = builds.find((x) => x.el.id === "yours-stage");
  if (!b) return;
  b.el.dataset.words = text;
  b.canvas.setAttribute("aria-label", `The word ${text}, 3D printed`);
  b.stage.spin = 0;
  b.reprint().then(wake);
  if (innerWidth < 760) word.blur();
});

// --- Header and list of builds --------------------------------------------------------

const header = $(".top");
const worlds = $$("[data-ink]");
const tint = () => {
  const y = header.offsetHeight / 2;
  const here = worlds.findLast((w) => w.getBoundingClientRect().top <= y) ?? worlds[0];
  header.style.color = here.dataset.ink;
  header.style.backgroundColor = getComputedStyle(here).backgroundColor;
};
addEventListener("scroll", tint, { passive: true });
addEventListener("resize", tint);
tint();

const list = $("#list");
$$("[data-list]").forEach((b) => b.addEventListener("click", () => list.showModal()));
list.addEventListener("click", (e) => {
  if (e.target === list || e.target.closest("a, button")) list.close();
});
