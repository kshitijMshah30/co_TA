/**
 * Draws a board's pinout from its data (boards/types.ts): the board outline, the USB connector,
 * and every header's pins along its edge with their labels. Used by the student's Microcontroller
 * tab and as the live preview in the TA's board editor. Clicking a pin selects it; keyboard and
 * screen-reader users get the same pins as a list next to it (BoardTool's pin table).
 */
import type { BoardPin, BoardProfile, PinSide } from '../boards/types'
import { PIN_GROUPS, pinInGroup, pinKey } from '../boards/board'

const PITCH = 26
const PIN_R = 7
/** Space between the board edge and the first pin, and between two headers on one edge. */
const PAD = 26
const FONT = 12
const CHAR_W = 7.4
const MIN_BODY = 220

const POWER = PIN_GROUPS.find((g) => g.id === 'power')!
const GROUND = PIN_GROUPS.find((g) => g.id === 'gnd')!

type Kind = 'power' | 'gnd' | 'signal'
const kindOf = (p: BoardPin): Kind => (pinInGroup(p, GROUND) ? 'gnd' : pinInGroup(p, POWER) ? 'power' : 'signal')

const FILL: Record<Kind, string> = { power: '#c2410c', gnd: '#3b4658', signal: '#c9a227' }

interface Placed {
  key: string
  pin: BoardPin
  side: PinSide
  x: number
  y: number
}

interface Props {
  board: BoardProfile
  /** Pins to light up (search/filter); null = no filter, every pin drawn normally. */
  highlight?: Set<string> | null
  selected?: string | null
  onSelect?: (key: string) => void
  /** Cap on the drawing's height in CSS pixels, so a long board still fits the screen. */
  maxHeight?: number
}

/** Pins of one edge in drawing order: headers in board order, a gap between headers. */
function edgeSlots(board: BoardProfile, side: PinSide) {
  const slots: Array<{ key: string; pin: BoardPin; at: number }> = []
  let at = 0
  board.headers.forEach((h, hi) => {
    if (h.side !== side) return
    if (slots.length) at += 1
    h.pins.forEach((pin, i) => {
      slots.push({ key: pinKey(hi, i), pin, at })
      at += 1
    })
  })
  return { slots, length: slots.length ? (at - 1) * PITCH + 2 * PAD : 0 }
}

const labelLen = (slots: Array<{ pin: BoardPin }>) => (slots.length ? Math.max(...slots.map((s) => s.pin.label.length)) * CHAR_W + 16 : 0)

export function BoardDiagram({ board, highlight = null, selected = null, onSelect, maxHeight = 680 }: Props) {
  const edges = { left: edgeSlots(board, 'left'), right: edgeSlots(board, 'right'), top: edgeSlots(board, 'top'), bottom: edgeSlots(board, 'bottom') }
  const usb = board.usbSide
  const usbRoom = 18
  const margin = {
    left: labelLen(edges.left.slots) + (usb === 'left' ? usbRoom : 0) + 8,
    right: labelLen(edges.right.slots) + (usb === 'right' ? usbRoom : 0) + 8,
    top: labelLen(edges.top.slots) + (usb === 'top' ? usbRoom : 0) + 8,
    bottom: labelLen(edges.bottom.slots) + (usb === 'bottom' ? usbRoom : 0) + 8,
  }
  const bodyW = Math.max(MIN_BODY, edges.top.length, edges.bottom.length)
  const bodyH = Math.max(160, edges.left.length, edges.right.length)
  const bx = margin.left
  const by = margin.top
  const W = bx + bodyW + margin.right
  const H = by + bodyH + margin.bottom

  const placed: Placed[] = []
  const inset = 16
  for (const s of edges.left.slots) placed.push({ ...s, side: 'left', x: bx + inset, y: by + (bodyH - edges.left.length) / 2 + PAD + s.at * PITCH })
  for (const s of edges.right.slots) placed.push({ ...s, side: 'right', x: bx + bodyW - inset, y: by + (bodyH - edges.right.length) / 2 + PAD + s.at * PITCH })
  for (const s of edges.top.slots) placed.push({ ...s, side: 'top', x: bx + (bodyW - edges.top.length) / 2 + PAD + s.at * PITCH, y: by + inset })
  for (const s of edges.bottom.slots) placed.push({ ...s, side: 'bottom', x: bx + (bodyW - edges.bottom.length) / 2 + PAD + s.at * PITCH, y: by + bodyH - inset })

  const usbRect =
    usb === 'bottom'
      ? { x: bx + bodyW / 2 - 24, y: by + bodyH - 4, w: 48, h: usbRoom + 4 }
      : usb === 'top'
        ? { x: bx + bodyW / 2 - 24, y: by - usbRoom, w: 48, h: usbRoom + 4 }
        : usb === 'left'
          ? { x: bx - usbRoom, y: by + bodyH / 2 - 24, w: usbRoom + 4, h: 48 }
          : usb === 'right'
            ? { x: bx + bodyW - 4, y: by + bodyH / 2 - 24, w: usbRoom + 4, h: 48 }
            : null

  const label = (p: Placed) => {
    const common = { fontSize: FONT, fontFamily: 'var(--font-mono, ui-monospace, monospace)' }
    if (p.side === 'left') return <text {...common} x={bx - 8} y={p.y + 4} textAnchor="end">{p.pin.label}</text>
    if (p.side === 'right') return <text {...common} x={bx + bodyW + 8} y={p.y + 4} textAnchor="start">{p.pin.label}</text>
    if (p.side === 'top') return <text {...common} x={p.x + 4} y={by - 8} textAnchor="start" transform={`rotate(-90 ${p.x + 4} ${by - 8})`}>{p.pin.label}</text>
    return <text {...common} x={p.x + 4} y={by + bodyH + 8} textAnchor="end" transform={`rotate(-90 ${p.x + 4} ${by + bodyH + 8})`}>{p.pin.label}</text>
  }

  const pinCountText = placed.length === 1 ? '1 pin' : `${placed.length} pins`

  return (
    <svg
      viewBox={`0 0 ${Math.ceil(W)} ${Math.ceil(H)}`}
      className="mx-auto block h-auto w-full"
      style={{ maxHeight, maxWidth: Math.ceil(W) * 1.6 }}
      role="img"
      aria-label={`Pinout drawing of ${board.name || 'the board'}, ${pinCountText}. The same pins are listed in the pin table.`}
    >
      <rect x={bx} y={by} width={bodyW} height={bodyH} rx={14} fill="#173a2e" stroke="#0f2a20" strokeWidth={2} />
      <rect x={bx + 6} y={by + 6} width={bodyW - 12} height={bodyH - 12} rx={10} fill="none" stroke="#2c5a48" strokeWidth={1} strokeDasharray="4 4" />
      {usbRect && <rect x={usbRect.x} y={usbRect.y} width={usbRect.w} height={usbRect.h} rx={3} fill="#c3cad4" stroke="#8a94a3" strokeWidth={1.5} />}
      {usbRect && (
        <text
          x={usbRect.x + usbRect.w / 2}
          y={usbRect.y + usbRect.h / 2 + 3.5}
          textAnchor="middle"
          fontSize={10}
          fontWeight={700}
          fill="#3b4658"
          transform={usb === 'left' || usb === 'right' ? `rotate(-90 ${usbRect.x + usbRect.w / 2} ${usbRect.y + usbRect.h / 2})` : undefined}
        >
          USB
        </text>
      )}
      <text x={bx + bodyW / 2} y={by + bodyH / 2 - 4} textAnchor="middle" fontSize={15} fontWeight={600} fill="#f4f2ec">
        {board.name || 'Board'}
      </text>
      {board.chip && (
        <text x={bx + bodyW / 2} y={by + bodyH / 2 + 15} textAnchor="middle" fontSize={11} fill="#a9c4b8">
          {board.chip.length > 30 ? `${board.chip.slice(0, 29)}…` : board.chip}
        </text>
      )}

      {placed.map((p) => {
        const kind = kindOf(p.pin)
        const lit = highlight ? highlight.has(p.key) : true
        const isSel = selected === p.key
        return (
          <g
            key={p.key}
            opacity={lit || isSel ? 1 : 0.28}
            onClick={onSelect ? () => onSelect(p.key) : undefined}
            style={onSelect ? { cursor: 'pointer' } : undefined}
            data-pin={p.key}
          >
            <title>{`${p.pin.label}${p.pin.functions.length ? `: ${p.pin.functions.join(', ')}` : ''}`}</title>
            {/* Bigger invisible target, so a pin is easy to click */}
            <circle cx={p.x} cy={p.y} r={PITCH / 2} fill="transparent" />
            {isSel && <circle cx={p.x} cy={p.y} r={PIN_R + 5} fill="none" stroke="#f0c94a" strokeWidth={3} />}
            {highlight && lit && !isSel && <circle cx={p.x} cy={p.y} r={PIN_R + 4} fill="none" stroke="#3fd6a0" strokeWidth={2.5} />}
            <circle cx={p.x} cy={p.y} r={PIN_R} fill={FILL[kind]} stroke="#0f2a20" strokeWidth={1} />
            <circle cx={p.x} cy={p.y} r={2.6} fill="#0f2a20" />
            <g fill={isSel ? '#8a6a12' : highlight && lit ? '#0a5c44' : '#0f1a2e'} fontWeight={isSel || (highlight && lit) ? 700 : 500}>
              {label(p)}
            </g>
          </g>
        )
      })}
    </svg>
  )
}

/** Small key under the drawing for the three pin colors. */
export function BoardLegend() {
  const items: Array<[string, string]> = [
    [FILL.signal, 'Signal / GPIO'],
    [FILL.power, 'Power'],
    [FILL.gnd, 'Ground'],
  ]
  return (
    <ul className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-ink-muted" aria-label="Pin colors">
      {items.map(([c, l]) => (
        <li key={l} className="inline-flex items-center gap-1.5">
          <span className="inline-block h-3 w-3 rounded-full border border-black/30" style={{ background: c }} aria-hidden="true" />
          {l}
        </li>
      ))}
    </ul>
  )
}
