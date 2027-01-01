/*
 * The drawings of the empty states: things on a desk in thin pencil, true
 * proportions, one or two surfaces in quiet grey, little else. Runs in a
 * browser (it measures paths); render.mjs turns every scene into
 * components/empty-art/<name>.webp.
 */
globalThis.EmptyArt = (() => {
  const r = (v) => Math.round(v * 100) / 100
  const el = document.createElementNS("http://www.w3.org/2000/svg", "path")
  let h = 1
  const seed = (s) => { h = 11; for (const c of s) h = (h * 31 + c.charCodeAt(0)) >>> 0 }
  const rnd = () => { h = (h + 0x6d2b79f5) >>> 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
  const wave = (len, step) => { const v = Array.from({ length: Math.ceil(len / step) + 3 }, () => rnd() * 2 - 1); return (s) => { const t = s / step, i = Math.floor(t), f = t - i, k = f * f * (3 - 2 * f); return v[i] * (1 - k) + v[i + 1] * k } }

  /* The shape a nib leaves: thick one way, thin the other, lifted at the ends. */
  const nib = (d, { min, max, angle = -0.6, end = 0.25, vary = 0.1, lift = 7, drift = 0 }) => {
    let out = ""
    for (const sub of d.match(/M[^M]*/g)) {
      el.setAttribute("d", sub)
      const len = el.getTotalLength(), n = Math.max(3, Math.ceil(len / 0.8)), closed = /Z\s*$/i.test(sub)
      const P = Array.from({ length: n + 1 }, (_, i) => { const q = el.getPointAtLength((len * i) / n); return [q.x, q.y] }), w = wave(len, 20), q = wave(len, 34), T = [], W = []
      for (let i = 0; i <= n; i++) { const a = P[i ? i - 1 : closed ? n - 1 : 0], b = P[i < n ? i + 1 : closed ? 1 : n]; T.push(Math.atan2(b[1] - a[1], b[0] - a[0])); W.push(min + (max - min) * Math.abs(Math.sin(T[i] - angle)) ** 1.3) }
      const S = W.map((_, i) => { let s = 0, c = 0; for (let k = -4; k <= 4; k++) { const j = closed ? (i + k + n) % n : i + k; if (j >= 0 && j <= n) { s += W[j]; c++ } } return s / c })
      const L = [], R = []
      for (let i = 0; i <= n; i++) {
        const s = (len * i) / n, e = closed ? 1 : Math.min(1, end + s / lift, end + (len - s) / lift), k = (S[i] / 2) * e * (1 + w(s) * vary * (closed ? Math.min(1, s / 9, (len - s) / 9) : 1))
        const o = q(s) * drift; P[i] = [P[i][0] - Math.sin(T[i]) * o, P[i][1] + Math.cos(T[i]) * o]
        L.push(`${r(P[i][0] - Math.sin(T[i]) * k)} ${r(P[i][1] + Math.cos(T[i]) * k)}`); R.unshift(`${r(P[i][0] + Math.sin(T[i]) * k)} ${r(P[i][1] - Math.cos(T[i]) * k)}`)
      }
      out += closed ? `M${L.join("L")}ZM${R.join("L")}Z` : `M${L.join("L")}L${R.join("L")}Z`
    }
    return out
  }
  const FILTERS = `<svg width="0" height="0" style="position:absolute" aria-hidden="true"><defs>
    <filter id="graphite" filterUnits="userSpaceOnUse" x="-10" y="-10" width="220" height="160"><feTurbulence type="fractalNoise" baseFrequency="1.3" numOctaves="2" seed="4" result="n"/><feDisplacementMap in="SourceGraphic" in2="n" scale=".45" xChannelSelector="R" yChannelSelector="G" result="s"/><feColorMatrix in="n" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.7 0 0 0 -.02" result="g"/><feComposite in="s" in2="g" operator="in"/></filter>
    <filter id="smudge" filterUnits="userSpaceOnUse" x="-10" y="-10" width="220" height="160"><feGaussianBlur in="SourceGraphic" stdDeviation=".5" result="b"/><feTurbulence type="fractalNoise" baseFrequency=".9" numOctaves="2" seed="9" result="n"/><feColorMatrix in="n" values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.5 0 0 0 -.15" result="g"/><feComposite in="b" in2="g" operator="in"/></filter>
  </defs></svg>`

  const oval = (x, y, a, b) => `M${x - a} ${y}C${x - a} ${y - b * 1.33} ${x + a} ${y - b * 1.33} ${x + a} ${y}C${x + a} ${y + b * 1.33} ${x - a} ${y + b * 1.33} ${x - a} ${y}Z`

  /* One side of a thing, drawn in one go and never ruler-straight. */
  const edge = ([x1, y1], [x2, y2], bow = 0.35) => { const l = Math.hypot(x2 - x1, y2 - y1) || 1; return `M${r(x1)} ${r(y1)}Q${r((x1 + x2) / 2 - ((y2 - y1) / l) * bow)} ${r((y1 + y2) / 2 + ((x2 - x1) / l) * bow)} ${r(x2)} ${r(y2)}` }
  const shape = (pts, more = {}) => ({ p: `M${pts.map((q) => q.join(" ")).join("L")}Z`, ...more, l: [...pts.map((q, i) => edge(q, pts[(i + 1) % pts.length], i % 2 ? 0.3 : -0.3)), ...(more.l ?? [])] })
  const rect = (x, y, w, h, more) => shape([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], more)
  const turn = (cx, cy, deg) => (x, y) => { const a = (deg * Math.PI) / 180; return [r(cx + x * Math.cos(a) - y * Math.sin(a)), r(cy + x * Math.sin(a) + y * Math.cos(a))] }
  const G = 113.5

  const calendar = [
    { p: "M62.4 46.7H116.3V101.6L103.5 113.5H62.4Z", l: [
      "M62.5 46.7C62.3 69 62.5 91 62.3 113.6", "M62.2 46.8C80 46.5 98 47 116.4 46.7", "M116.2 46.5C116.4 65 116.2 84 116.4 101.6", "M62.1 113.5C76 113.7 90 113.4 103.6 113.5", "M62.4 58C80 57.7 98 58.2 116.3 57.8"],
      t: ["M63 47.3H115.8V57.4H63Z"], b: ["M84.8 75.6C87.7 74.5 89.7 72.9 90.9 70.8C91.2 80.2 91 89.6 91.1 98.9", "M86.2 99.1C89.5 98.7 93 99.2 96.2 98.9"] },
    { p: "M116.4 101.5C112.4 102.9 108 103.1 104.7 102.5C105.7 106.4 105.2 110.4 103.5 113.5Z", l: ["M116.4 101.5C112.4 102.9 108 103.1 104.7 102.5C105.7 106.4 105.2 110.4 103.5 113.5C108 109.4 112.4 105 116.4 101.5"], t: ["M116.4 101.5C112.4 102.9 108 103.1 104.7 102.5C105.7 106.4 105.2 110.4 103.5 113.5Z"] },
    { l: ["M76 50.5C74.7 47.5 74.8 42.8 76.3 42.8C77.7 42.8 77.8 46.4 77.1 49", "M101.8 50.5C100.5 47.5 100.6 42.8 102.1 42.8C103.5 42.8 103.6 46.4 102.9 49"] },
  ]
  const CUP = "M131.6 92.4C131.8 101 134 109.2 138.8 112.5C142 113.5 146.5 113.5 149.4 112.5C154.2 109.2 156.4 101 156.6 92.4"
  const cup = [
    { l: ["M156.1 96.2C161.6 94.8 163.9 99 161.3 102.7C159.8 104.7 157.1 105.7 154.5 105.9"] },
    { p: CUP + "Z", l: [CUP], t: ["M149.5 95C149.5 103 147.5 109.5 144.5 113C151.5 113 156 104 156.3 93Z"] },
    { p: oval(144.1, 92.3, 12.5, 2.5), l: [oval(144.1, 92.3, 12.5, 2.5)] },
  ]
  const PEN = (x, y = G) => ({ p: `M${x} ${y - 4}H${x + 22}L${x + 28.5} ${y - 2}L${x + 22} ${y}H${x}Z`, l: [`M${x} ${y - 4}C${x + 7} ${y - 4.3} ${x + 15} ${y - 3.9} ${x + 22} ${y - 4.1}L${x + 28.5} ${y - 2}L${x + 22} ${y}C${x + 15} ${y - 0.1} ${x + 7} ${y + 0.2} ${x} ${y}C${x - 1} ${y - 1.3} ${x - 1} ${y - 2.7} ${x} ${y - 4}`], h: [`M${x + 4.5} ${y - 4}V${y}`, `M${x + 21.8} ${y - 4}C${x + 20.9} ${y - 2.7} ${x + 20.9} ${y - 1.3} ${x + 21.8} ${y}`] })
  const card = (at, w, h) => { const q = [at(-w / 2, -h / 2), at(w / 2, -h / 2), at(w / 2, h / 2), at(-w / 2, h / 2)], ln = (x1, y, x2) => edge(at(x1, y), at(x2, y), 0.2), [ox, oy] = at(-w / 2 + 10.5, -h / 2 + 11); return shape(q, { l: [oval(ox, oy, 4.7, 4.7), ln(-w / 2 + 20.5, -h / 2 + 9.3, -w / 2 + 41)], h: [ln(-w / 2 + 20.5, -h / 2 + 13.8, -w / 2 + 33), ln(-w / 2 + 6.5, h / 2 - 9.7, -w / 2 + 26), ln(-w / 2 + 6.5, h / 2 - 6, -w / 2 + 19)] }) }

  const notebook = [
      shape([[68, 46], [117, 46], [117, 110.5], [68, 110.5]], { h: [edge([69, 112.2], [116, 112.2])], t: ["M68.6 46.6H76.5V110H68.6Z"], l: [edge([76.7, 46], [76.7, 110.5]), edge([108, 46], [108, 110.5])] }),
      rect(83.5, 57, 18.5, 11, { h: [edge([87, 61], [98.5, 61]), edge([87, 64.3], [94.5, 64.3])] }), { l: [edge([68, 110.5], [68, G]), edge([68, G], [117, G]), edge([117, G], [117, 110.5])] }]

  /* c: the middle. z: what is drawn, back to front: p the paper that hides what is behind, t grey surfaces, h faint lines, l lines, b bold ones, m a transform. h: faint lines of the whole. */
  const SCENES = {
    calendarCup: { c: 111, z: [...calendar, ...cup], h: ["M118.9 49.5C119.1 70 118.9 92 119 113.5M108 113.5H119", "M126.4 112.9C133 115.9 155 115.9 161.8 112.9", "M44 113.6H59M165 113.6H178"] },
    calendar: { c: 90.5, z: calendar, h: ["M118.9 49.5C119.1 70 118.9 92 119 113.5M108 113.5H119", "M44 113.6H58M123 113.6H137"] },
    invoicePaid: { c: 108, z: [
      shape([[66, 41], [120, 41], [120, G], [66, G]], { l: [oval(75, 51, 3.9, 3.9), edge([96, 50], [112, 50]), edge([72, 91.5], [114, 91.5])], h: [64, 71, 78].flatMap((y, i) => [edge([72, y], [[94, 89, 97][i], y]), edge([105, y], [114, y])]), b: [edge([101, 98], [114, 98])], t: ["M66.6 92H119.4V104H66.6Z"] }),
      { p: oval(119.5, 78, 9.5, 9.5), l: [oval(119.5, 78, 9.5, 9.5)], b: ["M115 78.4C116.3 79.5 117.3 80.8 118.1 82.2C119.8 79 121.9 76.2 124.4 74"] }, PEN(134)],
      h: ["M46 113.6H62M124 113.6H131M166 113.6H172"] },
    businessCards: { c: 100, z: [shape([[-31, -18.5], [31, -18.5], [31, 18.5], [-31, 18.5]].map(([x, y]) => turn(108, 72, 9)(x, y)), { t: [`M${[[-31, -18.5], [31, -18.5], [31, 18.5], [-31, 18.5]].map(([x, y]) => turn(108, 72, 9)(x, y).join(" ")).join("L")}Z`] }), card(turn(94, 87, -5), 62.6, 37)], h: ["M74 112.5C90 111.5 108 110 126 108.4"] },
    addressBook: { c: 106, z: [
      ...[0, 1, 2, 3].map((i) => rect(112, 52 + i * 13.5, 9.5, 10, i % 2 ? {} : { t: [`M117.5 ${52.5 + i * 13.5}H121V${61.5 + i * 13.5}H117.5Z`] })),
      shape([[66, 46], [117, 46], [117, G], [66, G]], { l: [edge([74.5, 46], [74.5, G])], t: ["M66.6 46.6H74.3V113H66.6Z"] }),
      { l: [oval(95.7, 70.5, 4.5, 4.9), "M86.6 87.5C87 80.5 91 78 95.7 78S104.4 80.5 104.8 87.5"] }, PEN(133)], h: ["M46 113.6H61M122 113.6H129M165 113.6H171"] },
  }

  /* A surface in quiet grey. */
  const tone = (d) => ({ t: [d] })
  const ground = (a, b, c, d) => [`M${a} 113.6H${b}`, `M${c} 113.6H${d}`]
  const poly = (q) => `M${q.map((p) => p.join(" ")).join("L")}Z`
  const mix = (...l) => l.reduce((a, b) => ({ ...a, ...b, l: [...(a.l ?? []), ...(b.l ?? [])], h: [...(a.h ?? []), ...(b.h ?? [])], t: [...(a.t ?? []), ...(b.t ?? [])] }))
  const lines = (x, ys, ws) => ys.map((y, i) => edge([x, y], [x + ws[i], y], 0.2))

  const back = [[60, 88], [72, 67], [128, 67], [140, 88]]
  const TRAY = "M60 88H84C86.5 88 86 96 91 96H109C114 96 113.5 88 116 88H140V113.5H60Z"
  const sheetBack = [[-26, -34.5], [26, -34.5], [26, 34.5], [-26, 34.5]].map(([x, y]) => turn(93, 78.5, -6)(x, y))
  const fold = (x, y, c = 11) => mix({ p: `M${x - c} ${y}V${y + c}H${x}Z`, l: [`M${x - c} ${y}C${x - c - 0.2} ${y + 4} ${x - c + 0.2} ${y + 8} ${x - c} ${y + c}C${x - 7} ${y + c + 0.2} ${x - 3} ${y + c - 0.2} ${x} ${y + c}`] }, tone(`M${x - c} ${y}V${y + c}H${x}Z`))
  const pageOf = (x, y, w, h, more, c = 11) => shape([[x, y], [x + w - c, y], [x + w, y + c], [x + w, y + h], [x, y + h]], more)
  const head = (x) => [`M${x - 4.2} 64.6L${x} 67.5L${x - 4.4} 70.5`, `M${x - 4.2} 99.1L${x} 102L${x - 4.4} 105`]
  const wk = (i, k, n, t) => { const x = 52 + i * 14.4 + 1.8, y = 64.5 + k * 15.8, w = n * 14.4 - 3.6; return rect(x, y, w, 9, t ? tone(`M${x} ${y}H${x + w}V${y + 9}H${x}Z`) : {}) }
  const sandTop = "M86.3 60.5H113.7C111 68 102 72.5 100 78.5C98 72.5 89 68 86.3 60.5Z", sandLow = "M84.6 108.8C87.5 101 94 97 100 97S112.5 101 115.4 108.8Z"
  Object.assign(SCENES, {
    invoice: { c: 108, z: [
      shape([[66, 41], [120, 41], [120, G], [66, G]], mix({ l: [oval(75, 51, 3.9, 3.9), edge([96, 50], [112, 50]), edge([72, 91.5], [114, 91.5])], h: [64, 71, 78].flatMap((y, i) => [edge([72, y], [[94, 89, 97][i], y]), edge([105, y], [114, y])]), b: [edge([101, 98], [114, 98])] }, tone("M66.6 92H119.4V104H66.6Z"))), PEN(134)], h: [...ground(46, 62, 124, 131), "M166 113.6H172"] },
    hourglass: { c: 100, z: [
      mix({ p: "M84 50.5C84 66 97 72 97 79.5C97 87 84 93 84 109H116C116 93 103 87 103 79.5C103 72 116 66 116 50.5Z", l: ["M84 50.5C84 66 97 72 97 79.5C97 87 84 93 84 109", "M116 50.5C116 66 103 72 103 79.5C103 87 116 93 116 109"], h: ["M86.5 60.5C95 60 105 61 113.5 60.5", "M100 80.5V96.5", "M84.8 108C88 101 94 97 100 97S112 101 115.2 108"] }, tone(sandTop), tone(sandLow)),
      rect(79, 45.8, 42, 4.7), rect(79, 108.8, 42, 4.7)], h: ground(56, 74, 126, 144) },
    inboxTray: { c: 100, z: [shape(back, tone(poly(back))), { p: TRAY, l: ["M60 88C68 87.8 76 88.2 84 88C86.5 88 86 96 91 96C97 96.2 103 95.9 109 96C114 96 113.5 88 116 88C124 88.2 132 87.8 140 88", edge([140, 88], [140, G]), edge([140, G], [60, G]), edge([60, G], [60, 88])] }], h: ground(40, 55, 145, 160) },
    checklist: { c: 110, z: [
      shape([[68, 43], [120, 43], [120, G], [68, G]], mix({ l: [edge([68, 52], [120, 52]), ...[63, 76.5, 90].flatMap((y) => rect(75.5, y, 6.5, 6.5).l)], h: lines(88, [66.5, 80, 93.5], [24, 17, 26]) }, tone("M68.6 43.6H119.4V51.6H68.6Z"))), PEN(134)], h: [...ground(48, 64, 124, 131), "M166 113.6H172"] },
    pages: { c: 96, z: [shape(sheetBack, tone(poly(sheetBack))), pageOf(69, 44, 54, G - 44, { l: [edge([77, 57], [95, 57])], h: lines(77, [68, 75, 82, 89], [37, 31, 35, 20]) }), fold(123, 44), { ...PEN(0, 2), m: "translate(128 76) rotate(141)" }], h: ground(48, 60, 127, 144) },
    folder: { c: 101, z: [
      shape([[61, 54], [83, 54], [88, 60], [141, 60], [141, G], [61, G]], tone("M61.5 54.5H83L88 60.5H140.5V76H61.5Z")),
      shape([[-33, -20], [33, -20], [33, 24], [-33, 24]].map(([x, y]) => turn(101, 77, -2)(x, y)), { l: [edge([75, 65], [94, 64.4])], h: [edge([75, 69.8], [108, 68.7])] }),
      shape([[56, 75], [146, 75], [142, G], [60, G]], { h: [edge([72, 99], [96, 99]), edge([72, 103], [87, 103])] })], h: ground(40, 54, 148, 162) },
    clock: { c: 100, z: [{ l: ["M79 105L75 113.5M121 105L125 113.5"] }, rect(95.5, 37, 9, 5),
      mix({ p: oval(100, 76, 34.5, 34.5), l: [oval(100, 76, 34.5, 34.5)], h: [oval(100, 76, 29.5, 29.5), "M100 49.5V53M100 99V102.5M73.5 76H77M123 76H126.5"], b: ["M100 78.5C100.2 71 99.9 64 100 57", "M99 75.4C103.5 78 108 80.6 112.5 83.3"] }, tone("M100 76V47A29 29 0 0 1 125 90.5Z"))], h: ground(54, 71, 129, 146) },
    flow: { c: 99, z: [
      rect(48, 90, 32, 23.5, mix({ h: lines(54, [98.5, 103.5], [18, 11]) }, tone("M48.6 90.6H79.4V113H48.6Z"))), rect(118, 55.5, 32, 23.5, { h: lines(124, [64, 69], [19, 12]) }), rect(118, 90, 32, 23.5, { h: lines(124, [98.5, 103.5], [16, 20]) }),
      { l: ["M64 86C64 73 75 67.5 112.5 67.5", "M84 102C93.5 101.7 103 102.2 112.5 102", ...head(113)] }], h: ground(32, 43, 155, 166) },
    magnifier: { c: 100, z: [
      pageOf(67, 44, 54, G - 44, { l: [edge([75, 57], [93, 57])], h: lines(75, [68, 75, 82, 89, 96, 103], [37, 31, 35, 38, 20, 30]) }), fold(121, 44),
      mix({ p: oval(105, 81, 17, 17), l: [oval(105, 81, 17, 17)], h: ["M94 78C95.5 73.5 98.5 70.8 102.5 70"] }, {}),
      { ...rect(0, -2.7, 24, 5.4, tone("M0 -2.7H24V2.7H0Z")), m: "translate(117 93) rotate(45)" }], h: ground(48, 62, 138, 152) },
    tornPage: { c: 97, z: [
      shape([[70, 101], [78.5, 96.5], [87, 103], [96, 96.5], [105, 102.5], [114, 96], [124, 101], [124, G], [70, G]], tone("M70 101L78.5 96.5L87 103L96 96.5L105 102.5L114 96L124 101V113.5H70Z")),
      pageOf(69, 41, 54, 48, { l: [edge([77, 54], [95, 54])] }).p && { p: "M69 41H112L123 52V88.5L113.5 83.5L104.5 90L95.5 84L86.5 90.5L78 84L69 88.5Z", l: [edge([69, 88.5], [69, 41]), edge([69, 41], [112, 41]), edge([112, 41], [123, 52]), edge([123, 52], [123, 88.5]), ...[[123, 88.5], [113.5, 83.5], [104.5, 90], [95.5, 84], [86.5, 90.5], [78, 84], [69, 88.5]].map((q, i, a) => a[i + 1] && edge(q, a[i + 1], 0.2)).filter(Boolean), edge([77, 54], [95, 54])], h: lines(77, [64, 71], [37, 30]) }, fold(123, 41)], h: ground(49, 65, 129, 145) },
    weekPlan: { c: 105, z: [
      shape([[52, 46], [124, 46], [124, G], [52, G]], { l: [edge([52, 58.5], [124, 58.5])], h: [1, 2, 3, 4].map((i) => edge([52 + i * 14.4, 59.5], [52 + i * 14.4, 112.5], 0.2)).concat([0, 1, 2, 3, 4].map((i) => edge([56.5 + i * 14.4, 52.5], [62 + i * 14.4, 52.5], 0.1))) }),
      wk(0, 0, 3, 1), wk(2, 1, 3), wk(1, 2, 3, 1), ...cup.map((z) => ({ ...z, m: "translate(1.5 0)" }))], h: ["M128 112.9C134.5 115.9 156.5 115.9 163.3 112.9", "M36 113.6H48M166 113.6H174"] },
    archiveBox: { c: 100, z: [
      shape([[63, 73], [137, 73], [135, G], [65, G]], { l: [...rect(86, 86, 28, 13).l], h: lines(91, [91, 94.6], [17, 11]) }), rect(58, 58.5, 84, 14.5, tone("M58.6 59H141.4V72.6H58.6Z"))], h: ground(42, 59, 141, 158) },
  })

  const seal = (x, y) => ({ p: oval(x, y, 9.5, 9.5), l: [oval(x, y, 9.5, 9.5)], b: [`M${x - 4.5} ${y + 0.4}C${x - 3.2} ${y + 1.5} ${x - 2.2} ${y + 2.8} ${x - 1.4} ${y + 4.2}C${x + 0.3} ${y + 1} ${x + 2.4} ${y - 1.8} ${x + 4.9} ${y - 4}`] })
  const person = (x, y, k = 1) => [oval(x, y, 4.5 * k, 4.9 * k), `M${x - 9 * k} ${y + 17 * k}C${x - 8.7 * k} ${y + 10 * k} ${x - 4.7 * k} ${y + 7.5 * k} ${x} ${y + 7.5 * k}S${x + 8.7 * k} ${y + 10 * k} ${x + 9 * k} ${y + 17 * k}`]
  const pocket = { p: "M62 76L100 99L138 76V113.5H62Z", l: [edge([62, 76], [100, 99]), edge([100, 99], [138, 76]), edge([138, 76], [138, G]), edge([138, G], [62, G]), edge([62, G], [62, 76])] }
  const flap = shape([[62, 76], [100, 50], [138, 76], [100, 99]], tone("M62.5 76L100 50.5L137.5 76L100 98.5Z"))
  const tagAt = (at, more) => { const q = [[-32, 0], [-22, -14], [30, -14], [30, 14], [-22, 14]].map(([x, y]) => at(x, y)), [hx, hy] = at(-20.5, 0); return shape(q, mix({ l: [oval(hx, hy, 2.5, 2.5)] }, more(q, at))) }
  const badge = (at, back) => { const q = [[-19, -25], [19, -25], [19, 25], [-19, 25]].map(([x, y]) => at(x, y)), ln = (x1, y, x2) => edge(at(x1, y), at(x2, y), 0.2); return shape(q, back ? tone(poly(q)) : { l: [ln(-5, -20, 5), ...person(100, 74)], h: [ln(-10, 16, 10), ln(-6, 20, 6)] }) }
  const plug = (gap) => [
    { l: [`M${70 - gap} 80C${54 - gap} 80 ${56 - gap} 104 ${36 - gap} 104`, `M${130 + gap} 80C${146 + gap} 80 ${144 + gap} 104 ${164 + gap} 104`] },
    { l: [edge([92 - gap, 74.5], [101 - gap, 74.5]), edge([92 - gap, 85.5], [101 - gap, 85.5])] },
    shape([[75 - gap, 69], [92 - gap, 66], [92 - gap, 94], [75 - gap, 91]], { ...tone(`M${75 - gap} 69L${92 - gap} 66V94L${75 - gap} 91Z`) }), rect(70 - gap, 76, 5, 8),
    rect(104 + gap, 66, 21, 28, { h: [edge([109 + gap, 74.5], [113 + gap, 74.5]), edge([109 + gap, 85.5], [113 + gap, 85.5])] }), rect(125 + gap, 76, 5, 8)]
  Object.assign(SCENES, {
    checklistDone: { c: 110, z: [
      shape([[68, 43], [120, 43], [120, G], [68, G]], mix({ l: [edge([68, 52], [120, 52]), ...[63, 76.5, 90].flatMap((y) => rect(75.5, y, 6.5, 6.5).l)], h: lines(88, [66.5, 80, 93.5], [24, 17, 26]), b: [63, 76.5, 90].map((y) => `M76.3 ${y + 2.8}C77.3 ${y + 3.6} 78 ${y + 4.5} 78.6 ${y + 5.5}C80 ${y + 2.5} 82 ${y} 84.4 ${y - 1.8}`) }, tone("M68.6 43.6H119.4V51.6H68.6Z"))), PEN(134)], h: [...ground(48, 64, 124, 131), "M166 113.6H172"] },
    notebookCup: { c: 110, z: [...notebook, ...cup], h: [...ground(46, 63, 165, 177), "M126.4 112.9C133 115.9 155 115.9 161.8 112.9"] },
    envelopeEmpty: { c: 100, z: [flap, pocket], h: ground(42, 57, 143, 158) },
    letter: { c: 100, z: [flap, rect(70, 47, 60, 54, { l: [edge([78, 56.5], [97, 56.5])], h: lines(78, [63.5, 70.5, 77.5], [43, 37, 20]) }), pocket], h: ground(42, 57, 143, 158) },
    envelopeSealed: { c: 101, z: [rect(62, 64, 76, G - 64, mix({ l: [edge([62, 64], [100, 92]), edge([100, 92], [138, 64])] }, tone("M62.6 64.6L100 92L137.4 64.6Z"))), seal(138, 66)], h: ground(42, 57, 143, 158) },
    paperPile: { c: 97, z: [
      rect(79, 46, 52, 56, tone("M79 46H131V102H79Z")), rect(71.5, 51.8, 52, 56), rect(64, 57.5, 52, G - 57.5, { l: [edge([72, 69], [90, 69])], h: lines(72, [77, 84, 91, 98], [35, 29, 33, 18]) })], h: ground(44, 59, 135, 150) },
    clipboard: { c: 111, z: [
      shape([[67, 45], [125, 45], [125, G], [67, G]], tone("M67.6 45.6H124.4V113H67.6Z")), rect(73, 52.5, 46, 55, { l: [edge([80, 64], [97, 64])], h: lines(80, [71.5, 78.5, 85.5, 92.5], [32, 27, 31, 16]) }), rect(86, 40, 20, 9), PEN(138)], h: [...ground(48, 63, 129, 135), "M170 113.6H176"] },
    sitemap: { c: 100, z: [
      { l: ["M100 66C100.2 70 99.9 74 100 90", "M62 91C61.8 86 61.9 82 62 78.5C87 78.2 113 78.7 138 78.5C138.1 82 138.2 86 138 91"] },
      rect(82, 44, 36, 22, { ...tone("M82.6 44.6H117.4V65.4H82.6Z"), h: lines(89, [52, 57], [21, 13]) }), ...[47, 85, 123].map((x, i) => rect(x, 91, 30, G - 91, { h: lines(x + 6, [99, 104], [[17, 11], [14, 18], [18, 9]][i]) }))], h: ground(28, 42, 158, 172) },
    playbook: { c: 100, z: [
      shape([[57, 57], [100, 63.5], [100, G], [57, 107]], { ...tone("M90 62L99.5 63.5V113L90 111.5Z"), h: [0, 1, 2].map((i) => edge([73, 74 + i * 10.5], [[89, 86, 88][i], 76.3 + i * 10.5], 0.2)), l: [0, 1, 2].map((i) => oval(66.5, 73.2 + i * 10.5, 2.3, 2.3)) }),
      shape([[143, 57], [143, 107], [100, G], [100, 63.5]], { h: [0, 1, 2, 3].map((i) => edge([109, 76 + i * 8], [[134, 130, 134, 122][i], [72.2, 72.8, 72.2, 74][i] + i * 8], 0.2)) })], h: ground(40, 55, 145, 160) },
    laptop: { c: 100, z: [
      rect(66, 51, 68, 49, { l: ["M77 67.5C79 69.2 81 71 82.7 72.7C81 74.5 79 76.2 77 78"], b: [edge([87, 78.5], [98, 78.5])], h: [edge([77, 60], [92, 60])] }),
      shape([[60, 100], [140, 100], [147, G], [53, G]], { ...tone("M60 100H140L146.5 113H53.5Z"), h: [edge([88, 109], [112, 109])] })], h: ground(34, 49, 151, 166) },
    plug: { c: 100, z: plug(0), h: [] },
    unplugged: { c: 100, z: plug(9), h: ["M100 64C99.8 61 100.2 58 100 55.5", "M93.5 65.5C92 63.5 90.8 61.5 89.5 59.5", "M106.5 65.5C108 63.5 109.2 61.5 110.5 59.5"] },
    tags: { c: 100, z: [
      tagAt(turn(108, 68, 14), (q) => tone(poly(q))), { l: ["M88 64C78 58 72 50 58 52"] },
      tagAt(turn(97, 89, -7), (q, at) => ({ h: [edge(at(-9, -3.5), at(20, -3.5), 0.2), edge(at(-9, 3), at(11, 3), 0.2)] })), { l: ["M76.5 91.5C66 92 60 100 48 97"] }], h: ["M76 110.5C92 109.5 110 108 127 106"] },
    badges: { c: 102, z: [
      { l: [edge([88, 36], [99, 59]), edge([112, 36], [101, 59])] }, badge(turn(115, 86, 12), 1), badge((x, y) => [r(100 + x), r(85 + y)]), rect(97, 56.5, 6, 6)], h: ground(60, 76, 128, 144) },
    pageComment: { c: 104, z: [
      pageOf(66, 44, 54, G - 44, { l: [edge([74, 57], [92, 57])], h: lines(74, [68, 75, 82, 89, 96], [37, 31, 20, 24, 30]) }), fold(120, 44),
      shape([[101, 70], [141, 70], [141, 93], [117, 93], [110, 100.5], [110, 93], [101, 93]], { ...tone("M101 70H141V93H117L110 100.5V93H101Z"), h: lines(108, [78.5, 84.5], [26, 17]) })], h: ground(46, 61, 125, 142) },
    wastebasket: { c: 106, z: [
      shape([[72, 58], [120, 58], [114.5, G], [77.5, G]], { h: [84, 96, 108].map((x) => edge([x, 65], [96 + (x - 96) * 0.8, 108], 0.2)) }),
      { ...rect(69, 52.5, 54, 6), ...tone("M69 52.5H123V58.5H69Z") },
      shape([[133, 104.5], [138.5, 100.5], [145, 102], [149.5, 107], [147.5, G], [135.5, G], [131.5, 109.5]], { h: [edge([138.5, 101], [140.5, 107], 0.3), edge([140.5, 107], [148.5, 107.5], 0.3), edge([140.5, 107], [136, 112.5], 0.3)] })],
      h: ground(50, 69, 155, 169) },
    flowDone: { c: 99, z: [...SCENES.flow.z, seal(150, 90)], h: SCENES.flow.h },
  })

  const GREY = "oklch(0.5 0.004 85)"
  const pencil = (d, opacity = 1) => `<path d="${d}" fill="${GREY}" opacity="${opacity}" filter="url(#graphite)"/>`
  const all = (list, f) => (list ?? []).map(f).join("")
  const fine = { min: 0.85, max: 1.25, end: 0.4, vary: 0.25, lift: 9, drift: 0.16 }
  const layer = (z) =>
    (z.m ? `<g transform="${z.m}">` : "") +
    (z.p ? `<path d="${z.p}" fill="#fff"/>` : "") +
    all(z.t, (d) => `<path d="${d}" fill="${GREY}" opacity=".2" filter="url(#smudge)"/>`) +
    all(z.h, faint) +
    all(z.l, (d) => pencil(nib(d, fine))) +
    all(z.b, (d) => pencil(nib(d, { ...fine, min: 1.3, max: 1.9 }))) +
    (z.m ? "</g>" : "")
  const faint = (d) => pencil(nib(d, { ...fine, min: 0.7, max: 0.95 }), 0.6)

  const draw = (name) => {
    seed(name)
    const { c, z, h } = SCENES[name]
    return `<svg viewBox="${c - 100} 0 200 136">${all(z, layer)}${all(h, faint)}</svg>`
  }
  return { FILTERS, names: Object.keys(SCENES), draw }
})()
