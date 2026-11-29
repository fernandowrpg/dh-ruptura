/**
 * Mapa de NPCs (Ruptura) — Foundry VTT v13
 * Cada jogador guarda suas notas nas flags do próprio Usuário e liga cada nota
 * aos NPCs que ele pode ver (permissão Limitada ou maior no ator).
 */
import { MODULE_ID as MOD } from "../theme-manager.mjs";
const { ApplicationV2, DialogV2 } = foundry.applications.api;

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/* ---------------- Dados ---------------- */

function npcsVisiveis(user) {
  const tipos = new Set(game.settings.get(MOD, "mapaTiposNpc").split(",").map((t) => t.trim()).filter(Boolean));
  return game.actors
    .filter((a) => tipos.has(a.type) && a.testUserPermission(user, "LIMITED"))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const lerNotas = (user) => foundry.utils.deepClone(user.getFlag(MOD, "mapaNotas") ?? []);
const salvarNotas = (user, notas) => user.update({ [`flags.${MOD}.mapaNotas`]: notas });
const podeEditar = (user) => user === game.user || game.user.isGM;

async function editarNota(user, nota = {}, npcsIniciais = [], tipo = "nota") {
  tipo = nota.tipo ?? tipo;
  const ehLocal = tipo === "local";
  const npcs = npcsVisiveis(user);
  const sel = new Set(nota.npcs ?? npcsIniciais);
  const lista = npcs.length
    ? npcs.map((a) => `
      <label class="npc" data-nome="${esc(a.name.toLowerCase())}">
        <input type="checkbox" name="npcs" value="${a.id}" ${sel.has(a.id) ? "checked" : ""}>
        <img src="${esc(a.img)}" alt=""><span>${esc(a.name)}</span>
      </label>`).join("")
    : `<p class="vazio">Nenhum NPC visível para você ainda. O mestre revela NPCs dando permissão Limitada.</p>`;

  const content = `
    <div class="ruptura-mapa-editor">
      <div class="form-group"><label>Título</label>
        <input type="text" name="titulo" value="${esc(nota.titulo)}" placeholder="${ehLocal ? "Ex.: Taverna do Javali Dourado" : "Ex.: Dívida com a guilda"}" autofocus></div>
      <div class="form-group stacked"><label>Anotação</label>
        <textarea name="texto" rows="7">${esc(nota.texto)}</textarea></div>
      <div class="form-group stacked"><label>${ehLocal ? "NPCs ligados a este local" : "NPCs ligados a esta nota"}</label>
        <input type="search" class="filtro" placeholder="Filtrar NPCs...">
        <div class="lista-npcs">${lista}</div></div>
    </div>`;

  const r = await DialogV2.prompt({
    window: { title: (nota.id ? "Editar " : "Novo(a) ") + (ehLocal ? "local" : "nota"), icon: ehLocal ? "fas fa-location-dot" : "fas fa-note-sticky" },
    position: { width: 500 },
    content,
    rejectClose: false,
    ok: {
      label: "Salvar",
      icon: "fas fa-save",
      callback: (event, button) => {
        const f = button.form;
        return {
          titulo: f.elements.titulo.value.trim(),
          texto: f.elements.texto.value,
          npcs: [...f.querySelectorAll('input[name="npcs"]:checked')].map((i) => i.value)
        };
      }
    },
    render: (event, dialog) => {
      const el = dialog.element ?? dialog;
      el.querySelector(".filtro")?.addEventListener("input", (e) => {
        const q = e.target.value.toLowerCase();
        el.querySelectorAll(".lista-npcs .npc").forEach((l) => (l.style.display = l.dataset.nome.includes(q) ? "" : "none"));
      });
    }
  });
  if (!r) return null;

  // Preserva ligações com NPCs que o jogador deixou de ver (não aparecem, mas não se perdem)
  const visiveis = new Set(npcs.map((a) => a.id));
  const ocultos = (nota.npcs ?? []).filter((id) => !visiveis.has(id));
  const notas = lerNotas(user);
  const nova = {
    ...nota,
    id: nota.id ?? foundry.utils.randomID(),
    tipo,
    titulo: r.titulo || "Sem título",
    texto: r.texto,
    npcs: [...r.npcs, ...ocultos],
    atualizada: Date.now()
  };
  const i = notas.findIndex((n) => n.id === nova.id);
  if (i >= 0) notas[i] = nova;
  else notas.push(nova);
  await salvarNotas(user, notas);
  return nova;
}

/** Campo da ficha exibido no painel do NPC (configurável pelo mestre). */
async function camposFicha(npcs, user) {
  const caminho = game.settings.get(MOD, "mapaCampoFicha").trim();
  const nivel = game.settings.get(MOD, "mapaPermissaoCampo");
  const out = new Map();
  if (!caminho) return out;
  const TE = foundry.applications.ux.TextEditor.implementation;
  for (const a of npcs) {
    if (!a.testUserPermission(user, nivel)) continue;
    const v = foundry.utils.getProperty(a, caminho);
    if (v === undefined || v === null || v === "") continue;
    out.set(a.id, typeof v === "string" ? await TE.enrichHTML(v, { relativeTo: a, secrets: a.isOwner }) : esc(JSON.stringify(v)));
  }
  return out;
}

/* ---------------- Aplicação do mapa ---------------- */

class MapaNPCs extends ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: "ruptura-mapa-npcs",
    classes: ["ruptura-mapa"],
    window: { title: "Mapa de NPCs", icon: "fas fa-diagram-project", resizable: true },
    position: { width: 1100, height: 720 },
    actions: {
      novaNota: MapaNPCs.#onNovaNota,
      editarNota: MapaNPCs.#onEditar,
      apagarNota: MapaNPCs.#onApagar,
      selecionar: MapaNPCs.#onSelecionar,
      abrirFicha: MapaNPCs.#onFicha,
      centralizar: MapaNPCs.#onCentralizar
    }
  };

  constructor(options = {}) {
    super(options);
    this.userId = game.user.id;
    this.filtro = "";
    this.sel = null;
    this.mostrarSoltos = true;
    this.view = null;
    this._nodes = new Map();
    this._edges = [];
    this._alpha = 0;
    this._salvarPos = foundry.utils.debounce(() => this.#salvarPosicoes(), 1200);
  }

  get alvo() { return game.users.get(this.userId) ?? game.user; }
  get editavel() { return podeEditar(this.alvo); }

  /* ----- HTML ----- */

  async _renderHTML() {
    const user = this.alvo;
    this._dados = { notas: lerNotas(user), npcs: npcsVisiveis(user) };
    this._campos = await camposFicha(this._dados.npcs, user);
    const usuarios = game.user.isGM
      ? `<select class="alvo" data-tooltip="Ver o mapa de outro jogador">${game.users
          .filter((u) => !u.isGM || u === game.user)
          .map((u) => `<option value="${u.id}" ${u.id === user.id ? "selected" : ""}>${esc(u.name)}</option>`)
          .join("")}</select>`
      : "";
    const root = document.createElement("div");
    root.className = "ruptura-mapa-root";
    root.innerHTML = `
      <header class="barra">
        ${this.editavel ? `<button type="button" data-action="novaNota"><i class="fas fa-plus"></i> Nota</button>
        <button type="button" data-action="novaNota" data-tipo="local"><i class="fas fa-location-dot"></i> Local</button>` : ""}
        <input type="search" class="busca" placeholder="Buscar notas e NPCs..." value="${esc(this.filtro)}">
        <label class="check"><input type="checkbox" class="soltos" ${this.mostrarSoltos ? "checked" : ""}> NPCs sem notas</label>
        <button type="button" class="icone" data-action="centralizar" data-tooltip="Enquadrar tudo"><i class="fas fa-expand"></i></button>
        ${usuarios}
      </header>
      <div class="corpo">
        <svg class="grafo"><g class="vista"><g class="arestas"></g><g class="nos"></g></g></svg>
        <aside class="painel">${this.#painelHTML()}</aside>
      </div>`;
    return root;
  }

  _replaceHTML(result, content) { content.replaceChildren(result); }

  #listaNotas(ns) {
    if (!ns.length) return `<p class="vazio">Nenhuma nota.</p>`;
    return `<ul class="notas">${ns
      .map((n) => `<li class="${n.tipo === "local" ? "local" : ""}" data-action="selecionar" data-id="n:${n.id}">${n.tipo === "local" ? '<i class="fas fa-location-dot"></i> ' : ""}<strong>${esc(n.titulo)}</strong><span>${esc((n.texto ?? "").slice(0, 110))}</span></li>`)
      .join("")}</ul>`;
  }

  #painelHTML() {
    const { notas } = this._dados;
    const voltar = `<button type="button" class="voltar" data-action="selecionar" data-id=""><i class="fas fa-arrow-left"></i> Todas as notas</button>`;

    if (this.sel?.startsWith("a:")) {
      const a = game.actors.get(this.sel.slice(2));
      if (a) {
        const ligadas = notas.filter((n) => n.npcs?.includes(a.id));
        const locais = ligadas.filter((n) => n.tipo === "local");
        const ns = ligadas.filter((n) => n.tipo !== "local");
        const campo = this._campos?.get(a.id);
        return `${voltar}
          <div class="npc-cab"><img src="${esc(a.img)}" alt=""><h2>${esc(a.name)}</h2></div>
          <div class="botoes">
            ${this.editavel ? `<button type="button" data-action="novaNota" data-npc="${a.id}"><i class="fas fa-plus"></i> Nova nota</button>` : ""}
            <button type="button" data-action="abrirFicha" data-id="${a.id}"><i class="fas fa-id-card"></i> Ficha</button>
          </div>
          ${campo ? `<h3>${esc(game.settings.get(MOD, "mapaRotuloCampo"))}</h3><div class="campo-ficha">${campo}</div>` : ""}
          <h3>Locais (${locais.length})</h3>${this.#listaNotas(locais)}
          <h3>Notas ligadas (${ns.length})</h3>${this.#listaNotas(ns)}`;
      }
    }

    if (this.sel?.startsWith("n:")) {
      const n = notas.find((x) => x.id === this.sel.slice(2));
      if (n) {
        const chips = (n.npcs ?? [])
          .map((id) => game.actors.get(id))
          .filter((a) => a?.testUserPermission(this.alvo, "LIMITED"))
          .map((a) => `<a class="chip" data-action="selecionar" data-id="a:${a.id}"><img src="${esc(a.img)}" alt="">${esc(a.name)}</a>`)
          .join("");
        return `${voltar}
          ${n.tipo === "local" ? `<div class="tag-local"><i class="fas fa-location-dot"></i> Local</div>` : ""}
          <h2 class="titulo-nota">${esc(n.titulo)}</h2>
          <div class="chips">${chips || `<span class="vazio">Sem NPCs ligados</span>`}</div>
          <div class="texto">${esc(n.texto) || `<em class="vazio">Sem texto.</em>`}</div>
          ${this.editavel ? `<div class="botoes">
            <button type="button" data-action="editarNota" data-id="${n.id}"><i class="fas fa-pen"></i> Editar</button>
            <button type="button" data-action="apagarNota" data-id="${n.id}"><i class="fas fa-trash"></i> Apagar</button></div>` : ""}`;
      }
    }

    const q = this.filtro.toLowerCase();
    const lista = notas
      .filter((n) => !q || this.#notaCasa(n, q))
      .sort((a, b) => (b.atualizada ?? 0) - (a.atualizada ?? 0));
    return `<h3>Notas (${lista.length})</h3>${this.#listaNotas(lista)}
      <p class="dica">Arraste os nós (ficam fixos; Shift+clique solta) · roda do mouse = zoom · clique duplo abre a nota ou a ficha.</p>`;
  }

  #notaCasa(n, q) {
    if ((n.titulo ?? "").toLowerCase().includes(q) || (n.texto ?? "").toLowerCase().includes(q)) return true;
    return (n.npcs ?? []).some((id) => game.actors.get(id)?.name.toLowerCase().includes(q));
  }

  #atualizarPainel() {
    const p = this.element?.querySelector(".painel");
    if (p) p.innerHTML = this.#painelHTML();
  }

  /* ----- Grafo ----- */

  _onRender(context, options) {
    cancelAnimationFrame(this._raf);
    this._raf = null;
    this.#montarGrafo();
    this.#desenhar();
    const svg = this.element.querySelector("svg.grafo");
    if (!this.view) this.view = { x: (svg.clientWidth || 700) / 2, y: (svg.clientHeight || 600) / 2, k: 1 };
    this.#aplicarVista();
    this.#atualizarPosicoes();
    this.#aplicarFiltro();
    this.#realcar(this.sel);
    this.#bind(svg);
    if (this._alpha > 0.01) this.#simular();
  }

  _onClose(options) {
    cancelAnimationFrame(this._raf);
    super._onClose?.(options);
  }

  #montarGrafo() {
    const { notas, npcs } = this._dados;
    const salvas = this.alvo.getFlag(MOD, "mapaPos") ?? {};
    const npcIds = new Set(npcs.map((a) => a.id));
    const grau = new Map();
    const edges = [];
    for (const n of notas) {
      for (const id of n.npcs ?? []) {
        if (!npcIds.has(id)) continue;
        edges.push({ a: "n:" + n.id, b: "a:" + id });
        grau.set(id, (grau.get(id) ?? 0) + 1);
      }
    }
    const nodes = [];
    for (const a of npcs) {
      const g = grau.get(a.id) ?? 0;
      if (!this.mostrarSoltos && !g) continue;
      nodes.push({ id: "a:" + a.id, tipo: "npc", ref: a, label: a.name, r: 18 + Math.min(g, 8) * 2 });
    }
    for (const n of notas) {
      const local = n.tipo === "local";
      nodes.push({ id: "n:" + n.id, tipo: local ? "local" : "nota", ref: n, label: n.titulo, r: local ? 13 : 8 });
    }

    const antigos = this._nodes;
    const porId = new Map(nodes.map((n) => [n.id, n]));
    let novos = 0;
    for (const nd of nodes) {
      const ok = (p) => p && Number.isFinite(p.x) && Number.isFinite(p.y);
      const old = [antigos.get(nd.id), salvas[nd.id]].find(ok);
      if (old) { nd.x = old.x; nd.y = old.y; nd.fixo = !!old.fixo; }
      else {
        novos++;
        // nota nova nasce perto do primeiro NPC ligado
        const vizinho = nd.tipo !== "npc" && (nd.ref.npcs ?? []).map((id) => [antigos.get("a:" + id), salvas["a:" + id]].find(ok)).find(Boolean);
        const base = vizinho || { x: 0, y: 0 };
        const ang = Math.random() * Math.PI * 2;
        const raio = vizinho ? 50 : 80 + Math.random() * 220;
        nd.x = base.x + Math.cos(ang) * raio;
        nd.y = base.y + Math.sin(ang) * raio;
      }
      nd.vx = 0; nd.vy = 0;
    }
    this._nodes = porId;
    this._edges = edges.filter((e) => porId.has(e.a) && porId.has(e.b));
    this._viz = new Map(nodes.map((n) => [n.id, new Set()]));
    for (const e of this._edges) { this._viz.get(e.a).add(e.b); this._viz.get(e.b).add(e.a); }
    this._alpha = novos ? 1 : 0;
  }

  #desenhar() {
    const svg = this.element.querySelector("svg.grafo");
    const gE = svg.querySelector(".arestas");
    const gN = svg.querySelector(".nos");
    gE.innerHTML = this._edges.map(() => `<line></line>`).join("");
    this._edges.forEach((e, i) => (e.el = gE.children[i]));

    const nodes = [...this._nodes.values()];
    gN.innerHTML = nodes.map((n, i) => {
      if (n.tipo === "npc") {
        const clip = `rptm-clip-${i}`;
        return `<g class="no npc">
          <clipPath id="${clip}"><circle r="${n.r}"></circle></clipPath>
          <circle class="borda" r="${n.r + 2}"></circle>
          <image href="${esc(n.ref.img)}" x="${-n.r}" y="${-n.r}" width="${n.r * 2}" height="${n.r * 2}" clip-path="url(#${clip})" preserveAspectRatio="xMidYMid slice"></image>
          <text y="${n.r + 15}">${esc(n.label)}</text></g>`;
      }
      if (n.tipo === "local") return `<g class="no local"><rect x="${-n.r}" y="${-n.r}" width="${n.r * 2}" height="${n.r * 2}" rx="3" transform="rotate(45)"></rect><text y="${n.r + 16}">${esc(n.label)}</text></g>`;
      return `<g class="no nota"><circle r="${n.r}"></circle><text y="${n.r + 13}">${esc(n.label)}</text></g>`;
    }).join("");
    nodes.forEach((n, i) => { n.el = gN.children[i]; n.el.dataset.id = n.id; n.el.classList.toggle("fixo", !!n.fixo); });
  }

  #aplicarVista() {
    const v = this.view;
    this.element.querySelector("g.vista")?.setAttribute("transform", `translate(${v.x},${v.y}) scale(${v.k})`);
  }

  #atualizarPosicoes() {
    for (const n of this._nodes.values()) n.el?.setAttribute("transform", `translate(${n.x},${n.y})`);
    for (const e of this._edges) {
      const a = this._nodes.get(e.a), b = this._nodes.get(e.b);
      e.el.setAttribute("x1", a.x); e.el.setAttribute("y1", a.y);
      e.el.setAttribute("x2", b.x); e.el.setAttribute("y2", b.y);
    }
  }

  #simular() {
    cancelAnimationFrame(this._raf);
    const passo = () => {
      const nodes = [...this._nodes.values()];
      const k = this._alpha;
      for (const n of nodes) { n.fx = -n.x * 0.004; n.fy = -n.y * 0.004; } // gravidade ao centro
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i];
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j];
          let dx = a.x - b.x, dy = a.y - b.y;
          let d2 = dx * dx + dy * dy;
          if (d2 < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; d2 = 1; }
          if (d2 > 250000) continue;
          const d = Math.sqrt(d2);
          const f = 1800 / Math.max(d2, 400);
          a.fx += (dx / d) * f; a.fy += (dy / d) * f;
          b.fx -= (dx / d) * f; b.fy -= (dy / d) * f;
        }
      }
      for (const e of this._edges) {
        const a = this._nodes.get(e.a), b = this._nodes.get(e.b);
        const dx = b.x - a.x, dy = b.y - a.y;
        const d = Math.sqrt(dx * dx + dy * dy) || 1;
        const f = (d - 90) * 0.03;
        a.fx += (dx / d) * f; a.fy += (dy / d) * f;
        b.fx -= (dx / d) * f; b.fy -= (dy / d) * f;
      }
      for (const n of nodes) {
        if (n.fixo) { n.vx = n.vy = 0; continue; }
        n.vx = (n.vx + n.fx * k) * 0.6;
        n.vy = (n.vy + n.fy * k) * 0.6;
        n.x += n.vx; n.y += n.vy;
      }
      this.#atualizarPosicoes();
      this._alpha *= 0.975;
      if (this._alpha > 0.01 || this._drag) this._raf = requestAnimationFrame(passo);
      else { this._raf = null; this._salvarPos(); }
    };
    this._raf = requestAnimationFrame(passo);
  }

  #aquecer(a = 0.3) {
    this._alpha = Math.max(this._alpha, a);
    if (!this._raf) this.#simular();
  }

  async #salvarPosicoes() {
    if (!this.editavel || !this._nodes.size) return;
    const pos = {};
    for (const n of this._nodes.values()) if (Number.isFinite(n.x) && Number.isFinite(n.y)) pos[n.id] = { x: Math.round(n.x), y: Math.round(n.y), fixo: !!n.fixo };
    await this.alvo.update({ [`flags.${MOD}.mapaPos`]: pos });
  }

  #realcar(id) {
    const svg = this.element?.querySelector("svg.grafo");
    if (!svg) return;
    svg.querySelectorAll(".ativo, .selecionado").forEach((el) => el.classList.remove("ativo", "selecionado"));
    const n = id && this._nodes.get(id);
    svg.classList.toggle("foco", !!n);
    if (!n) return;
    n.el.classList.add("ativo");
    if (id === this.sel) n.el.classList.add("selecionado");
    for (const v of this._viz.get(id)) this._nodes.get(v)?.el.classList.add("ativo");
    for (const e of this._edges) if (e.a === id || e.b === id) e.el.classList.add("ativo");
  }

  #aplicarFiltro() {
    const q = this.filtro.toLowerCase();
    for (const n of this._nodes.values()) {
      const casa = !q || (n.tipo !== "npc" ? this.#notaCasa(n.ref, q) : n.label.toLowerCase().includes(q));
      n.el?.classList.toggle("apagado", !casa);
    }
  }

  #mundo(ev, svg) {
    const r = svg.getBoundingClientRect();
    const v = this.view;
    return { x: (ev.clientX - r.left - v.x) / v.k, y: (ev.clientY - r.top - v.y) / v.k };
  }

  #selecionar(id) {
    this.sel = id || null;
    this.#atualizarPainel();
    this.#realcar(this.sel);
  }

  #bind(svg) {
    const root = this.element;
    root.querySelector(".busca")?.addEventListener("input", (ev) => {
      this.filtro = ev.target.value;
      this.#aplicarFiltro();
      if (!this.sel) this.#atualizarPainel();
    });
    root.querySelector(".soltos")?.addEventListener("change", (ev) => { this.mostrarSoltos = ev.target.checked; this.render(); });
    root.querySelector(".alvo")?.addEventListener("change", (ev) => {
      this.userId = ev.target.value; this.sel = null; this._nodes = new Map(); this.render();
    });

    svg.addEventListener("pointerdown", (ev) => {
      if (ev.button !== 0) return;
      const g = ev.target.closest(".no");
      svg.setPointerCapture(ev.pointerId);
      if (g) this._drag = { n: this._nodes.get(g.dataset.id), sx: ev.clientX, sy: ev.clientY, moved: false };
      else this._pan = { sx: ev.clientX, sy: ev.clientY, vx: this.view.x, vy: this.view.y, moved: false };
    });
    svg.addEventListener("pointermove", (ev) => {
      if (this._drag) {
        const d = this._drag;
        if (!d.moved && Math.hypot(ev.clientX - d.sx, ev.clientY - d.sy) < 4) return;
        d.moved = true;
        const p = this.#mundo(ev, svg);
        d.n.x = p.x; d.n.y = p.y; d.n.fixo = true;
        this.#aquecer(0.25);
      } else if (this._pan) {
        const p = this._pan;
        p.moved ||= Math.hypot(ev.clientX - p.sx, ev.clientY - p.sy) > 3;
        this.view.x = p.vx + ev.clientX - p.sx;
        this.view.y = p.vy + ev.clientY - p.sy;
        this.#aplicarVista();
      } else {
        // hover
        const g = ev.target.closest(".no");
        const id = g?.dataset.id ?? null;
        if (id !== this._hover) { this._hover = id; this.#realcar(id ?? this.sel); }
      }
    });
    svg.addEventListener("pointerup", (ev) => {
      if (this._drag) {
        const { n, moved } = this._drag;
        this._drag = null;
        if (moved) { n.fixo = true; n.el.classList.add("fixo"); this._salvarPos(); }
        else if (ev.shiftKey && n.fixo) { n.fixo = false; n.el.classList.remove("fixo"); this.#aquecer(0.3); }
        else {
          const agora = Date.now();
          const duplo = this._ultimoClique?.id === n.id && agora - this._ultimoClique.t < 400;
          this._ultimoClique = { id: n.id, t: agora };
          this.#selecionar(n.id);
          if (duplo) {
            if (n.tipo === "npc") n.ref.sheet?.render(true);
            else if (this.editavel) editarNota(this.alvo, n.ref);
          }
        }
      } else if (this._pan) {
        if (!this._pan.moved) this.#selecionar(null);
        this._pan = null;
      }
    });
    svg.addEventListener("pointerleave", () => { if (this._hover) { this._hover = null; this.#realcar(this.sel); } });
    svg.addEventListener("wheel", (ev) => {
      ev.preventDefault();
      const p = this.#mundo(ev, svg);
      const r = svg.getBoundingClientRect();
      const k = Math.min(4, Math.max(0.15, this.view.k * Math.exp(-ev.deltaY * 0.0015)));
      this.view = { k, x: ev.clientX - r.left - p.x * k, y: ev.clientY - r.top - p.y * k };
      this.#aplicarVista();
    }, { passive: false });
  }

  /* ----- Ações ----- */

  static async #onNovaNota(event, target) {
    const npc = target.dataset.npc;
    const n = await editarNota(this.alvo, {}, npc ? [npc] : [], target.dataset.tipo ?? "nota");
    if (n) { this.sel = "n:" + n.id; this.render(); }
  }

  static async #onEditar(event, target) {
    const nota = lerNotas(this.alvo).find((n) => n.id === target.dataset.id);
    if (nota) await editarNota(this.alvo, nota);
  }

  static async #onApagar(event, target) {
    const notas = lerNotas(this.alvo);
    const nota = notas.find((n) => n.id === target.dataset.id);
    if (!nota) return;
    const ok = await DialogV2.confirm({
      window: { title: "Apagar nota" },
      content: `<p>Apagar a nota <strong>${esc(nota.titulo)}</strong>? Isso não pode ser desfeito.</p>`,
      rejectClose: false
    });
    if (!ok) return;
    this.sel = null;
    await salvarNotas(this.alvo, notas.filter((n) => n.id !== nota.id));
  }

  static #onSelecionar(event, target) { this.#selecionar(target.dataset.id); }

  static #onFicha(event, target) { game.actors.get(target.dataset.id)?.sheet?.render(true); }

  static #onCentralizar() {
    const nodes = [...this._nodes.values()];
    const svg = this.element.querySelector("svg.grafo");
    if (!nodes.length) return;
    const xs = nodes.map((n) => n.x), ys = nodes.map((n) => n.y);
    const [x0, x1, y0, y1] = [Math.min(...xs) - 60, Math.max(...xs) + 60, Math.min(...ys) - 60, Math.max(...ys) + 60];
    const w = svg.clientWidth, h = svg.clientHeight;
    const k = Math.min(2, Math.max(0.15, Math.min(w / (x1 - x0), h / (y1 - y0))));
    this.view = { k, x: w / 2 - ((x0 + x1) / 2) * k, y: h / 2 - ((y0 + y1) / 2) * k };
    this.#aplicarVista();
  }
}

/* ---------------- Registro ---------------- */

let app = null;
function abrirMapa() {
  app ??= new MapaNPCs();
  app.render({ force: true });
  return app;
}
const rerender = foundry.utils.debounce(() => { if (app?.rendered) app.render(); }, 150);

export function registerNpcMap() {
Hooks.once("init", () => {
  game.settings.register(MOD, "mapaTiposNpc", {
    name: "Tipos de ficha que viram NPC no mapa",
    hint: "Tipos de ator, separados por vírgula. Padrão: companion (os aliados). Outros: adversary, character, environment. Baús (party) ficam de fora.",
    scope: "world",
    config: true,
    type: String,
    default: "companion",
    onChange: () => rerender()
  });

  game.settings.register(MOD, "mapaCampoFicha", {
    name: "Campo da ficha mostrado no mapa",
    hint: "Caminho do dado do ator exibido no painel do NPC (ex.: system.description). Deixe vazio para não mostrar. Dica: no console, rode game.actors.getName(\"Nome\").system para descobrir os caminhos.",
    scope: "world", config: true, type: String, default: "",
    onChange: () => rerender()
  });
  game.settings.register(MOD, "mapaRotuloCampo", {
    name: "Título do campo da ficha", scope: "world", config: true, type: String, default: "Descrição",
    onChange: () => rerender()
  });
  game.settings.register(MOD, "mapaPermissaoCampo", {
    name: "Permissão mínima para ver o campo",
    hint: "Nível de permissão no ator que o jogador precisa ter para ver o campo da ficha no mapa.",
    scope: "world", config: true, type: String, default: "LIMITED",
    choices: { LIMITED: "Limitada", OBSERVER: "Observador", OWNER: "Dono" },
    onChange: () => rerender()
  });
});


// Botão nos controles de cena (camada de tokens)
Hooks.on("getSceneControlButtons", (controls) => {
  const tokens = controls.tokens ?? controls.token;
  if (!tokens?.tools) return;
  tokens.tools.rupturaMapaNpcs = {
    name: "rupturaMapaNpcs",
    title: "Mapa de NPCs",
    icon: "fas fa-diagram-project",
    order: Object.keys(tokens.tools).length + 1,
    button: true,
    visible: true,
    onChange: () => abrirMapa()
  };
});

// Botão no diretório de Atores
Hooks.on("renderActorDirectory", (dir, html) => {
  const el = html instanceof HTMLElement ? html : html[0];
  if (!el || el.querySelector(".ruptura-mapa-abrir")) return;
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "ruptura-mapa-abrir";
  btn.innerHTML = `<i class="fas fa-diagram-project"></i> Mapa de NPCs`;
  btn.addEventListener("click", () => abrirMapa());
  (el.querySelector(".header-actions") ?? el.querySelector(".directory-header") ?? el).append(btn);
});

// Menu de contexto do ator: "Nova nota sobre este NPC"
function opcaoContexto(app, options) {
  const idDe = (li) => (li instanceof HTMLElement ? li : li[0])?.dataset.entryId ?? (li instanceof HTMLElement ? li : li[0])?.dataset.documentId;
  options.push({
    name: "Nova nota (Mapa de NPCs)",
    icon: '<i class="fas fa-note-sticky"></i>',
    condition: (li) => !!game.actors.get(idDe(li))?.testUserPermission(game.user, "LIMITED"),
    callback: async (li) => {
      await editarNota(game.user, {}, [idDe(li)]);
      rerender();
    }
  });
}
Hooks.on("getActorContextOptions", opcaoContexto);
Hooks.on("getActorDirectoryEntryContext", opcaoContexto);

// Atualizações ao vivo
Hooks.on("updateUser", (user, changes) => {
  if (app?.rendered && user.id === app.userId && foundry.utils.hasProperty(changes, `flags.${MOD}.mapaNotas`)) rerender();
});
Hooks.on("createActor", () => rerender());
Hooks.on("deleteActor", () => rerender());
Hooks.on("updateActor", (actor, changes) => {
  if ("name" in changes || "img" in changes || "ownership" in changes) rerender();
});}

/** API para macros: `game.modules.get("dh-ruptura").api.npcMap`. */
export const npcMapApi = { abrir: () => abrirMapa(), editarNota: (npcId) => editarNota(game.user, {}, npcId ? [npcId] : []) };

