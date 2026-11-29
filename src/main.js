import './style.css';
import { Viewer, fmtMM } from './viewer.js';
import { site, colourGroups, subassemblies, parts as partText, fallbackPart, mechanism } from './content.js';

const MODELS = `${import.meta.env.BASE_URL}models/`;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const manifest = await fetch(`${MODELS}manifest.json`).then((r) => r.json());
const partsByKey = Object.fromEntries(manifest.parts.map((p) => [p.key, p]));
const subsByKey = Object.fromEntries(manifest.subassemblies.map((s) => [s.key, s]));

const info = (key) => ({ ...fallbackPart(partsByKey[key]?.fusionName ?? key), ...(partText[key] ?? {}) });
const subInfo = (key) => subassemblies[key] ?? { name: subsByKey[key]?.fusionName ?? key, description: '' };
const subKeyOfInstance = (path) => manifest.subassemblies.find((s) => s.instances.includes(path))?.key;
const isFastener = (key) => info(key).kind === 'Fastener';

// ---- colours (persist per visitor) -----------------------------------------
const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {} },
};
const colours = Object.fromEntries(Object.entries(colourGroups).map(([g, c]) => [g, store.get(`colour:${g}`) || c.default]));

// ---- viewer ----------------------------------------------------------------
const viewer = new Viewer($('stage'), manifest, {
  groupOf: (key) => info(key).group,
  isMetal: (key) => !!info(key).metal,
  mechanism,
  // On the main page the model works at the subassembly level: hovering a part highlights its
  // whole subassembly and clicking opens it. Loose parts (wheels, grips, fasteners) act alone.
  // Inside a subassembly, hovering and clicking work on single parts.
  onHover: (occ, e) => {
    const tip = $('tooltip');
    if (!occ || !e) return (tip.hidden = true);
    const sub = route().view === 'assembly' && occ.parent ? subKeyOfInstance(occ.top) : null;
    if (sub) viewer.highlightParts([], [occ.top]);
    tip.hidden = false;
    tip.textContent = sub ? subInfo(sub).name : info(occ.part).name;
    const r = $('stage').getBoundingClientRect();
    tip.style.left = `${e.clientX - r.left + 14}px`;
    tip.style.top = `${e.clientY - r.top + 14}px`;
  },
  onPick: (occ) => {
    if (!occ) return;
    state.pick = occ; // so the next page zooms into the copy that was clicked
    const { view, key } = route();
    const sub = view === 'assembly' && occ.parent ? subKeyOfInstance(occ.top) : null;
    if (sub) location.hash = `#/sub/${sub}`;
    else location.hash = `#/part/${occ.part}${view === 'sub' ? `?from=${key}` : ''}`;
  },
  onMove: (status, mv) => renderMoveBar(status, mv),
});
await viewer.load((f) => ($('loadbar').style.width = `${Math.round(f * 100)}%`));
$('loading').remove();
for (const [g, hex] of Object.entries(colours)) viewer.setGroupColour(g, hex);

const state = { selected: null, ghost: false, fold: 0, folded: false, handle: 0, showBox: true };

// ---- stage controls (colour + fold), shown on every page --------------------
const fmtSigned = (mm) => `${mm > 0 ? '+' : ''}${mm} mm`;

function renderStageControls(showMotion) {
  const el = $('stage-controls');
  el.innerHTML = `
    <div class="ctl-card">
      <div class="ctl-title">Colour</div>
      ${Object.entries(colourGroups)
        .map(
          ([g, c]) => `
        <div class="colour-row" data-group="${g}">
          <label class="colour-label">${esc(c.label)}</label>
          <div class="swatches">
            ${c.swatches.map((s) => `<button class="swatch${s === colours[g] ? ' on' : ''}" style="--c:${s}" data-hex="${s}" title="${s}"></button>`).join('')}
            <label class="swatch custom" title="Pick any colour"><input type="color" value="${colours[g]}"></label>
          </div>
        </div>`,
        )
        .join('')}
    </div>
    ${
      showMotion && (viewer.hasFold || viewer.hasHandle)
        ? `<div class="ctl-card fold">
        ${viewer.hasFold ? `<div class="ctl-title">Fold</div>
        <div class="segmented" id="fold">
          <button data-folded="0" class="${state.folded ? '' : 'on'}">Open</button>
          <button data-folded="1" class="${state.folded ? 'on' : ''}">Folded</button>
        </div>` : ''}
        ${viewer.hasHandle ? `<div class="ctl-title spaced">Handle height <span class="mono" id="handle-val">${fmtSigned(state.handle)}</span></div>
        <input type="range" min="${mechanism.handle.min}" max="${mechanism.handle.max}" step="1" value="${state.handle}" id="handle">` : ''}
      </div>`
        : ''
    }`;
  // keep the model centred in the space between the sidebar card and these panels
  if (window.matchMedia('(max-width: 860px)').matches) viewer.setInsets(0, 0);
  else {
    const stage = $('stage').getBoundingClientRect();
    viewer.setInsets($('sidebar').getBoundingClientRect().right - stage.left, stage.right - el.getBoundingClientRect().left);
  }
  el.querySelectorAll('.colour-row').forEach((row) => {
    const g = row.dataset.group;
    const apply = (hex) => {
      colours[g] = hex;
      store.set(`colour:${g}`, hex);
      viewer.setGroupColour(g, hex);
      row.querySelectorAll('.swatch').forEach((b) => b.classList.toggle('on', b.dataset.hex === hex));
      row.querySelector('input[type=color]').value = hex;
    };
    row.querySelectorAll('button.swatch').forEach((b) => b.addEventListener('click', () => apply(b.dataset.hex)));
    row.querySelector('input[type=color]').addEventListener('input', (e) => apply(e.target.value));
  });
  $('fold')?.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', () => {
      state.folded = b.dataset.folded === '1';
      $('fold').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
      animateFold(state.folded ? viewer.fold.max : 0);
    }),
  );
  $('handle')?.addEventListener('input', (e) => {
    state.handle = +e.target.value;
    $('handle-val').textContent = fmtSigned(state.handle);
    viewer.setPose(state.fold, state.handle);
  });
}

// ---- moving cross tubes -----------------------------------------------------
// Selecting a cross tube pins a Move button to it. Move highlights the free hole pairs; clicking
// one moves the tube there, and Enter confirms. Cancel, or clicking anywhere else, puts it back.
function pinMoveButton(mesh) {
  const top = viewer.movableTop(mesh);
  if (!top || viewer.moving) return viewer.unpin();
  const el = document.createElement('div');
  el.className = 'pin';
  el.innerHTML = `<button class="btn primary pin-btn" title="Move" aria-label="Move"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><path d="M12,22L7.75,17.75l1.43-1.43L11,18.15V14h2v4.13l1.8-1.82l1.45,1.45L12,22ZM6.25,16.25L2,12L6.23,7.77L7.65,9.2L5.85,11H10v2H5.88L7.7,14.8L6.25,16.25Zm11.5,0l-1.43-1.43L18.15,13H14V11h4.13L16.3,9.2l1.45-1.45L22,12l-4.25,4.25ZM11,10V5.85L9.18,7.68L7.75,6.25L12,2l4.25,4.25L14.83,7.68L13,5.85V10H11Z"/></svg></button>`;
  el.querySelector('button').addEventListener('click', (e) => {
    e.stopPropagation();
    viewer.startMove(top);
  });
  viewer.pinToAssembly(el, top);
}

// While moving, Cancel and Confirm are pinned to the cross tube in place of the Move button
function renderMoveBar(status, mv) {
  if (status === 'end') {
    viewer.unpin();
    if (viewer.selected) pinMoveButton(viewer.selected);
    return;
  }
  $('tooltip').hidden = true;
  const others = mv.pairs.some((p) => p !== mv.from);
  const el = document.createElement('div');
  el.className = 'pin';
  el.innerHTML = `<div class="pin-row">
    ${others ? '' : `<span class="pin-note">No free pairs of holes</span>`}
    <button class="btn" data-act="cancel">Cancel</button>
    ${mv.pending ? `<button class="btn primary" data-act="confirm">Confirm</button>` : ''}
  </div>`;
  el.querySelectorAll('button').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      b.dataset.act === 'confirm' ? viewer.confirmMove() : viewer.cancelMove();
    }),
  );
  viewer.pinToAssembly(el, mv.asm.top);
}

window.addEventListener('keydown', (e) => {
  if (!viewer.moving || e.target.closest?.('input, textarea')) return;
  if (e.key === 'Enter') {
    e.preventDefault();
    viewer.move.pending ? viewer.confirmMove() : viewer.cancelMove();
  }
});

// The rollator is either open or folded; switching animates between the two (and can reverse
// part-way through if the other option is picked mid-fold).
let foldAnim = null;
function animateFold(target) {
  if (foldAnim) cancelAnimationFrame(foldAnim);
  const from = state.fold;
  const duration = 1100 * (Math.abs(target - from) / (viewer.fold?.max || 120)); // ms for a full fold
  const start = performance.now();
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const step = (now) => {
    const t = duration ? Math.min(1, (now - start) / duration) : 1;
    state.fold = from + (target - from) * ease(t);
    viewer.setPose(state.fold, state.handle);
    foldAnim = t < 1 ? requestAnimationFrame(step) : null;
  };
  foldAnim = requestAnimationFrame(step);
}

// ---- shared bits -----------------------------------------------------------
const inch = (mm) => (mm / 25.4).toFixed(mm < 25 ? 3 : 2);
const downloads = (key, label = '') => `
  <div class="downloads">
    <a class="btn" href="${MODELS}${key}.step" download>STEP${label}</a>
    <a class="btn" href="${MODELS}${key}.f3d" download>Fusion (.f3d)${label}</a>
  </div>`;

function partRows(occs) {
  const counts = new Map();
  for (const o of occs) counts.set(o.part, (counts.get(o.part) ?? 0) + 1);
  const rows = [...counts].map(([key, n]) => ({ key, n, ...info(key) }));
  const order = { tubes: 0, printed: 1, fixed: 2 };
  rows.sort((a, b) => (a.kind === 'Fastener') - (b.kind === 'Fastener') || order[a.group] - order[b.group] || a.name.localeCompare(b.name));
  return rows;
}

function partTable(occs, from, partsTitle = 'Parts', { bySubassembly = false } = {}) {
  const rows = partRows(occs);
  const row = (r, via = from) => `<li><a data-part="${r.key}" href="#/part/${r.key}${via ? `?from=${via}` : ''}">
              <span class="dot ${r.group}"></span><span class="name">${esc(r.name)}</span>
              <span class="meta">${esc(r.kind)}</span><span class="qty">×${r.n}</span></a></li>`;
  // one card per subassembly (its name links to its page) listing its parts, then an Attachments
  // card for the loose parts in the main assembly (grips, wheels); part counts are for the whole rollator
  const partsBySub = () => {
    const solid = occs.filter((o) => info(o.part).kind !== 'Fastener');
    const groups = [...manifest.subassemblies.map((s) => s.key), '__top'];
    const body = groups
      .map((g) => {
        let list = partRows(solid.filter((o) => (o.parent ? subKeyOfInstance(o.top) : '__top') === g));
        // loose parts: leave out any already listed under a subassembly (the rear side tubes)
        if (g === '__top') list = list.filter((r) => !solid.some((o) => o.parent && o.part === r.key));
        if (!list.length) return '';
        const head =
          g === '__top'
            ? `<div class="sub-card-head"><span class="name">Attachments</span></div>`
            : `<a class="sub-card-head" href="#/sub/${g}" data-sub="${g}"><span class="name">${esc(subInfo(g).name)}</span>
                <span class="qty">×${subsByKey[g].instances.length}</span></a>`;
        return `<div class="sub-card">${head}<ul class="list">${list.map((r) => row(r, g === '__top' ? from : g)).join('')}</ul></div>`;
      })
      .join('');
    return body ? `<h3>${partsTitle}</h3>${body}` : '';
  };
  const section = (title, list) =>
    list.length
      ? `<h3>${title}</h3><ul class="list">${list
          .map(
            (r) => `<li><a data-part="${r.key}" href="#/part/${r.key}${from ? `?from=${from}` : ''}">
              <span class="dot ${r.group}"></span><span class="name">${esc(r.name)}</span>
              <span class="meta">${esc(r.kind)}</span><span class="qty">×${r.n}</span></a></li>`,
          )
          .join('')}</ul>`
      : '';
  // fasteners: grouped by size (largest first), each group under a small size label
  const fasteners = rows.filter((r) => r.kind === 'Fastener');
  const inches = (size) => {
    const [n, d = 1] = (size.match(/[\d.]+/g) ?? [0]).map(Number); // '3/8 in' -> 0.375
    return n / d;
  };
  const sizes = [...new Set(fasteners.map((r) => r.size ?? ''))].sort((a, b) => inches(b) - inches(a));
  const fastenerList = fasteners.length
    ? `<h3>Fasteners</h3>${sizes
        .map((size) => {
          const group = fasteners.filter((r) => (r.size ?? '') === size).sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name));
          return `${size ? `<div class="size-label">${esc(size)}</div>` : ''}<ul class="list">${group
            .map(
              (r) => `<li><a data-part="${r.key}" href="#/part/${r.key}${from ? `?from=${from}` : ''}">
              <span class="dot ${r.group}"></span><span class="name">${esc(r.name)}</span>
              <span class="meta">${esc(r.kind)}</span><span class="qty">×${r.n}</span></a></li>`,
            )
            .join('')}</ul>`;
        })
        .join('')}`
    : '';
  return (bySubassembly ? partsBySub() : section(partsTitle, rows.filter((r) => r.kind !== 'Fastener'))) + fastenerList;
}

function setCrumbs(items) {
  // every page starts from Rollator (the main page); on the main page it is the only crumb
  const all = items.length ? [['Rollator', '#/'], ...items] : [['Rollator']];
  $('crumbs').innerHTML = all.map(([label, href]) => (href ? `<a href="${href}">${esc(label)}</a>` : `<span>${esc(label)}</span>`)).join('<i>/</i>');
}

function renderSelection() {
  const box = $('selection');
  if (!box) return;
  const occ = state.selected;
  if (!occ) return (box.innerHTML = '');
  const sub = occ.parent ? subKeyOfInstance(occ.top) : null;
  box.innerHTML = `
    <div class="selection">
      <div class="sel-label">Selected</div>
      <div class="sel-name">${esc(info(occ.part).name)}</div>
      <div class="sel-actions">
        <a class="btn primary" href="#/part/${occ.part}${sub ? `?from=${sub}` : ''}">Open part</a>
        ${sub && route().view !== 'sub' ? `<a class="btn" href="#/sub/${sub}">Open ${esc(subInfo(sub).name.toLowerCase())}</a>` : ''}
      </div>
    </div>`;
}

// ---- pages -----------------------------------------------------------------
function pageAssembly() {
  setCrumbs([]); // just "Rollator", as the current page
  viewer.setPose(state.fold, state.handle);
  renderStageControls(true); // first, so the model is framed beside the panels
  viewer.showAssembly();
  const instances = manifest.occurrences.filter((o) => o.visible !== false);
  $('panel').innerHTML = `
    <div id="selection"></div>
    <h3>Download Full Assembly</h3>
    ${downloads('full-assembly')}
    <h3>Explore Subassemblies and Parts</h3>
    ${featureTree(instances)}`;
  renderSelection();
}

// ---- parts cards (main page) ----------------------------------------------------
// One card per subassembly (its name, in a pill, links to its page), then Attachments (loose parts
// in the main assembly) and Fasteners by size. Part counts are for the whole rollator.
function featureTree(occs) {
  const solid = occs.filter((o) => info(o.part).kind !== 'Fastener');
  const fasteners = occs.filter((o) => info(o.part).kind === 'Fastener');
  const leaf = (r, via) => `<li><a class="tnode" data-part="${r.key}" href="#/part/${r.key}${via ? `?from=${via}` : ''}">
      <span class="tlabel">${esc(r.name)}</span>
      <span class="tqty">×${r.n}</span></a></li>`;
  const card = (head, items, sub) =>
    `<div class="sub-card tree-card"${sub ? ` data-sub="${sub}"` : ''}>${head}<ul class="tlist">${items}</ul></div>`;
  const subs = manifest.subassemblies
    .map((s) => {
      const rows = partRows(solid.filter((o) => o.parent && subKeyOfInstance(o.top) === s.key));
      if (!rows.length) return '';
      return card(
        `<a class="card-pill" href="#/sub/${s.key}" data-sub="${s.key}">${esc(subInfo(s.key).name)}<span class="qty">×${s.instances.length}</span><span class="chev">›</span></a>`,
        rows.map((r) => leaf(r, s.key)).join(''),
        s.key,
      );
    })
    .join('');
  const loose = partRows(solid.filter((o) => !o.parent)).filter((r) => !solid.some((o) => o.parent && o.part === r.key));
  const attachments = loose.length
    ? card(`<span class="card-pill">Attachments</span>`, loose.map((r) => leaf(r)).join(''))
    : '';
  const inches = (size) => {
    const [n, d = 1] = (size.match(/[\d.]+/g) ?? [0]).map(Number);
    return n / d;
  };
  const frows = partRows(fasteners);
  const sizes = [...new Set(frows.map((r) => r.size ?? ''))].sort((a, b) => inches(b) - inches(a));
  const fastenerCard = frows.length
    ? card(
        `<span class="card-pill">Fasteners</span>`,
        sizes
          .map(
            (size) => `<li><div class="tnode tgroup"><span class="tlabel">${esc(size || 'Other')}</span></div><ul class="tlist">${frows
              .filter((r) => (r.size ?? '') === size)
              .sort((a, b) => (a.order ?? 99) - (b.order ?? 99) || a.name.localeCompare(b.name))
              .map((r) => leaf(r))
              .join('')}</ul></li>`,
          )
          .join(''),
      )
    : '';
  return subs + attachments + fastenerCard;
}

function pageSub(key) {
  const sub = subsByKey[key];
  if (!sub) return pageAssembly();
  const t = subInfo(key);
  setCrumbs([[t.name]]);
  viewer.setPose(state.fold, state.handle);
  renderStageControls(true);
  // the copy that was clicked in the model, otherwise the first one
  state.subInstance = state.pick && sub.instances.includes(state.pick.top) ? state.pick.top : sub.instances[0];
  state.pick = null;
  const members = viewer.showSubassembly(state.subInstance, state.ghost);
  $('panel').innerHTML = `
    <div class="kicker">Subassembly · ×${sub.instances.length} in the rollator</div>
    <h1>${esc(t.name)}</h1>
    <p class="lede">${esc(t.description)}</p>
    <div id="selection"></div>
    ${downloads(key)}
    <label class="toggle"><input type="checkbox" id="ghost" ${state.ghost ? 'checked' : ''}> Show the rest of the rollator</label>
    ${partTable(members, key)}`;
  $('ghost').addEventListener('change', (e) => {
    state.ghost = e.target.checked;
    viewer.showSubassembly(state.subInstance, state.ghost);
  });
  renderSelection();
}

function pagePart(key, from) {
  const p = partsByKey[key];
  if (!p) return pageAssembly();
  const t = info(key);
  setCrumbs([...(from && subsByKey[from] ? [[subInfo(from).name, `#/sub/${from}`]] : []), [t.name]]);
  renderStageControls(false);
  // the copy that was clicked, else the one in the subassembly we came from, else the first
  const occsOfPart = manifest.occurrences.filter((o) => o.part === key && o.visible !== false);
  state.partPath =
    (state.pick?.part === key && state.pick.path) ||
    (from && occsOfPart.find((o) => o.top === state.subInstance && subsByKey[from]?.instances.includes(o.top))?.path) ||
    (from && occsOfPart.find((o) => subsByKey[from]?.instances.includes(o.top))?.path) ||
    occsOfPart[0]?.path;
  state.pick = null;
  viewer.showPart(key, { showBox: state.showBox, path: state.partPath });

  const occs = manifest.occurrences.filter((o) => o.part === key);
  const usedIn = new Map();
  for (const o of occs) {
    const sk = o.parent ? subKeyOfInstance(o.top) : null;
    const k = sk ?? '__top';
    usedIn.set(k, (usedIn.get(k) ?? 0) + 1);
  }
  const groupLabel = t.group === 'fixed' ? 'Keeps its own colour' : `Follows the ${colourGroups[t.group].label.toLowerCase()} colour`;
  const [x, y, z] = p.size;
  $('panel').innerHTML = `
    <div class="kicker"><span class="dot ${t.group}"></span>${esc(t.kind)} · ${groupLabel}</div>
    <h1>${esc(t.name)}</h1>
    ${t.description ? `<p class="lede">${esc(t.description)}</p>` : ''}
    ${downloads(key)}
    <h3>Dimensions <span class="sub">overall, in the part's own axes</span></h3>
    <table class="dims">
      <tr><th>X</th><td>${fmtMM(x)}</td><td class="in">${inch(x)} in</td></tr>
      <tr><th>Y</th><td>${fmtMM(y)}</td><td class="in">${inch(y)} in</td></tr>
      <tr><th>Z</th><td>${fmtMM(z)}</td><td class="in">${inch(z)} in</td></tr>
      <tr><th>Volume</th><td colspan="2">${p.volumeCm3.toFixed(1)} cm³</td></tr>
    </table>
    <label class="toggle"><input type="checkbox" id="showbox" ${state.showBox ? 'checked' : ''}> Show dimension box</label>
    <h3>Material</h3>
    <p>${esc(t.material || '—')}</p>
    <h3>Used in</h3>
    <ul class="list">
      ${[...usedIn]
        .map(([k, n]) =>
          k === '__top'
            ? `<li><a href="#/"><span class="name">Main assembly</span><span class="qty">×${n}</span></a></li>`
            : `<li><a href="#/sub/${k}"><span class="name">${esc(subInfo(k).name)}</span><span class="meta">×${subsByKey[k].instances.length} in rollator</span><span class="qty">×${n}</span></a></li>`,
        )
        .join('')}
    </ul>
    <p class="count">${occs.length} in the full rollator.</p>
    <details class="fusion"><summary>Fusion details</summary>
      <dl><dt>Component</dt><dd>${esc(p.fusionName)}</dd><dt>Part number</dt><dd>${esc(p.partNumber)}</dd><dt>Bodies</dt><dd>${p.bodies}</dd></dl>
    </details>`;
  $('showbox').addEventListener('change', (e) => {
    state.showBox = e.target.checked;
    viewer.showPart(key, { showBox: state.showBox, path: state.partPath });
  });
}

// ---- router ----------------------------------------------------------------
function route() {
  const [path, query] = location.hash.replace(/^#/, '').split('?');
  const [, view, key] = path.split('/');
  return { view: view || 'assembly', key, from: new URLSearchParams(query).get('from') };
}

function render() {
  const { view, key, from } = route();
  state.selected = null;
  viewer.cancelMove();
  viewer.unpin();
  viewer.select(null);
  $('tooltip').hidden = true;
  hideFlyout(true);
  if (view === 'sub') pageSub(key);
  else if (view === 'part') pagePart(key, from);
  else pageAssembly();
  $('panel').scrollTop = 0;
}

// hovering a row in the panel highlights that part (or subassembly) in the model
$('panel').addEventListener('mouseover', (e) => {
  const a = e.target.closest('a[data-part], [data-sub]');
  if (!a) return;
  if (a.dataset.part) viewer.highlightParts([a.dataset.part]);
  else viewer.highlightParts([], subsByKey[a.dataset.sub]?.instances ?? []);
});
$('panel').addEventListener('mouseout', (e) => {
  const a = e.target.closest('a[data-part], [data-sub]');
  if (a && !a.contains(e.relatedTarget)) viewer.highlightParts();
});

// ---- parts flyout ---------------------------------------------------------------
// Subassembly cards stay closed in the list. Hovering one shows its parts in a panel floating just
// right of the sidebar, so nothing in the list moves. The pointer can travel into the panel to
// hover or click a part; the panel closes shortly after the pointer leaves both.
const fly = $('flyout');
let flyCard = null;
let flyTimer = null;
function showFlyout(card) {
  clearTimeout(flyTimer);
  if (flyCard === card) return;
  flyCard?.classList.remove('flying');
  flyCard = card;
  card.classList.add('flying');
  const sub = card.dataset.sub;
  fly.dataset.sub = sub;
  fly.innerHTML = `<a class="fly-title" href="#/sub/${sub}" data-sub="${sub}">${esc(subInfo(sub).name)}<span class="qty">×${subsByKey[sub].instances.length}</span></a>${card.querySelector('.tlist').outerHTML}`;
  fly.hidden = false;
  const r = card.getBoundingClientRect();
  fly.style.left = `${$('sidebar').getBoundingClientRect().right + 10}px`;
  fly.style.top = `${Math.max(16, Math.min(r.top, window.innerHeight - fly.offsetHeight - 16))}px`;
}
function hideFlyout(now = false) {
  clearTimeout(flyTimer);
  const close = () => {
    fly.hidden = true;
    flyCard?.classList.remove('flying');
    flyCard = null;
  };
  if (now) close();
  else flyTimer = setTimeout(close, 180);
}
$('panel').addEventListener('mouseover', (e) => {
  const card = e.target.closest('.tree-card[data-sub]');
  if (card) showFlyout(card);
  else hideFlyout();
});
$('sidebar').addEventListener('mouseleave', () => hideFlyout());
$('panel').addEventListener('scroll', () => hideFlyout(true));
fly.addEventListener('mouseenter', () => clearTimeout(flyTimer));
fly.addEventListener('mouseleave', () => {
  hideFlyout();
  viewer.highlightParts();
});
// in the panel: a part row highlights that part; anywhere else, the whole subassembly
fly.addEventListener('mouseover', (e) => {
  const a = e.target.closest('a[data-part]');
  if (a) viewer.highlightParts([a.dataset.part]);
  else viewer.highlightParts([], subsByKey[fly.dataset.sub]?.instances ?? []);
});

// a subassembly card opens its subassembly when clicked anywhere except on one of its parts
$('panel').addEventListener('click', (e) => {
  const card = e.target.closest('.tree-card[data-sub]');
  if (card && !e.target.closest('a')) location.hash = `#/sub/${card.dataset.sub}`;
});

window.addEventListener('hashchange', render);
render();
