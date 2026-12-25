'use strict';
/* Revisión INR: anotar con Apple Pencil los PDF de la tesis y de la bibliografía.
   Los documentos se leen de dos repositorios privados de GitHub con una llave que
   se guarda solo en este dispositivo. Las anotaciones se guardan como JSON en el
   repositorio de la tesis, dentro de DIR_ANOT, sin tocar los documentos originales. */

const CONFIG = {
  dueno: 'epifaniogarciahirp-pixel',
  repos: { tesis: 'INR', biblio: 'INR-bibliografia' },
  dirAnot: '05 Redaccion/revisiones_ipad',
};
const CATEGORIAS = [
  ['corregir', 'Corregir', '#d92d20'], ['duda', 'Duda', '#1570ef'], ['figura', 'Figura', '#079455'],
  ['cita', 'Cita', '#7a3ff2'], ['reescribir', 'Reescribir', '#e8730c'], ['eliminar', 'Eliminar', '#475467'],
  ['conforme', 'Conforme', '#c99700'],
];
const COLORES = Object.fromEntries(CATEGORIAS.map(c => [c[0], c[2]]));
const ZOOMS = [1, 1.5, 2, 3];
const $ = s => document.querySelector(s);

let herramienta = 'pluma', categoria = 'corregir', conDedo = false;
let token = leerLocal('gh-token') || '';
const historial = [];              // para deshacer: [visor, página]

function leerLocal(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
function escribirLocal(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } }
function estado(t) { $('#estado').textContent = t; }

/* ---------- GitHub ---------- */
const ruta = p => p.split('/').map(encodeURIComponent).join('/');
const aBase64 = s => { const b = new TextEncoder().encode(s); let r = ''; for (let i = 0; i < b.length; i += 0x8000) r += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(r); };
const deBase64 = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\s/g, '')), c => c.charCodeAt(0)));

async function gh(camino, opc = {}) {
  if (!token) { pedirLlave(); throw new Error('Falta la llave de GitHub'); }
  const r = await fetch('https://api.github.com' + camino, {
    method: opc.method || 'GET', body: opc.body, cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28',
               Accept: opc.crudo ? 'application/vnd.github.raw+json' : 'application/vnd.github+json' },
  });
  if (!r.ok && !(opc.permitir404 && r.status === 404)) {
    const e = new Error(r.status === 401 ? 'La llave no es válida o venció' :
      r.status === 403 ? 'La llave no tiene permiso para esto' :
      r.status === 404 ? 'No se encontró en GitHub (revisa que la llave incluya el repositorio)' : 'GitHub respondió ' + r.status);
    e.status = r.status; throw e;
  }
  return r;
}
const arboles = {};
async function arbol(repo, refrescar) {
  if (arboles[repo] && !refrescar) return arboles[repo];
  const base = `/repos/${CONFIG.dueno}/${repo}`;
  const info = await (await gh(base)).json();
  const t = await (await gh(`${base}/git/trees/${encodeURIComponent(info.default_branch)}?recursive=1`)).json();
  return arboles[repo] = t.tree.filter(x => x.type === 'blob').map(x => x.path);
}
const rutaAnot = (repo, doc) => `${CONFIG.dirAnot}/${repo}/${doc}.json`;
const urlAnot = (repo, doc) => `/repos/${CONFIG.dueno}/${CONFIG.repos.tesis}/contents/${ruta(rutaAnot(repo, doc))}`;

async function bajarAnot(repo, doc) {
  const r = await gh(urlAnot(repo, doc), { permitir404: true });
  if (r.status === 404) return null;
  const j = await r.json();
  let texto;
  if (j.content) texto = deBase64(j.content);
  else texto = await (await gh(urlAnot(repo, doc), { crudo: true })).text();   // archivos de más de 1 MB
  return { sha: j.sha, datos: JSON.parse(texto) };
}
async function subirAnot(repo, doc, datos, sha) {
  const cuerpo = s => JSON.stringify({ message: `Revisión iPad: ${doc.split('/').pop()}`, content: aBase64(JSON.stringify(datos)), ...(s ? { sha: s } : {}) });
  try {
    return (await (await gh(urlAnot(repo, doc), { method: 'PUT', body: cuerpo(sha) })).json()).content.sha;
  } catch (e) {
    if (e.status !== 409 && e.status !== 422) throw e;
    // El archivo cambió o ya existía en GitHub: se toma su versión actual y se reintenta una vez.
    const r = await gh(urlAnot(repo, doc), { permitir404: true });
    const actual = r.status === 404 ? null : (await r.json()).sha;
    return (await (await gh(urlAnot(repo, doc), { method: 'PUT', body: cuerpo(actual) })).json()).content.sha;
  }
}

/* ---------- Dibujo ---------- */
function dibujarTrazo(ctx, W, t) {
  const p = t.p; if (!p || !p.length) return;
  ctx.lineCap = ctx.lineJoin = 'round'; ctx.strokeStyle = ctx.fillStyle = COLORES[t.c] || '#d92d20';
  if (t.h === 'seccion') {
    const a = p[0], b = p[p.length - 1], x = Math.min(a[0], b[0]) * W, y = Math.min(a[1], b[1]) * W;
    const w = Math.abs(a[0] - b[0]) * W, h = Math.abs(a[1] - b[1]) * W;
    ctx.globalAlpha = .13; ctx.fillRect(x, y, w, h); ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1.5, W * .002); ctx.strokeRect(x, y, w, h); ctx.fillRect(x - W * .006, y, W * .006, h); return;
  }
  if (t.h === 'nota') {
    const x = p[0][0] * W, y = p[0][1] * W, f = Math.max(10, W * .017), ancho = W * .3;
    ctx.font = `${f}px -apple-system, system-ui, sans-serif`;
    const lineas = []; let l = '';
    for (const pal of String(t.txt || '').split(/\s+/)) {
      if (l && ctx.measureText(l + ' ' + pal).width > ancho) { lineas.push(l); l = pal; } else l = l ? l + ' ' + pal : pal;
    }
    if (l) lineas.push(l);
    const w = Math.min(ancho, Math.max(...lineas.map(s => ctx.measureText(s).width))) + f, h = lineas.length * f * 1.3 + f * .6;
    const x0 = Math.min(x + f * .6, W - w - 2);
    ctx.globalAlpha = .95; ctx.fillStyle = '#fffbe6'; ctx.fillRect(x0, y, w, h); ctx.globalAlpha = 1;
    ctx.lineWidth = Math.max(1, W * .0015); ctx.strokeRect(x0, y, w, h);
    ctx.fillStyle = COLORES[t.c]; ctx.beginPath(); ctx.arc(x, y, f * .45, 0, 7); ctx.fill();
    ctx.fillStyle = '#111'; ctx.textBaseline = 'top';
    lineas.forEach((s, i) => ctx.fillText(s, x0 + f * .5, y + f * .35 + i * f * 1.3));
    return;
  }
  if (t.h === 'resaltar') {
    ctx.globalAlpha = .28; ctx.lineWidth = W * .022; ctx.beginPath();
    ctx.moveTo(p[0][0] * W, p[0][1] * W); for (const q of p) ctx.lineTo(q[0] * W, q[1] * W);
    ctx.stroke(); ctx.globalAlpha = 1; return;
  }
  const ancho = q => W * .0016 * (0.6 + 2.2 * q[2]);
  if (p.length === 1) { ctx.beginPath(); ctx.arc(p[0][0] * W, p[0][1] * W, ancho(p[0]) / 2, 0, 7); ctx.fill(); return; }
  for (let i = 1; i < p.length; i++) {
    ctx.lineWidth = (ancho(p[i - 1]) + ancho(p[i])) / 2; ctx.beginPath();
    ctx.moveTo(p[i - 1][0] * W, p[i - 1][1] * W); ctx.lineTo(p[i][0] * W, p[i][1] * W); ctx.stroke();
  }
}
function tocaTrazo(t, q) {
  if (t.h === 'seccion') {
    const a = t.p[0], b = t.p[t.p.length - 1];
    return q[0] >= Math.min(a[0], b[0]) && q[0] <= Math.max(a[0], b[0]) && q[1] >= Math.min(a[1], b[1]) && q[1] <= Math.max(a[1], b[1]);
  }
  const tol = t.h === 'nota' ? 0.03 : 0.012;
  return t.p.some(a => Math.hypot(a[0] - q[0], a[1] - q[1]) < tol);
}

/* ---------- Visor de un documento ---------- */
class Visor {
  constructor(el, clave) {
    this.el = el; this.clave = clave; this.scroll = el.querySelector('.scroll'); this.titulo = el.querySelector('.titulo');
    this.zoom = 0; this.pdf = null; this.repo = null; this.doc = null; this.anot = null; this.sha = null; this.sucio = false; this.turno = 0;
    this.obs = new IntersectionObserver(es => es.forEach(e => { e.target._visible = e.isIntersecting; if (e.isIntersecting) this.pintar(e.target); }),
      { root: this.scroll, rootMargin: '800px 0px' });
    let espera; new ResizeObserver(() => { clearTimeout(espera); espera = setTimeout(() => this.repintar(), 150); }).observe(this.scroll);
    el.querySelector('.abrir').addEventListener('click', () => abrirSelector(this));
    el.querySelectorAll('.zm').forEach(b => b.addEventListener('click', () => {
      this.zoom = Math.max(0, Math.min(ZOOMS.length - 1, this.zoom + +b.dataset.z)); this.ajustarAncho(); this.repintar();
    }));
  }
  get claveLocal() { return `anot:${this.repo}:${this.doc}`; }
  paginas() { return [...this.scroll.querySelectorAll('.pag')]; }
  trazos(n) { return this.anot.paginas[n] || (this.anot.paginas[n] = []); }

  async abrir(repo, doc) {
    const turno = ++this.turno;
    this.titulo.textContent = doc.split('/').pop(); this.scroll.innerHTML = '<p class="vacio">Descargando el documento...</p>';
    try {
      const r = await gh(`/repos/${CONFIG.dueno}/${repo}/contents/${ruta(doc)}`, { crudo: true });
      const datos = await r.arrayBuffer();
      const remoto = await bajarAnot(repo, doc).catch(e => { if (e.status) return null; throw e; });
      if (turno !== this.turno) return;
      if (this.pdf) this.pdf.destroy();
      this.pdf = await pdfjsLib.getDocument({ data: datos }).promise;
      this.repo = repo; this.doc = doc; this.sha = remoto ? remoto.sha : null;
      // Si en este iPad quedaron cambios sin subir, tienen prioridad sobre lo que hay en GitHub.
      let local = null; try { local = JSON.parse(leerLocal(this.claveLocal)); } catch (e) {}
      if (local && local.sucio) { this.anot = local.anot; this.sucio = true; }
      else { this.anot = remoto ? remoto.datos : null; this.sucio = false; }
      if (!this.anot || !this.anot.paginas) this.anot = { version: 1, repositorio: repo, documento: doc, paginas: {} };
      escribirLocal('ultimo:' + this.clave, JSON.stringify({ repo, doc }));
      const p1 = await this.pdf.getPage(1), v = p1.getViewport({ scale: 1 });
      this.proporcion = v.width / v.height;
      this.scroll.innerHTML = '';
      for (let n = 1; n <= this.pdf.numPages; n++) this.scroll.appendChild(this.crearPagina(n));
      this.ajustarAncho(); refrescarEstado();
    } catch (e) {
      if (turno === this.turno) this.scroll.innerHTML = `<p class="vacio">No se pudo abrir: ${e.message}.</p>`;
    }
  }
  crearPagina(n) {
    const d = document.createElement('div'); d.className = 'pag'; d._n = n; d.style.aspectRatio = this.proporcion;
    d._pdf = document.createElement('canvas'); d._tinta = document.createElement('canvas');
    const num = document.createElement('span'); num.className = 'num'; num.textContent = `${n} / ${this.pdf.numPages}`;
    d.append(d._pdf, d._tinta, num);
    this.eventos(d); this.obs.observe(d); return d;
  }
  ajustarAncho() {
    const w = Math.min(this.scroll.clientWidth - 20, 1000) * ZOOMS[this.zoom];
    this.paginas().forEach(d => { d.style.width = w + 'px'; });
  }
  repintar() { if (this.pdf) { this.ajustarAncho(); this.paginas().forEach(d => { if (d._visible) this.pintar(d); }); } }
  async pintar(d) {
    const W = d.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    if (!W) return;
    if (d._w !== W) {
      d._w = W;
      const pag = await this.pdf.getPage(d._n), base = pag.getViewport({ scale: 1 });
      if (d._w !== W) return;
      d.style.aspectRatio = base.width / base.height;
      const vp = pag.getViewport({ scale: W * dpr / base.width });
      const lienzo = document.createElement('canvas'); lienzo.width = Math.round(vp.width); lienzo.height = Math.round(vp.height);
      if (d._tarea) d._tarea.cancel();
      d._tarea = pag.render({ canvasContext: lienzo.getContext('2d'), viewport: vp });
      try { await d._tarea.promise; } catch (e) { return; }
      if (d._w !== W) return;
      d._pdf.replaceWith(lienzo); d._pdf = lienzo;
      d._tinta.width = lienzo.width; d._tinta.height = lienzo.height;
    }
    this.tinta(d);
  }
  tinta(d) {
    const c = d._tinta, ctx = c.getContext('2d'), W = c.width;
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, c.width, c.height);
    for (const t of (this.anot.paginas[d._n] || [])) dibujarTrazo(ctx, W, t);
    if (d._actual && !d._actual.borra) dibujarTrazo(ctx, W, d._actual);
  }
  cambio() {
    this.sucio = true; this.anot.actualizado = new Date().toISOString();
    if (!escribirLocal(this.claveLocal, JSON.stringify({ sucio: true, anot: this.anot }))) estado('Memoria del iPad llena: guarda en GitHub ahora');
    else refrescarEstado();
  }
  eventos(d) {
    const c = d._tinta;
    const dibuja = e => e.pointerType === 'pen' || e.pointerType === 'mouse' || conDedo;
    const punto = e => { const r = c.getBoundingClientRect(), W = r.width;
      return [+((e.clientX - r.left) / W).toFixed(4), +((e.clientY - r.top) / W).toFixed(4), +(e.pointerType === 'pen' ? e.pressure : 0.35).toFixed(2)]; };
    const borrar = q => { const tr = this.trazos(d._n), antes = tr.length;
      this.anot.paginas[d._n] = tr.filter(t => !tocaTrazo(t, q));
      if (this.anot.paginas[d._n].length !== antes) { this.tinta(d); this.cambio(); } };
    c.addEventListener('pointerdown', e => {
      if (!dibuja(e) || !this.anot) return;
      if (herramienta === 'nota') { pedirNota(txt => { this.trazos(d._n).push({ h: 'nota', c: categoria, p: [punto(e)], txt }); historial.push([this, d._n]); this.tinta(d); this.cambio(); }); return; }
      c.setPointerCapture(e.pointerId);
      if (herramienta === 'borrar') { d._actual = { borra: true }; borrar(punto(e)); return; }
      d._actual = { h: herramienta, c: categoria, p: [punto(e)] }; this.tinta(d);
    });
    c.addEventListener('pointermove', e => {
      const a = d._actual; if (!a || !dibuja(e)) return;
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
      for (const x of (evs.length ? evs : [e])) {
        if (a.borra) borrar(punto(x)); else if (a.h === 'seccion') a.p[1] = punto(x); else a.p.push(punto(x));
      }
      if (!a.borra) this.tinta(d);
    });
    const fin = () => {
      const a = d._actual; if (!a) return; d._actual = null;
      if (!a.borra && !(a.h === 'seccion' && a.p.length < 2)) { this.trazos(d._n).push(a); historial.push([this, d._n]); this.cambio(); }
      this.tinta(d);
    };
    c.addEventListener('pointerup', fin); c.addEventListener('pointercancel', fin);
    // El lápiz escribe y el dedo desplaza: solo se bloquea el desplazamiento si el toque es del lápiz.
    for (const ev of ['touchstart', 'touchmove']) c.addEventListener(ev, e => {
      const t = e.changedTouches[0];
      if (conDedo || (t && t.touchType === 'stylus')) e.preventDefault();
    }, { passive: false });
  }
  async guardar() {
    if (!this.doc || !this.sucio) return false;
    this.sha = await subirAnot(this.repo, this.doc, this.anot, this.sha);
    this.sucio = false; escribirLocal(this.claveLocal, JSON.stringify({ sucio: false, anot: this.anot }));
    return true;
  }
}

/* ---------- Interfaz ---------- */
const visores = [new Visor($('#p1'), 'p1'), new Visor($('#p2'), 'p2')];

function refrescarEstado() {
  const pend = visores.filter(v => v.sucio).length;
  const total = visores.reduce((s, v) => s + (v.anot ? Object.values(v.anot.paginas).reduce((a, t) => a + t.length, 0) : 0), 0);
  estado(pend ? `${total} marcas, cambios sin subir` : (total ? `${total} marcas, todo guardado` : ''));
  $('#guardar').disabled = !pend;
}
function marcar(lista, activo) { lista.forEach(b => b.setAttribute('aria-pressed', b === activo)); }

const botonesH = [...document.querySelectorAll('.herr')];
botonesH.forEach(b => b.addEventListener('click', () => { herramienta = b.dataset.h; marcar(botonesH, b); }));
const botonesC = CATEGORIAS.map(([id, nombre, color], i) => {
  const b = document.createElement('button'); b.className = 'cat'; b.setAttribute('aria-pressed', i === 0);
  const punto = document.createElement('i'); punto.style.background = color; b.append(punto, nombre);
  b.addEventListener('click', () => { categoria = id; marcar(botonesC, b); });
  $('#cats').appendChild(b); return b;
});
$('#deshacer').addEventListener('click', () => {
  const u = historial.pop(); if (!u) return;
  const [v, n] = u; if (!v.anot || !v.anot.paginas[n]) return;
  v.anot.paginas[n].pop(); const d = v.paginas().find(x => x._n === n); if (d) v.tinta(d); v.cambio();
});
$('#dedo').addEventListener('click', e => { conDedo = !conDedo; e.currentTarget.setAttribute('aria-pressed', conDedo); });
$('#dividir').addEventListener('click', e => {
  const p2 = $('#p2'); p2.hidden = !p2.hidden; e.currentTarget.setAttribute('aria-pressed', !p2.hidden);
  if (!p2.hidden && !visores[1].doc) abrirSelector(visores[1], 'biblio');
});
$('#guardar').addEventListener('click', async () => {
  $('#guardar').disabled = true; estado('Guardando en GitHub...');
  try { for (const v of visores) await v.guardar(); arboles[CONFIG.repos.tesis] = null; refrescarEstado(); }
  catch (e) { estado('No se guardó: ' + e.message + '. Tus marcas siguen en el iPad.'); $('#guardar').disabled = false; }
});

function pedirLlave() { $('#token').value = ''; if (!$('#dlg-llave').open) $('#dlg-llave').showModal(); }
$('#llave').addEventListener('click', pedirLlave);
$('#dlg-llave').addEventListener('close', () => {
  const v = $('#token').value.trim();
  if ($('#dlg-llave').returnValue === 'ok' && v) { token = v; escribirLocal('gh-token', v); estado('Llave guardada en este iPad'); reabrirUltimos(); }
});

let alCerrarNota = null;
function pedirNota(fn) { alCerrarNota = fn; $('#txt-nota').value = ''; $('#dlg-nota').showModal(); $('#txt-nota').focus(); }
$('#dlg-nota').addEventListener('close', () => {
  const t = $('#txt-nota').value.trim();
  if ($('#dlg-nota').returnValue === 'ok' && t && alCerrarNota) alCerrarNota(t);
  alCerrarNota = null;
});

let destino = null, pestana = 'tesis', archivos = [];
async function abrirSelector(visor, cual) {
  destino = visor; pestana = cual || (visor === visores[1] ? 'biblio' : 'tesis');
  if (!token) { pedirLlave(); return; }
  if (!$('#dlg-docs').open) $('#dlg-docs').showModal();
  await cargarLista();
}
async function cargarLista() {
  marcar([$('#tab-tesis'), $('#tab-biblio')], $('#tab-' + pestana));
  const lista = $('#lista'); lista.textContent = 'Cargando la lista...';
  try {
    const repo = CONFIG.repos[pestana];
    const [todo, tesis] = await Promise.all([arbol(repo), arbol(CONFIG.repos.tesis)]);
    const pref = `${CONFIG.dirAnot}/${repo}/`;
    const conAnot = new Set(tesis.filter(p => p.startsWith(pref)).map(p => p.slice(pref.length, -5)));
    archivos = todo.filter(p => /\.pdf$/i.test(p)).sort((a, b) => a.localeCompare(b, 'es')).map(p => ({ repo, p, anot: conAnot.has(p) }));
    pintarLista();
  } catch (e) { lista.textContent = 'No se pudo leer la lista: ' + e.message + '.'; }
}
function pintarLista() {
  const lista = $('#lista'), f = $('#filtro').value.trim().toLowerCase(); lista.textContent = '';
  const ver = archivos.filter(a => a.p.toLowerCase().includes(f));
  if (!ver.length) { lista.textContent = archivos.length ? 'Ningún nombre coincide.' : 'No hay archivos PDF en este repositorio todavía.'; return; }
  for (const a of ver) {
    const b = document.createElement('button'), partes = a.p.split('/'), nombre = partes.pop();
    if (a.anot) { const m = document.createElement('span'); m.className = 'marca'; m.textContent = 'con anotaciones'; b.appendChild(m); }
    b.appendChild(document.createTextNode(nombre));
    const s = document.createElement('small'); s.textContent = partes.join(' / '); b.appendChild(s);
    b.addEventListener('click', () => { $('#dlg-docs').close(); destino.abrir(a.repo, a.p); });
    lista.appendChild(b);
  }
}
$('#filtro').addEventListener('input', pintarLista);
$('#tab-tesis').addEventListener('click', () => { pestana = 'tesis'; cargarLista(); });
$('#tab-biblio').addEventListener('click', () => { pestana = 'biblio'; cargarLista(); });
$('#cerrar-docs').addEventListener('click', () => $('#dlg-docs').close());

function reabrirUltimos() {
  if (!token) return;
  visores.forEach(v => {
    if (v.doc) return;
    let u = null; try { u = JSON.parse(leerLocal('ultimo:' + v.clave)); } catch (e) {}
    if (u && (v === visores[0] || !$('#p2').hidden)) v.abrir(u.repo, u.doc);
  });
}
window.addEventListener('beforeunload', e => { if (visores.some(v => v.sucio)) e.preventDefault(); });

if (window.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
refrescarEstado();
if (token) reabrirUltimos(); else pedirLlave();
