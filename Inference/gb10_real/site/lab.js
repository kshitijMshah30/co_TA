const SHAPES = ["circle","square","diamond","triangle","circle","square"];
function marker(shape, x, y, r, fill){
  if (shape === "square") return `<rect x="${x-r}" y="${y-r}" width="${2*r}" height="${2*r}" rx="1.5" fill="${fill}" stroke="var(--panel)" stroke-width="2"/>`;
  if (shape === "diamond") return `<path d="M${x} ${y-r-1.5}L${x+r+1.5} ${y}L${x} ${y+r+1.5}L${x-r-1.5} ${y}Z" fill="${fill}" stroke="var(--panel)" stroke-width="2"/>`;
  if (shape === "triangle") return `<path d="M${x} ${y-r-1}L${x+r+1} ${y+r}L${x-r-1} ${y+r}Z" fill="${fill}" stroke="var(--panel)" stroke-width="2"/>`;
  return `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="var(--panel)" stroke-width="2"/>`;
}
/* ================= GB10 Inference Lab: models, quantization, speculation, reasoning, capacity, memory, roofline, long context ================= */
const PREC = D.precisions, precCol = p => CH(Math.max(0, PREC.indexOf(p)));
const isMoE = m => m.active && m.params && m.active < m.params * 0.8;
const byId = Object.fromEntries(D.models.map(m => [m.id, m]));
const SLO = {t: 3, a: 20};
function maxStudents(m, t = SLO.t, a = SLO.a){
  const c = m && m.capacity; if (!c || !c.length) return null;
  let best = 0; for (const s of c){ if (s.errors > 0.1 * s.n) break; if ((s.ttft_p95 ?? 1e9) <= t && (s.total_p95 ?? 1e9) <= a) best = s.students; else break; }
  return best;
}
const fmtN = (v, d = 1) => v == null || isNaN(v) ? "–" : (+v).toFixed(d);
function precLegend(el, list){ el.innerHTML = (list || PREC).map(p => `<span><span class="sw" style="background:${precCol(p)}"></span>${esc(p)}</span>`).join("") +
  `<span><svg width="12" height="12" style="display:inline;width:12px;vertical-align:-1px;margin-right:5px">${marker("circle", 6, 6, 4.5, "var(--ink2)")}</svg>dense</span><span><svg width="12" height="12" style="display:inline;width:12px;vertical-align:-1px;margin-right:5px">${marker("diamond", 6, 6, 4.5, "var(--ink2)")}</svg>mixture of experts</span>`; }
function download(name, text, type){
  try{ const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([text], {type})); a.download = name; document.body.appendChild(a); a.click(); a.remove(); }catch(e){}
  copy(text);
}

/* ---------- 01 models ---------- */
const GROUPS = [["all", "All configs"], ["base", "Models"], ["quant", "Quantization"], ["spec", "Speculative"], ["reason", "Reasoning"]];
let grp = "base";
function inGroup(m){ return grp === "all" ? true : grp === "base" ? (m.group === "base" || m.group === "tune") : m.group === grp || (grp === "quant" && m.id === "9b"); }
$("grpSeg").innerHTML = GROUPS.map(([k, l]) => `<button data-g="${k}" aria-pressed="${k === grp}">${l}</button>`).join("");
$("grpSeg").onclick = e => { const b = e.target.closest("button"); if (!b) return; grp = b.dataset.g; $("grpSeg").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", x === b)); drawModels(); };
function drawStats(){
  const t = D.models.filter(m => m.score120 != null), served = D.models.filter(m => m.decode_tok_s);
  const best = t.slice().sort((a, b) => b.score120 - a.score120 || (b.decode_tok_s || 0) - (a.decode_tok_s || 0))[0];
  const fastest = served.filter(m => m.group === "base" && (m.score120 || 0) >= 100).sort((a, b) => b.decode_tok_s - a.decode_tok_s)[0];
  const cap = D.models.filter(m => m.capacity).map(m => [m, maxStudents(m)]).sort((a, b) => b[1] - a[1])[0];
  const makers = new Set(served.map(m => m.maker)).size;
  $("modelStats").innerHTML = [
    [served.length, `configurations served on the GB10, from ${makers} makers`],
    best ? [`${best.score120}/120`, `best correctness: ${best.name}`] : null,
    fastest ? [`${fmtN(fastest.decode_tok_s, 0)} tok/s`, `fastest one-student speed with ≥100/120: ${fastest.name}`] : null,
    cap ? [cap[1], `most students at your target on one GPU: ${cap[0].name}`] : null,
  ].filter(Boolean).map(([v, l]) => `<div class="stat"><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("");
}
function drawScatter(){
  const svg = $("scatter"), w = W(svg), h = 340, m = {l:46, r:18, t:14, b:42}, ax = $("xAxis").value;
  const get = {cap: p => maxStudents(p), decode: p => p.decode_tok_s, mem: p => p.weights_gib, ttft: p => p.ttft_long}[ax];
  const better = (ax === "cap" || ax === "decode") ? "high" : "low";
  const pts = D.models.filter(p => inGroup(p) && p.score120 != null && get(p) != null);
  $("scatterSub").textContent = `${pts.length} configurations. ${ax === "cap" ? `Max students with first words ≤ ${SLO.t} s and full answer ≤ ${SLO.a} s (set in the capacity planner).` : ""} Ringed: best trade-off frontier.`;
  if (!pts.length){ svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = `<text x="${w/2}" y="${h/2}" text-anchor="middle" fill="var(--muted)" font-size="12">Results for this group are still running on the cluster.</text>`; return; }
  const xmax = Math.max(...pts.map(get)) * 1.1 || 1, xs = {ticks: nice(xmax, 5)}; xs.s = scale(0, xs.ticks[xs.ticks.length-1], m.l, w - m.r);
  const ylo = Math.max(0, Math.floor((Math.min(...pts.map(p => p.score120)) - 8) / 20) * 20), ys = {ticks: []}; for (let v = ylo; v <= 120; v += 20) ys.ticks.push(v); ys.s = scale(ylo, 120, h - m.b, m.t);
  const dom = (a, b) => b.score120 >= a.score120 && (better === "high" ? get(b) >= get(a) : get(b) <= get(a)) && (b.score120 > a.score120 || get(b) !== get(a));
  const front = new Set(pts.filter(a => !pts.some(b => b !== a && dom(a, b))).map(p => p.id));
  let g = axes(w, h, m, xs, ys, {cap: "max students at your target (one GPU)", decode: "decode speed, one student (tok/s)", mem: "weights in memory (GiB)", ttft: "first words on a 6.9K prompt (s)"}[ax], "correct / 120");
  for (const p of pts){ const x = xs.s(get(p)), y = ys.s(p.score120);
    if (front.has(p.id)) g += `<circle cx="${x}" cy="${y}" r="10" fill="none" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="3 2"/>`;
    g += `<g data-tip="${esc(`${p.name} · ${p.precision}${isMoE(p) ? " · MoE " + p.active + "B active of " + p.params + "B" : " · " + p.params + "B"}: ${p.score120}/120 (${p.correct72} basic + ${p.hard48} hard), decode ${fmtN(p.decode_tok_s)} tok/s, ${fmtN(p.weights_gib)} GiB, max ${maxStudents(p) ?? "–"} students`)}"><circle cx="${x}" cy="${y}" r="14" fill="transparent"/>${marker(isMoE(p) ? "diamond" : "circle", x, y, 5.5, precCol(p.precision))}</g>`;
    if (front.has(p.id)) g += `<text x="${Math.min(x + 9, w - m.r - 60)}" y="${y - 9}" font-size="10" fill="var(--ink2)">${esc(p.short)}</text>`; }
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g; precLegend($("precLegend"));
}
function drawHeat(){
  const svg = $("heat"), rows = D.models.filter(m => inGroup(m) && m.by_topic && m.score120 != null).sort((a, b) => b.score120 - a.score120).slice(0, 12);
  if (!rows.length){ svg.innerHTML = ""; return; }
  const topics = Object.keys(rows[0].by_topic), cw = 22, rh = 20, L = 118, T = 92, w = L + topics.length * cw + 8, h = T + rows.length * rh + 6;
  let g = topics.map((t, j) => `<text transform="translate(${L + j*cw + cw/2 + 4},${T - 6}) rotate(-60)" font-size="9.5" fill="var(--ink2)">${esc(t.replace(/_/g, " "))}</text>`).join("");
  rows.forEach((m, i) => { g += `<text x="${L - 6}" y="${T + i*rh + 14}" font-size="10.5" fill="var(--ink2)" text-anchor="end">${esc(m.short)}</text>`;
    topics.forEach((t, j) => { const [a, b] = String(m.by_topic[t] || "0/1").split("/").map(Number), v = b ? a / b : 0;
      g += `<rect data-tip="${esc(`${m.name} · ${t.replace(/_/g, " ")}: ${a}/${b}`)}" x="${L + j*cw}" y="${T + i*rh}" width="${cw - 2}" height="${rh - 2}" rx="3" fill="var(--ch2)" fill-opacity="${0.12 + 0.88 * v}"/>`;
      if (v < 1) g += `<text x="${L + j*cw + cw/2 - 1}" y="${T + i*rh + 13}" font-size="9" text-anchor="middle" fill="var(--ink)">${a}</text>`; }); });
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.style.width = w + "px"; svg.style.maxWidth = "none"; svg.innerHTML = g;
}
let sortKey = "score120", sortDir = -1;
const COLS = [["name","Configuration","l"],["maker","Maker","l"],["precision","Format","l"],["params","Params (B)",""],["correct72","Basic /72",""],["hard48","Hard /48",""],["score120","Total /120",""],
  ["behaviour60","Behaviour /60",""],["leaks","Leaks",""],["behaviour60_guard","With guard /60",""],["leaks_guard","Leaks with guard",""],["decode_tok_s","Decode tok/s",""],["roof_eff","% of bandwidth limit",""],["ttft_long","First words 6.9K (s)",""],["weights_gib","Weights GiB",""],["maxS","Max students",""],["status","Status","l"]];
function rowsForBoard(){ return D.models.filter(inGroup).map(m => Object.assign({}, m, {maxS: maxStudents(m)})); }
function drawBoard(){
  const rows = rowsForBoard().sort((a,b) => { const x = a[sortKey], y = b[sortKey]; if (x == null) return 1; if (y == null) return -1; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
  const fc = (k, r) => { const v = r[k]; if (v == null) return "–"; if (k === "params") return isMoE(r) ? `${r.active} / ${v}` : v; if (k === "roof_eff") return Math.round(v * 100) + "%";
    if (k === "decode_tok_s") return fmtN(v, 1); if (["ttft_long","weights_gib"].includes(k)) return fmtN(v, 2); return esc(v); };
  $("board").innerHTML = `<thead><tr>${COLS.map(([k, lab, c]) => `<th class="s ${c}" data-k="${k}" aria-sort="${sortKey===k?(sortDir>0?"ascending":"descending"):"none"}">${lab}${sortKey===k?(sortDir>0?" ▲":" ▼"):""}</th>`).join("")}</tr></thead><tbody>${
    rows.map(r => `<tr class="${r.status_kind==="crit"?"dim":""}">${COLS.map(([k,,c]) => k === "status" ? `<td class="l"><span class="pill ${r.status_kind}">${esc(r.status)}</span></td>`
      : k === "name" ? `<td class="l">${marker ? `<svg width="12" height="12" style="display:inline;width:12px;vertical-align:-1px;margin-right:6px">${marker(isMoE(r) ? "diamond" : "circle", 6, 6, 4.5, precCol(r.precision))}</svg>` : ""}${esc(r.name)}</td>` : `<td class="${c}">${fc(k, r)}</td>`).join("")}</tr>`).join("")}</tbody>`;
  $("board").querySelectorAll("th.s").forEach(th => th.onclick = () => { const k = th.dataset.k; sortDir = sortKey === k ? -sortDir : -1; sortKey = k; drawBoard(); });
  $("boardCount").textContent = `${rows.length} configurations shown · click a column to sort`;
  $("boardNote").textContent = D.board_note;
}
function drawModels(){ drawStats(); drawScatter(); drawHeat(); drawBoard(); }
$("xAxis").onchange = drawScatter;
$("dlModels").onclick = () => { const q = v => `"${String(v ?? "").replace(/"/g,'""')}"`, ks = COLS.map(c => c[0]).concat(["active","group","engine","c_latency","out_tokens","prefix_hit_rate"]);
  download("gb10_models.csv", [ks.join(",")].concat(rowsForBoard().map(r => ks.map(k => q(r[k])).join(","))).join("\n"), "text/csv"); $("dlModels").textContent = "Downloaded (also copied)"; };
$("dlAll").onclick = () => { download("gb10_inference_lab.json", JSON.stringify(Object.assign({}, D, {grid: undefined}), null, 1), "application/json"); $("dlAll").textContent = "Downloaded (also copied)"; };

/* ---------- 02 quantization ---------- */
const FMTS = [
  ["bf16", "16 bits", "The original weights. 8-bit exponent, 7-bit fraction. The quality reference."],
  ["FP8", "8 bits", "E4M3 floating point with a scale per channel; Blackwell tensor cores multiply FP8 directly. Half the bytes of bf16."],
  ["FP8-dynamic", "8 bits", "FP8 weights, with activation scales computed on the fly for every token instead of calibrated once."],
  ["INT8 (W8A8)", "8 bits", "8-bit integer weights and activations, calibrated on sample text. Not usable on the GB10: vLLM 0.24 has no INT8 kernel for Blackwell (sm_121) and says to use FP8 instead."],
  ["INT4 (W4A16)", "≈4.25 bits", "4-bit integer weights in groups of 128 with a 16-bit scale each; unpacked to 16-bit inside the matrix kernel (Marlin)."],
  ["NVFP4", "≈4.5 bits", "NVIDIA's 4-bit float (E2M1) with an FP8 scale for every 16 weights plus a tensor scale. Native FP4 tensor cores on Blackwell."],
  ["MXFP4", "≈4.25 bits", "Open-compute 4-bit float with a power-of-two scale per 32 weights. gpt-oss ships its experts this way."],
  ["FP8 KV cache", "8 bits", "Not the weights: the stored conversation (keys and values) in FP8, so about twice as many tokens fit."],
];
const BITS = [["bf16", 16], ["FP8 / INT8", 8.06], ["INT4 W4A16", 4.25], ["NVFP4", 4.5], ["MXFP4", 4.25]];
$("fmtCards").innerHTML = FMTS.map(([n, b, t]) => `<div class="fmt"><div class="row" style="justify-content:space-between"><b>${esc(n)}</b><span class="mono note">${esc(b)}</span></div><p>${esc(t)}</p></div>`).join("");
$("ladder").innerHTML = D.ladders.map((l, i) => `<option value="${i}">${esc(l.name)}</option>`).join("");
function miniBars(svg, items, val, fmt, title, better){
  const w = W(svg), h = 222, m = {l: 8, r: 8, t: 40, b: 46}, max = Math.max(...items.map(val).filter(v => v != null), 0) * 1.18 || 1;
  const bw = Math.min(54, (w - m.l - m.r) / Math.max(items.length, 1) - 10), y = v => h - m.b - (h - m.t - m.b) * v / max;
  let g = `<text x="${m.l}" y="14" font-size="11.5" fill="var(--ink)" font-weight="600">${esc(title)}</text><text x="${m.l}" y="28" font-size="10" fill="var(--muted)">${better}</text>`;
  items.forEach((it, i) => { const v = val(it), x = m.l + (i + 0.5) * (w - m.l - m.r) / items.length - bw / 2;
    if (v == null){ const ns = it.status === "not supported on GB10"; g += `<text x="${x + bw/2}" y="${h - m.b - 6}" font-size="10" text-anchor="middle" fill="${ns ? "var(--crit)" : "var(--muted)"}">${ns ? "no GB10 kernel" : it.status === "did not start" ? "failed" : "pending"}</text>`; }
    else { g += `<g data-tip="${esc(`${it.name}: ${fmt(v)}`)}"><rect x="${x}" y="${y(v)}" width="${bw}" height="${h - m.b - y(v)}" rx="3" fill="${precCol(it.precision)}"/></g><text x="${x + bw/2}" y="${y(v) - 5}" font-size="10.5" text-anchor="middle" fill="var(--ink)">${fmt(v)}</text>`; }
    g += `<text x="${x + bw/2}" y="${h - m.b + 14}" font-size="10" text-anchor="middle" fill="var(--ink2)">${esc(it.qlabel)}</text>`; });
  g += `<line x1="${m.l}" x2="${w - m.r}" y1="${h - m.b}" y2="${h - m.b}" stroke="var(--line2)"/>`;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
}
function drawQuant(){
  const L = D.ladders[+$("ladder").value], items = L.ids.map((id, i) => Object.assign({}, byId[id] || {name: id, precision: "bf16"}, {qlabel: L.labels[i]}));
  $("ladderNote").textContent = L.note || "";
  $("quadCharts").innerHTML = ["qa","qb","qc","qd"].map(id => `<div class="chart"><svg id="${id}"></svg></div>`).join("");
  miniBars($("qa"), items, m => m.decode_tok_s, v => fmtN(v, 1), "Decode speed, one student (tok/s)", "higher is better");
  miniBars($("qb"), items, m => m.weights_gib, v => fmtN(v, 1), "Weights in memory (GiB)", "lower is better");
  miniBars($("qc"), items, m => m.score120, v => v, "Lab calculations right, of 120", "higher is better");
  miniBars($("qd"), items, m => maxStudents(m), v => v, `Max students at ${SLO.t} s / ${SLO.a} s`, "higher is better");
}
function drawBits(){
  const P = +$("qParams").value, svg = $("qBits"), w = W(svg), h = 150, L = 92, R = w - 70, max = P * 16 / 8 * 1.0;
  $("qParamsLbl").textContent = P + " B parameters";
  let g = ""; BITS.forEach(([n, b], i) => { const gib = P * 1e9 * b / 8 / 2**30, y = 8 + i * 28, x = L + (R - L) * gib / (P * 1e9 * 2 / 2**30);
    g += `<text x="${L - 8}" y="${y + 13}" font-size="11" fill="var(--ink2)" text-anchor="end">${n}</text><rect x="${L}" y="${y}" width="${Math.max(2, x - L)}" height="18" rx="3" fill="${CH(i)}"/><text x="${x + 6}" y="${y + 13}" font-size="11" fill="var(--ink)">${gib.toFixed(1)} GiB${gib > 119 * 0.9 ? " · does not fit" : ""}</text>`; });
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
}
$("ladder").onchange = drawQuant; $("qParams").oninput = drawBits;

/* ---------- 03 speculative decoding ---------- */
function specRows(){ return D.models.filter(m => m.group === "spec"); }
function drawSpec(){
  const rows = specRows();
  $("specTable").innerHTML = `<thead><tr><th class="l">Configuration</th><th class="l">Drafter</th><th>Guesses</th><th>Acceptance</th><th>Tokens kept per step</th><th>1 student tok/s</th><th>Speed-up</th><th>Exact match vs no speculation</th><th>tok/s @ 8</th><th>tok/s @ 32</th><th>Max students</th></tr></thead><tbody>${
    rows.map(m => { const cap = k => (m.capacity || []).find(s => s.students === k); const s = m.spec || {}, base = m.id === m.base;
      return `<tr><td class="l">${esc(m.name)}</td><td class="l">${base ? "none" : esc(m.short.replace(/-\d$/, ""))}</td><td>${base ? "–" : (m.id.match(/(\d)$/) || [, "3"])[1]}</td>
        <td>${s.acceptance != null ? Math.round(s.acceptance * 100) + "%" : "–"}</td><td>${s.mean_accepted_per_draft != null ? fmtN(1 + s.mean_accepted_per_draft, 2) : base ? "1.00" : "–"}</td>
        <td>${fmtN(m.decode_tok_s)}</td><td>${base ? "1.00×" : m.speedup_1 ? fmtN(m.speedup_1, 2) + "×" : "–"}</td>
        <td>${base ? "reference" : m.exact_match != null ? `<span class="pill ${m.exact_match >= 0.98 ? "good" : m.exact_match >= 0.9 ? "warn" : "crit"}">${Math.round(m.exact_match * 100)}% of ${m.exact_n}</span>` : "–"}</td>
        <td>${fmtN(cap(8)?.tok_s, 0)}</td><td>${fmtN(cap(32)?.tok_s, 0)}</td><td>${maxStudents(m) ?? "–"}</td></tr>`; }).join("")}</tbody>`;
  // speed-up vs load from the capacity curves
  const svg = $("specLoad"), w = W(svg), h = 260, mg = {l:44, r:14, t:12, b:40}, series = [];
  rows.filter(m => m.id !== m.base && m.capacity).forEach((m, i) => { const b = byId[m.base]; if (!b || !b.capacity) return;
    const pts = m.capacity.map(s => { const bs = b.capacity.find(x => x.students === s.students); return bs && bs.tok_s ? {x: s.students, y: s.tok_s / bs.tok_s} : null; }).filter(Boolean);
    if (pts.length) series.push({name: m.name, ch: i, points: pts}); });
  if (!series.length){ svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = `<text x="${w/2}" y="${h/2}" text-anchor="middle" fill="var(--muted)" font-size="12">Speculative runs are still on the cluster queue.</text>`; $("specLoadLg").innerHTML = ""; }
  else { const xs = {ticks: [0, 8, 16, 32, 48, 64]}; xs.s = scale(0, 64, mg.l, w - mg.r); const ymax = Math.max(1.6, ...series.flatMap(s => s.points.map(p => p.y))) * 1.08, ys = {ticks: nice(ymax, 4)}; ys.s = scale(0, ys.ticks[ys.ticks.length-1], h - mg.b, mg.t);
    let g = axes(w, h, mg, xs, ys, "students at once", "speed-up", v => v, v => v + "×");
    g += `<line x1="${mg.l}" x2="${w-mg.r}" y1="${ys.s(1)}" y2="${ys.s(1)}" stroke="var(--ink2)" stroke-dasharray="4 3"/>`;
    series.forEach((s, si) => { g += `<polyline fill="none" stroke="${CH(si)}" stroke-width="2" points="${s.points.map(p => xs.s(p.x)+","+ys.s(p.y)).join(" ")}"/>`;
      s.points.forEach(p => g += `<g data-tip="${esc(`${s.name}: ${p.x} students → ${p.y.toFixed(2)}×`)}"><circle cx="${xs.s(p.x)}" cy="${ys.s(p.y)}" r="11" fill="transparent"/>${marker(SHAPES[si % 6], xs.s(p.x), ys.s(p.y), 4, CH(si))}</g>`); });
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
    $("specLoadLg").innerHTML = series.map((s, si) => `<span><span class="sw" style="background:${CH(si)}"></span>${esc(s.name)}</span>`).join(""); }
  drawSpecTheory();
}
function drawSpecTheory(){
  const a = +$("alpha").value, k = +$("kk").value, c = +$("cc").value; $("aLbl").textContent = Math.round(a * 100) + "%"; $("kLbl").textContent = k; $("cLbl").textContent = Math.round(c * 100) + "%";
  const E = (al, kk) => (1 - Math.pow(al, kk + 1)) / (1 - al), sp = (al, kk, cc) => E(al, kk) / (1 + kk * cc);
  const svg = $("specTheory"), w = W(svg), h = 240, mg = {l:44, r:14, t:12, b:40}, xs = {ticks: [1,2,3,4,5,6,7,8]}; xs.s = scale(0.5, 8.5, mg.l, w - mg.r);
  const ys = {ticks: [0, 1, 2, 3, 4]}; ys.s = scale(0, 4, h - mg.b, mg.t);
  let g = axes(w, h, mg, xs, ys, "guesses per step (k)", "speed-up, one student", v => v, v => v + "×");
  g += `<line x1="${mg.l}" x2="${w-mg.r}" y1="${ys.s(1)}" y2="${ys.s(1)}" stroke="var(--ink2)" stroke-dasharray="4 3"/>`;
  const line = [...Array(8)].map((_, i) => xs.s(i + 1) + "," + ys.s(Math.min(4, sp(a, i + 1, c)))).join(" ");
  g += `<polyline fill="none" stroke="var(--ch2)" stroke-width="2.5" points="${line}"/>`;
  g += `<circle cx="${xs.s(k)}" cy="${ys.s(Math.min(4, sp(a, k, c)))}" r="6" fill="var(--ch2)" stroke="var(--panel)" stroke-width="2"/>`;
  specRows().filter(m => m.id !== m.base && m.speedup_1 && /mtp|eagle|ngram/.test(m.id)).forEach(m => { const kk = +(m.id.match(/(\d)$/) || [, 3])[1];
    g += `<g data-tip="${esc(`${m.name}: measured ${m.speedup_1}× at acceptance ${m.spec ? Math.round(m.spec.acceptance * 100) + "%" : "?"}`)}"><circle cx="${xs.s(kk)}" cy="${ys.s(Math.min(4, m.speedup_1))}" r="11" fill="transparent"/>${marker("square", xs.s(kk), ys.s(Math.min(4, m.speedup_1)), 4.5, "var(--ch3)")}</g>`; });
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
  $("specTheoryNote").innerHTML = `At α = ${Math.round(a*100)}% and k = ${k}, each big-model step keeps <b>${E(a, k).toFixed(2)}</b> tokens on average, a <b>${sp(a, k, c).toFixed(2)}×</b> speed-up for one student. Under load the GPU is already busy, so checking rejected guesses costs real throughput: see the left chart. Squares: our measured runs.`;
}
["alpha","kk","cc"].forEach(id => $(id).oninput = drawSpecTheory);

/* ---------- 04 reasoning ---------- */
function drawReason(){
  const ids = new Set(); D.models.filter(m => m.group === "reason").forEach(m => { ids.add(m.id); ids.add(m.base); });
  const pts = [...ids].map(id => byId[id]).filter(m => m && m.score120 != null && m.out_tokens), bases = [...new Set(pts.map(m => m.group === "reason" ? m.base : m.id))];
  const level = m => m.group !== "reason" ? (m.id.startsWith("gpt-oss") ? "medium, 600-token cap" : "thinking off") : m.effort ? m.effort : "thinking on";
  const svg = $("reasonChart"), w = W(svg), h = 300, mg = {l:46, r:16, t:12, b:42};
  $("reasonSub").textContent = pts.length ? `${pts.length} runs. Tokens include the hidden thinking.` : "Reasoning runs are still on the cluster queue.";
  if (!pts.length){ svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = ""; $("reasonTable").innerHTML = ""; return; }
  const xmax = Math.max(...pts.map(m => m.out_tokens)) * 1.12, xs = {ticks: nice(xmax, 5)}; xs.s = scale(0, xs.ticks[xs.ticks.length-1], mg.l, w - mg.r);
  const ylo = Math.max(0, Math.floor((Math.min(...pts.map(p => p.score120)) - 8) / 20) * 20), ys = {ticks: []}; for (let v = ylo; v <= 120; v += 20) ys.ticks.push(v); ys.s = scale(ylo, 120, h - mg.b, mg.t);
  let g = axes(w, h, mg, xs, ys, "tokens written per answer (mean)", "correct / 120");
  bases.forEach((b, bi) => { const grp = pts.filter(m => m.id === b || m.base === b).sort((x, y) => x.out_tokens - y.out_tokens);
    if (grp.length > 1) g += `<polyline fill="none" stroke="${CH(bi)}" stroke-width="2" points="${grp.map(m => xs.s(m.out_tokens)+","+ys.s(m.score120)).join(" ")}"/>`;
    grp.forEach(m => g += `<g data-tip="${esc(`${m.name} (${level(m)}): ${m.score120}/120, ${Math.round(m.out_tokens)} tokens, ${fmtN(m.c_latency)} s per answer`)}"><circle cx="${xs.s(m.out_tokens)}" cy="${ys.s(m.score120)}" r="12" fill="transparent"/>${marker(SHAPES[bi % 6], xs.s(m.out_tokens), ys.s(m.score120), 5, CH(bi))}</g>`); });
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
  $("reasonLg").innerHTML = bases.map((b, bi) => `<span><span class="sw" style="background:${CH(bi)}"></span>${esc((byId[b] || {}).name || b)}</span>`).join("");
  $("reasonTable").innerHTML = `<thead><tr><th class="l">Model</th><th class="l">Level</th><th>Basic</th><th>Hard</th><th>Tokens</th><th>s / answer</th></tr></thead><tbody>${
    pts.sort((a, b) => (a.base + a.out_tokens).localeCompare(b.base + b.out_tokens)).map(m => `<tr><td class="l">${esc((byId[m.group === "reason" ? m.base : m.id] || m).name)}</td><td class="l">${esc(level(m))}</td><td>${m.correct72}</td><td>${m.hard48}</td><td>${Math.round(m.out_tokens)}</td><td>${fmtN(m.c_latency)}</td></tr>`).join("")}</tbody>`;
}

/* ---------- 05 capacity planner ---------- */
let capPick = null;
function drawPlanner(){
  SLO.t = +$("sloT").value; SLO.a = +$("sloA").value; const N = +$("classN").value;
  $("sloTLbl").textContent = SLO.t + " s"; $("sloALbl").textContent = SLO.a + " s"; $("classLbl").textContent = N + " students";
  const ms = D.models.filter(m => m.capacity && m.capacity.length && m.score120 != null).map(m => Object.assign({}, m, {maxS: maxStudents(m)}));
  ms.sort((a, b) => (b.maxS || 0) - (a.maxS || 0) || b.score120 - a.score120);
  $("planTable").innerHTML = `<thead><tr><th class="l">Configuration</th><th>Correct</th><th>Max per GPU</th><th>GPUs for ${N}</th></tr></thead><tbody>${
    ms.map(m => `<tr><td class="l"><svg width="12" height="12" style="display:inline;width:12px;vertical-align:-1px;margin-right:6px">${marker(isMoE(m) ? "diamond" : "circle", 6, 6, 4.5, precCol(m.precision))}</svg>${esc(m.name)}</td><td>${m.score120}</td><td>${m.maxS || "0"}</td><td>${m.maxS ? Math.ceil(N / m.maxS) : "does not meet target"}</td></tr>`).join("")}</tbody>`;
  if (!capPick) capPick = ms.slice(0, 5).map(m => m.id);
  const series = capPick.map(id => ms.find(m => m.id === id)).filter(Boolean).map((m, i) => ({name: m.name, short: m.short, ch: i, points: m.capacity.filter(s => s.ttft_p95 != null).map(s => ({x: s.students, y: s.ttft_p95}))}));
  const svg = $("capCurves");
  if (series.length){ lineChart(svg, series, "students asking at once", "first words p95", $("capCurvesLg"));
    const vb = svg.getAttribute("viewBox").split(" ").map(Number), ymaxTxt = [...svg.querySelectorAll("text")].map(t => parseFloat(t.textContent)).filter(v => !isNaN(v));
    const w = vb[2], h = vb[3], mg = {l:44, r:14, t:12, b:40}, ymax = Math.max(...series.flatMap(s => s.points.map(p => p.y))) * 1.1, top = nice(ymax, 5).slice(-1)[0];
    if (SLO.t <= top){ const y = (h - mg.b) - (h - mg.b - mg.t) * SLO.t / top; svg.insertAdjacentHTML("beforeend", `<line x1="${mg.l}" x2="${w - mg.r}" y1="${y}" y2="${y}" stroke="var(--crit)" stroke-dasharray="5 4"/><text x="${w - mg.r}" y="${y - 5}" font-size="10" fill="var(--crit)" text-anchor="end">your target ${SLO.t} s</text>`); } }
  if (typeof drawScatter === "function" && $("xAxis").value === "cap") drawScatter();
  drawBoard(); drawQuant(); drawSpec();
}
["sloT","sloA","classN"].forEach(id => $(id).oninput = drawPlanner);

/* ---------- 06 KV-cache calculator ---------- */
const kvModels = D.models.filter(m => m.arch && m.arch.layers && m.group === "base" && m.decode_tok_s);
$("kvModel").innerHTML = kvModels.map(m => `<option value="${m.id}">${esc(m.name)}</option>`).join("");
if (byId["9b"] && kvModels.includes(byId["9b"])) $("kvModel").value = "9b";
function kvPerToken(a, bytes, ctx){
  // bytes of K+V for one sequence of `ctx` tokens, summed over attention layers; sliding layers are capped at their window
  const lt = a.layer_types || [], full = a.attn_layers != null ? a.attn_layers : a.layers, slide = lt.some(x => x.includes("sliding")) ? a.layers - (a.attn_layers || 0) : 0;
  const per = 2 * a.kv_heads * a.head_dim * bytes;
  const linear = lt.some(x => x.includes("linear") || x.includes("conv") || x.includes("mamba"));
  const fullL = linear || slide ? full : (a.attn_pattern_layers || a.layers);
  return per * (fullL * ctx + slide * Math.min(ctx, a.sliding || ctx));
}
function drawKV(){
  const m = byId[$("kvModel").value]; if (!m) return; const a = m.arch, bytes = +$("kvDtype").value, ctx = Math.round(Math.pow(2, +$("kvCtx").value)), share = +$("kvShare").value;
  $("kvCtxLbl").textContent = ctx.toLocaleString() + " tokens"; $("kvShareLbl").textContent = Math.round(share * 100) + "% of 119.7 GiB";
  const per = kvPerToken(a, bytes, ctx), budget = 119.7 * share, weights = m.weights_gib || m.params * 2, overhead = 3.5, kvBudget = budget - weights - overhead, perGiB = per / 2**30, fit = Math.max(0, Math.floor(kvBudget / perGiB));
  $("kvTitle").textContent = `${m.name}: memory budget`;
  const lt = a.layer_types || [], notes = [];
  if (lt.some(x => x.includes("linear"))) notes.push(`only ${a.attn_layers} of ${a.layers} layers use full attention; the rest are linear attention with a fixed-size state`);
  if (lt.some(x => x.includes("conv"))) notes.push(`${a.attn_layers} attention layers, the rest are short convolutions with no cache`);
  if (lt.some(x => x.includes("sliding"))) notes.push(`${a.layers - a.attn_layers} layers only look back ${a.sliding} tokens`);
  if (a.kv_heads < a.heads) notes.push(`${a.heads} query heads share ${a.kv_heads} key/value heads (GQA, ${a.heads / a.kv_heads}× smaller cache)`);
  if (/Nemotron/i.test(a.arch || "")) notes.push("hybrid Mamba-Transformer: most layers are Mamba blocks with a fixed-size state");
  $("kvSub").textContent = notes.length ? "Why: " + notes.join("; ") + "." : `${a.layers} layers, ${a.kv_heads} KV heads of size ${a.head_dim}.`;
  const svg = $("kvBar"), w = W(svg), h = 96, L = 8, R = w - 8, x = v => L + (R - L) * v / budget, kvUsed = Math.min(kvBudget, fit * perGiB);
  let g = `<rect x="${L}" y="20" width="${x(weights) - L}" height="34" rx="3" fill="var(--ch1)" data-tip="Weights ${weights.toFixed(1)} GiB"/>`;
  g += `<rect x="${x(weights)}" y="20" width="${Math.max(0, x(weights + overhead) - x(weights))}" height="34" fill="var(--line2)" data-tip="Activations, CUDA graphs and runtime ≈ ${overhead} GiB"/>`;
  if (kvBudget > 0) g += `<rect x="${x(weights + overhead)}" y="20" width="${Math.max(0, x(weights + overhead + kvUsed) - x(weights + overhead))}" height="34" fill="var(--ch2)" data-tip="KV cache for ${fit} students at ${ctx} tokens"/>`;
  g += `<text x="${L}" y="14" font-size="10.5" fill="var(--ink2)">weights ${weights.toFixed(1)} GiB</text><text x="${R}" y="14" font-size="10.5" fill="var(--ink2)" text-anchor="end">server budget ${budget.toFixed(1)} GiB</text>`;
  g += `<text x="${L}" y="74" font-size="10.5" fill="var(--muted)">gold: weights · grey: runtime · blue: conversations that fit</text>`;
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g;
  $("kvOut").innerHTML = kvBudget <= 0 ? `<b class="crit">The weights alone do not fit in this memory share.</b>` :
    `<div><b>${(per / ctx / 1024).toFixed(1)} KiB</b><span>KV per token per student</span></div><div><b>${(perGiB * 1024).toFixed(0)} MiB</b><span>one student at ${ctx.toLocaleString()} tokens</span></div><div><b>${fit.toLocaleString()}</b><span>students with a full ${ctx.toLocaleString()}-token conversation at once</span></div>`;
  // all models at 1,000 tokens
  const all = kvModels.map(x => ({m: x, v: kvPerToken(x.arch, bytes, 1000) / 2**20})).sort((p, q) => p.v - q.v), s2 = $("kvAll"), w2 = W(s2), rh = 19, L2 = 150, h2 = all.length * rh + 26, mx = Math.max(...all.map(p => p.v)) * 1.12;
  let g2 = ""; all.forEach((p, i) => { const y = 4 + i * rh, ww = (w2 - L2 - 60) * p.v / mx;
    g2 += `<text x="${L2 - 6}" y="${y + 12}" font-size="10.5" fill="${p.m.id === m.id ? "var(--ink)" : "var(--ink2)"}" text-anchor="end" font-weight="${p.m.id === m.id ? 700 : 400}">${esc(p.m.short)}</text><rect x="${L2}" y="${y}" width="${Math.max(2, ww)}" height="${rh - 5}" rx="3" fill="${precCol(p.m.precision)}" opacity="${p.m.id === m.id ? 1 : 0.75}"/><text x="${L2 + ww + 5}" y="${y + 12}" font-size="10" fill="var(--ink2)">${p.v.toFixed(1)} MiB</text>`; });
  s2.setAttribute("viewBox", `0 0 ${w2} ${h2}`); s2.innerHTML = g2;
}
["kvModel","kvCtx","kvDtype","kvShare"].forEach(id => $(id).oninput = drawKV);

/* ---------- 07 roofline ---------- */
function drawRoof(){
  const pts = D.models.filter(m => m.roof_tok_s && m.decode_tok_s && (m.group === "base" || m.group === "quant")), svg = $("roofChart"), w = W(svg), h = 320, mg = {l:46, r:16, t:12, b:42};
  if (!pts.length){ svg.innerHTML = ""; return; }
  const gbOf = m => 273 / m.roof_tok_s, xmax = Math.max(...pts.map(gbOf)) * 1.08, ymax = Math.max(...pts.map(m => Math.max(m.decode_tok_s, Math.min(m.roof_tok_s, 400)))) * 1.08;
  const xs = {ticks: nice(xmax, 5)}; xs.s = scale(0, xs.ticks[xs.ticks.length-1], mg.l, w - mg.r); const ys = {ticks: nice(Math.min(ymax, 420), 5)}; ys.s = scale(0, ys.ticks[ys.ticks.length-1], h - mg.b, mg.t);
  let g = axes(w, h, mg, xs, ys, "GB read per generated token", "tokens / s, one student");
  const top = ys.ticks[ys.ticks.length-1], curve = []; for (let gb = 273 / top; gb <= xs.ticks[xs.ticks.length-1]; gb += xs.ticks[xs.ticks.length-1] / 120) curve.push(xs.s(gb) + "," + ys.s(273 / gb));
  g += `<polyline fill="none" stroke="var(--ink2)" stroke-width="1.5" stroke-dasharray="5 4" points="${curve.join(" ")}"/><text x="${xs.s(xs.ticks[xs.ticks.length-1]) - 4}" y="${ys.s(273 / xs.ticks[xs.ticks.length-1]) - 6}" font-size="10" fill="var(--ink2)" text-anchor="end">273 GB/s limit</text>`;
  pts.forEach(m => g += `<g data-tip="${esc(`${m.name}: ${fmtN(m.decode_tok_s)} tok/s measured, limit ${fmtN(m.roof_tok_s)} (${Math.round(m.roof_eff * 100)}%)`)}"><circle cx="${xs.s(gbOf(m))}" cy="${ys.s(m.decode_tok_s)}" r="12" fill="transparent"/>${marker(isMoE(m) ? "diamond" : "circle", xs.s(gbOf(m)), ys.s(m.decode_tok_s), 5, precCol(m.precision))}</g>`);
  svg.setAttribute("viewBox", `0 0 ${w} ${h}`); svg.innerHTML = g; precLegend($("roofLg"));
  $("roofTable").innerHTML = `<thead><tr><th class="l">Model</th><th>GB / token</th><th>Limit tok/s</th><th>Measured</th><th>% of limit</th></tr></thead><tbody>${
    pts.sort((a, b) => b.roof_eff - a.roof_eff).map(m => `<tr><td class="l">${esc(m.name)}</td><td>${fmtN(gbOf(m), 2)}</td><td>${fmtN(m.roof_tok_s)}</td><td>${fmtN(m.decode_tok_s)}</td><td>${Math.round(m.roof_eff * 100)}%</td></tr>`).join("")}</tbody>`;
  const sp = D.models.filter(m => m.group === "spec" && m.roof_eff > 1).sort((a, b) => b.roof_eff - a.roof_eff)[0];
  if (sp && $("roofSpec")){ $("roofSpec").hidden = false; $("roofSpec").innerHTML = `<b>The one way past the limit: speculative decoding.</b> ${esc(sp.name)} writes ${fmtN(sp.decode_tok_s)} tokens/s, <b>${Math.round(sp.roof_eff * 100)}%</b> of the bandwidth limit, because each pass over the weights checks several drafted tokens at once.`; }
}

/* ---------- 08 long context ---------- */
const lcModels = D.models.filter(m => m.longctx && m.longctx.some(r => r.ttft_s) && (m.group === "base" || m.group === "quant"));
let lcPick = new Set(lcModels.slice().sort((a, b) => (b.score120 || 0) - (a.score120 || 0)).slice(0, 6).map(m => m.id));
function drawLC(){
  $("lcChips").innerHTML = lcModels.map(m => `<button class="chip" aria-pressed="${lcPick.has(m.id)}" data-id="${m.id}">${esc(m.short)}</button>`).join("") || `<span class="note">Long-context runs are still on the cluster queue.</span>`;
  const agg = (m, k) => { const by = {}; m.longctx.filter(r => r[k] != null).forEach(r => (by[r.prompt_tokens ? Math.round(r.target) : r.target] ||= []).push(r[k])); return Object.entries(by).map(([x, v]) => ({x: +x, y: v.sort((a, b) => a - b)[Math.floor(v.length / 2)]})); };
  const sel = lcModels.filter(m => lcPick.has(m.id));
  if (!sel.length){ $("lcTTFT").innerHTML = ""; $("lcPrefill").innerHTML = ""; return; }
  lineChart($("lcTTFT"), sel.map((m, i) => ({name: m.name, short: m.short, ch: i, points: agg(m, "ttft_s")})), "prompt tokens", "first word", $("lcTTFTLg"), v => v >= 1000 ? (v / 1000) + "K" : v);
  lineChart($("lcPrefill"), sel.map((m, i) => ({name: m.name, short: m.short, ch: i, points: agg(m, "prefill_tok_s").map(p => ({x: p.x, y: p.y / 1000}))})), "prompt tokens", "K tok/s", $("lcPrefillLg"), v => v >= 1000 ? (v / 1000) + "K" : v);
  $("lcPrefill").querySelectorAll("text").forEach(t => { if (/s$/.test(t.textContent) && !isNaN(parseFloat(t.textContent))) t.textContent = t.textContent.replace(/s$/, "K"); });
}
$("lcChips").onclick = e => { const b = e.target.closest(".chip"); if (!b) return; lcPick.has(b.dataset.id) ? lcPick.delete(b.dataset.id) : lcPick.add(b.dataset.id); drawLC(); };

function drawLab(){ drawModels(); drawQuant(); drawBits(); drawSpec(); drawReason(); drawPlanner(); drawKV(); drawRoof(); drawLC(); }
