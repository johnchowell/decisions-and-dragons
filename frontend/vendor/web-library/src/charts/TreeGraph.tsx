import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'

/** One node of the tree. `edge` labels the edge from the parent (e.g. a bit code). */
export interface TreeGraphNode {
  id: string
  label: string
  /** Free-form kind; selects the `lib-treegraph__node--<kind>` style. */
  kind?: string
  /** Small second line under the label. */
  sublabel?: string
  edge?: string
  children?: TreeGraphNode[]
}

/** Optional directed cross-edge or return-edge between any two nodes in the graph. */
export interface TreeGraphEdge {
  id?: string
  from: string
  to: string
  label?: string
  tooltip?: string
  /** 'return' | 'cross' | 'transition' — drives dashed/accent styling. */
  kind?: 'return' | 'cross' | 'transition'
  lit?: boolean
}

export interface TreeGraphProps {
  root: TreeGraphNode
  /** Ids on the lit path. An edge is lit when both of its ends are lit. */
  litIds?: readonly string[]
  /** The node that pulses (where the walk is now). */
  activeId?: string
  /** Ids drawn faded. */
  dimIds?: readonly string[]
  /** 'horizontal' (default): root at the left, depth grows to the right. */
  orientation?: 'horizontal' | 'vertical'
  /** Space between sibling branches across the depth axis, px. Default 30. */
  leafGap?: number
  /** Space between depth levels, px. Default 56. */
  levelGap?: number
  /**
   * Packs leaves into sub-columns (sub-rows when vertical) in legacy mode (default 1: off).
   */
  stagger?: number
  /** Extra class on the lit path, e.g. a tint for a second phase. */
  litClassName?: string
  /** Additional directed edges (return loops, cross-branch transitions). */
  extraEdges?: readonly TreeGraphEdge[]
  /**
   * Enables automatic state-graph layout: compact subtree packing,
   * arrowheads, midpoint pill labels, hover focus, smart DAG cross-edges,
   * and exact bounding-box margins around all nodes and arcs.
   */
  autoLayout?: boolean
  /** Outer margin (px in SVG units) around the full graph bounding box when autoLayout=true. Default 36. */
  margin?: number
  /** Minimum node card width in SVG units when autoLayout=true. Default 184. */
  minNodeWidth?: number
  /** Maximum node card width in SVG units when autoLayout=true (longer text truncates with tooltip). Default 280. */
  maxNodeWidth?: number
  /** Minimum rendered scale (px per SVG unit) so nodes remain legible on large graphs. Enables scrollable viewport if needed. */
  minScale?: number
  /** Enables interactive pan/zoom viewport with zoom controls and center-on-active button (autoLayout only). */
  zoomable?: boolean
  /** Viewport height in CSS pixels when zoomable or minScale is active. Default 580. */
  viewportHeight?: number
  onNodeClick?: (node: TreeGraphNode) => void
  onEdgeClick?: (edge: { from: string; to: string; label?: string }) => void
  ariaLabel?: string
  className?: string
}

interface Placed { node: TreeGraphNode; depth: number; slot: number; lane: number; parent?: Placed }
interface Box { x: number; y: number; w: number; h: number }
interface EdgeGeom {
  d: string
  lx: number
  ly: number
  minX: number
  maxX: number
  minY: number
  maxY: number
}

const CHAR_W = 7.2
const PAD_X = 14
const BOX_H = 26
const SUB_H = 12
const LANE_GAP = 32

// Auto-layout card geometry (generous, legible two-line cards)
const AUTO_CHAR_W = 8.0
const AUTO_SUB_CHAR_W = 6.3
const AUTO_PAD_X = 20
const AUTO_BOX_H_SINGLE = 44
const AUTO_BOX_H_DUAL = 60

function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text
  return `${text.slice(0, Math.max(4, maxChars - 1)).trimEnd()}…`
}

function pillWidth(text: string): number {
  return Math.max(44, text.length * 6.2 + 18)
}

function cubicPoint(
  t: number,
  x0: number, y0: number,
  x1: number, y1: number,
  x2: number, y2: number,
  x3: number, y3: number,
): { x: number; y: number } {
  const u = 1 - t
  return {
    x: u * u * u * x0 + 3 * u * u * t * x1 + 3 * u * t * t * x2 + t * t * t * x3,
    y: u * u * u * y0 + 3 * u * u * t * y1 + 3 * u * t * t * y2 + t * t * t * y3,
  }
}

function sampleCubicBounds(
  x0: number, y0: number,
  x1: number, y1: number,
  x2: number, y2: number,
  x3: number, y3: number,
  labelT = 0.5,
): { minX: number; maxX: number; minY: number; maxY: number; mid: { x: number; y: number } } {
  let minX = Math.min(x0, x3)
  let maxX = Math.max(x0, x3)
  let minY = Math.min(y0, y3)
  let maxY = Math.max(y0, y3)
  for (let i = 1; i < 14; i++) {
    const pt = cubicPoint(i / 14, x0, y0, x1, y1, x2, y2, x3, y3)
    if (pt.x < minX) minX = pt.x
    if (pt.x > maxX) maxX = pt.x
    if (pt.y < minY) minY = pt.y
    if (pt.y > maxY) maxY = pt.y
  }
  const mid = cubicPoint(labelT, x0, y0, x1, y1, x2, y2, x3, y3)
  return { minX, maxX, minY, maxY, mid }
}

function buildAutoEdge(
  from: Box,
  to: Box,
  horizontal: boolean,
  isExtra: boolean,
  arcSlot: number,
  fanOffset: number,
  allBounds: { minY: number; maxY: number; minX: number; maxX: number },
  label?: string,
): EdgeGeom {
  const fcx = from.x + from.w / 2
  const fcy = from.y + from.h / 2
  const tcx = to.x + to.w / 2
  const tcy = to.y + to.h / 2

  let x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number
  let labelT = 0.5

  if (isExtra) {
    // Check if this is a forward DAG edge (from strictly precedes to along the flow axis).
    // Forward converging edges curve cleanly through inter-level space instead of cutting across sibling boxes.
    const isForwardDag = horizontal
      ? from.x + from.w + 10 < to.x
      : from.y + from.h + 10 < to.y

    if (isForwardDag) {
      if (horizontal) {
        const yOffFrom = Math.max(-from.h * 0.3, Math.min(from.h * 0.3, fanOffset * 10))
        const yOffTo = Math.max(-to.h * 0.3, Math.min(to.h * 0.3, fanOffset * 10))
        x0 = from.x + from.w
        y0 = fcy + yOffFrom
        x3 = to.x - 6
        y3 = tcy + yOffTo
        const dx = Math.max(48, (x3 - x0) * 0.45)
        x1 = x0 + dx
        y1 = y0
        x2 = x3 - dx
        y2 = y3
      } else {
        const xOffFrom = Math.max(-from.w * 0.32, Math.min(from.w * 0.32, fanOffset * 18))
        const xOffTo = Math.max(-to.w * 0.32, Math.min(to.w * 0.32, fanOffset * 18))
        x0 = fcx + xOffFrom
        y0 = from.y + from.h
        x3 = tcx + xOffTo
        y3 = to.y - 6
        const dy = Math.max(42, (y3 - y0) * 0.46)
        x1 = x0
        y1 = y0 + dy
        x2 = x3
        y2 = y3 - dy
      }
      labelT = 0.48 + ((arcSlot % 3) - 1) * 0.1
    } else {
      // True return / same-rank arc: choose the nearer outer side so lines stay short and clean
      const tier = Math.floor(arcSlot / 2)
      if (horizontal) {
        const midY = (fcy + tcy) / 2
        const centerY = (allBounds.minY + allBounds.maxY) / 2
        const dir = midY <= centerY ? -1 : 1
        x0 = fcx
        x3 = tcx
        y0 = dir < 0 ? from.y : from.y + from.h
        y3 = dir < 0 ? to.y - 5 : to.y + to.h + 5
        const clearY = dir < 0
          ? allBounds.minY - 40 - tier * 34
          : allBounds.maxY + 40 + tier * 34
        x1 = x0
        y1 = clearY
        x2 = x3
        y2 = clearY
      } else {
        const midX = (fcx + tcx) / 2
        const centerX = (allBounds.minX + allBounds.maxX) / 2
        const dir = midX <= centerX ? -1 : 1
        y0 = fcy
        y3 = tcy
        x0 = dir < 0 ? from.x : from.x + from.w
        x3 = dir < 0 ? to.x - 5 : to.x + to.w + 5
        const clearX = dir < 0
          ? allBounds.minX - 48 - tier * 38
          : allBounds.maxX + 48 + tier * 38
        x1 = clearX
        y1 = y0
        x2 = clearX
        y2 = y3
      }
    }
  } else if (horizontal) {
    x0 = from.x + from.w
    y0 = fcy
    x3 = to.x - 6
    y3 = tcy
    const ctrl = Math.max(38, (x3 - x0) * 0.48)
    x1 = x0 + ctrl
    y1 = y0
    x2 = x3 - ctrl
    y2 = y3
  } else {
    x0 = fcx
    y0 = from.y + from.h
    x3 = tcx
    y3 = to.y - 6
    const ctrl = Math.max(32, (y3 - y0) * 0.48)
    x1 = x0
    y1 = y0 + ctrl
    x2 = x3
    y2 = y3 - ctrl
  }

  const sampled = sampleCubicBounds(x0, y0, x1, y1, x2, y2, x3, y3, labelT)
  const pw = label ? pillWidth(label) / 2 : 0
  const ph = label ? 12 : 0

  return {
    d: `M${x0},${y0} C${x1},${y1} ${x2},${y2} ${x3},${y3}`,
    lx: sampled.mid.x,
    ly: sampled.mid.y,
    minX: Math.min(sampled.minX, sampled.mid.x - pw),
    maxX: Math.max(sampled.maxX, sampled.mid.x + pw),
    minY: Math.min(sampled.minY, sampled.mid.y - ph),
    maxY: Math.max(sampled.maxY, sampled.mid.y + ph),
  }
}

/**
 * Tree / auto-arranging directed state-graph as SVG with a lit path,
 * compact subtree packing, smart DAG cross-edges, and optional pan/zoom viewport.
 * Styled by styles/treegraph.css (`lib-treegraph__*`).
 */
export function TreeGraph({
  root, litIds, activeId, dimIds, orientation = 'horizontal', leafGap = 30, levelGap = 56, stagger = 1,
  litClassName, extraEdges, autoLayout = false, margin = 36, minNodeWidth = 184, maxNodeWidth = 280,
  minScale, zoomable = false, viewportHeight = 580, onNodeClick, onEdgeClick, ariaLabel, className,
}: TreeGraphProps) {
  const uid = useId().replace(/:/g, '')
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null)

  // Pan/zoom state (active when zoomable || minScale != null in autoLayout mode)
  const useViewport = autoLayout && (zoomable || minScale != null)
  const effectiveMinScale = minScale ?? (zoomable ? 0.92 : 0.75)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [viewportW, setViewportW] = useState(960)
  const [zoomOverride, setZoomOverride] = useState<number | null>(null)
  const dragRef = useRef<{ active: boolean; x: number; y: number; sl: number; st: number; moved: boolean }>({
    active: false, x: 0, y: 0, sl: 0, st: 0, moved: false,
  })
  const [isDragging, setIsDragging] = useState(false)

  useEffect(() => {
    if (!useViewport) return
    const el = viewportRef.current
    if (!el) return
    const measure = () => {
      if (el.clientWidth > 0) setViewportW(el.clientWidth)
    }
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [useViewport])

  const layout = useMemo(() => {
    const placed: Placed[] = []
    const horizontal = orientation === 'horizontal'

    if (!autoLayout) {
      let leaves = 0
      const visit = (node: TreeGraphNode, depth: number, parent?: Placed): Placed => {
        const p: Placed = { node, depth, slot: 0, lane: 0, parent }
        placed.push(p)
        const kids = (node.children ?? []).map((c) => visit(c, depth + 1, p))
        p.slot = kids.length ? (kids[0].slot + kids[kids.length - 1].slot) / 2 : leaves++
        return p
      }
      visit(root, 0)

      const width = (n: TreeGraphNode) =>
        Math.max(n.label.length, (n.sublabel ?? '').length * 0.84, 9) * CHAR_W + 2 * PAD_X
      const depths = Math.max(...placed.map((p) => p.depth)) + 1
      const isLeaf = (p: Placed) => !(p.node.children ?? []).length
      const lanes = Math.max(1, Math.floor(stagger))
      const levelLanes = Array.from({ length: depths }, () => 1)
      if (lanes > 1) {
        for (let d = 0; d < depths; d++) {
          const taken: number[][] = [[]]
          const atLevel = placed.filter((p) => p.depth === d)
          for (const p of atLevel.filter((q) => !isLeaf(q))) taken[0].push(p.slot)
          for (const p of atLevel.filter(isLeaf).sort((a, b) => a.slot - b.slot)) {
            let lane = taken.findIndex((ys) => ys.every((y) => Math.abs(y - p.slot) >= lanes))
            if (lane < 0) { lane = taken.length; taken.push([]) }
            taken[lane].push(p.slot)
            p.lane = lane
          }
          levelLanes[d] = taken.length
        }
      }

      const levelSize = Array.from({ length: depths }, (_, d) =>
        Math.max(...placed.filter((p) => p.depth === d).map((p) => width(p.node))))
      const levelH = BOX_H + SUB_H
      const laneSize = (d: number) => (horizontal ? levelSize[d] : levelH) + LANE_GAP
      const levelPos: number[] = []
      let acc = 0
      for (let d = 0; d < depths; d++) {
        levelPos.push(acc)
        acc += (horizontal ? levelSize[d] : levelH) + (levelLanes[d] - 1) * laneSize(d) + levelGap
      }
      const slot = (horizontal ? leafGap : Math.max(leafGap, ...placed.map((p) => width(p.node) + 20))) / lanes
      const boxes = new Map<string, Box>()
      for (const p of placed) {
        const w = width(p.node)
        const h = BOX_H + (p.node.sublabel ? SUB_H : 0)
        const across = p.slot * slot + slot / 2
        const along = levelPos[p.depth] + p.lane * laneSize(p.depth)
        boxes.set(p.node.id, horizontal
          ? { x: along, y: across - h / 2, w, h }
          : { x: across - w / 2, y: along, w, h })
      }
      const span = Math.max(1, leaves) * slot + (lanes > 1 ? leafGap : 0)
      const viewW = horizontal ? acc - levelGap : span
      const viewH = horizontal ? span : acc - levelGap
      return { placed, boxes, viewW, viewH, horizontal, displayLabels: new Map<string, { label: string; sublabel?: string }>() }
    }

    // Auto-layout mode: compact recursive subtree packing with crisp minimum/maximum card widths
    const minW = Math.max(120, minNodeWidth)
    const maxW = Math.max(minW + 40, maxNodeWidth)
    const maxTitleChars = Math.max(14, Math.floor((maxW - AUTO_PAD_X * 2) / AUTO_CHAR_W))
    const maxSubChars = Math.max(18, Math.floor((maxW - AUTO_PAD_X * 2) / AUTO_SUB_CHAR_W))

    const displayLabels = new Map<string, { label: string; sublabel?: string }>()
    const nodeDims = new Map<string, { w: number; h: number }>()

    const measureNode = (n: TreeGraphNode) => {
      const label = truncateText(n.label, maxTitleChars)
      const sublabel = n.sublabel ? truncateText(n.sublabel, maxSubChars) : undefined
      displayLabels.set(n.id, { label, sublabel })
      const rawW = Math.max(
        label.length * AUTO_CHAR_W + AUTO_PAD_X * 2,
        (sublabel ? sublabel.length * AUTO_SUB_CHAR_W + AUTO_PAD_X * 2 : 0),
      )
      const w = Math.max(minW, Math.min(maxW, Math.ceil(rawW)))
      const h = sublabel ? AUTO_BOX_H_DUAL : AUTO_BOX_H_SINGLE
      nodeDims.set(n.id, { w, h })
      return { w, h }
    }

    interface SubtreeInfo {
      placed: Placed
      children: SubtreeInfo[]
      span: number
      center: number
    }

    const siblingGap = Math.max(24, leafGap)

    const buildInfo = (node: TreeGraphNode, depth: number, parent?: Placed): SubtreeInfo => {
      const dims = measureNode(node)
      const p: Placed = { node, depth, slot: 0, lane: 0, parent }
      placed.push(p)
      const kids = (node.children ?? []).map((c) => buildInfo(c, depth + 1, p))
      const selfSpan = horizontal ? dims.h : dims.w
      if (kids.length === 0) {
        return { placed: p, children: [], span: selfSpan, center: selfSpan / 2 }
      }
      const kidsSpan = kids.reduce((sum, k) => sum + k.span, 0) + siblingGap * (kids.length - 1)
      const totalSpan = Math.max(selfSpan, kidsSpan)
      return { placed: p, children: kids, span: totalSpan, center: totalSpan / 2 }
    }

    const rootInfo = buildInfo(root, 0)

    // Assign exact across-axis center coordinates top-down
    const acrossCenter = new Map<string, number>()
    const assignAcross = (info: SubtreeInfo, offset: number) => {
      if (info.children.length === 0) {
        acrossCenter.set(info.placed.node.id, offset + info.span / 2)
        return
      }
      const kidsSpan = info.children.reduce((sum, k) => sum + k.span, 0) + siblingGap * (info.children.length - 1)
      let cursor = offset + (info.span - kidsSpan) / 2
      for (const k of info.children) {
        assignAcross(k, cursor)
        cursor += k.span + siblingGap
      }
      const firstC = acrossCenter.get(info.children[0].placed.node.id)!
      const lastC = acrossCenter.get(info.children[info.children.length - 1].placed.node.id)!
      acrossCenter.set(info.placed.node.id, (firstC + lastC) / 2)
    }
    assignAcross(rootInfo, 0)

    // Compute per-depth level positions with comfortable room for edge pills
    const depths = Math.max(...placed.map((p) => p.depth)) + 1
    const levelDepthSize = Array.from({ length: depths }, (_, d) =>
      Math.max(...placed.filter((p) => p.depth === d).map((p) => {
        const dims = nodeDims.get(p.node.id)!
        return horizontal ? dims.w : dims.h
      })),
    )

    const levelPos: number[] = []
    let acc = 0
    for (let d = 0; d < depths; d++) {
      levelPos.push(acc)
      if (d + 1 < depths) {
        const nextNodes = placed.filter((p) => p.depth === d + 1)
        const maxPill = nextNodes.reduce((m, p) => Math.max(m, p.node.edge ? pillWidth(p.node.edge) : 0), 0)
        const gapAfter = horizontal
          ? Math.max(levelGap, maxPill + 54, 92)
          : Math.max(levelGap, 66)
        acc += levelDepthSize[d] + gapAfter
      } else {
        acc += levelDepthSize[d]
      }
    }

    const boxes = new Map<string, Box>()
    for (const p of placed) {
      const { w, h } = nodeDims.get(p.node.id)!
      const c = acrossCenter.get(p.node.id)!
      const along = levelPos[p.depth]
      if (horizontal) {
        boxes.set(p.node.id, { x: along, y: c - h / 2, w, h })
      } else {
        boxes.set(p.node.id, { x: c - w / 2, y: along, w, h })
      }
    }

    const viewW = horizontal ? acc : rootInfo.span
    const viewH = horizontal ? rootInfo.span : acc
    return { placed, boxes, viewW, viewH, horizontal, displayLabels }
  }, [root, orientation, leafGap, levelGap, stagger, autoLayout, minNodeWidth, maxNodeWidth])

  const lit = useMemo(() => new Set(litIds ?? []), [litIds])
  const dim = useMemo(() => new Set(dimIds ?? []), [dimIds])
  const { placed, boxes, viewW, viewH, horizontal, displayLabels } = layout

  // Legacy static mode (backwards-compatible)
  if (!autoLayout) {
    const pad = 8
    const edgePath = (from: Box, to: Box) => {
      if (horizontal) {
        const x1 = from.x + from.w, y1 = from.y + from.h / 2, x2 = to.x, y2 = to.y + to.h / 2
        const mx = (x1 + x2) / 2
        return { d: `M${x1},${y1} C${mx},${y1} ${mx},${y2} ${x2},${y2}`, lx: x2 - 4, ly: y2 - 4 }
      }
      const x1 = from.x + from.w / 2, y1 = from.y + from.h, x2 = to.x + to.w / 2, y2 = to.y
      const my = (y1 + y2) / 2
      return { d: `M${x1},${y1} C${x1},${my} ${x2},${my} ${x2},${y2}`, lx: x2 + 4, ly: y2 - 4 }
    }
    return (
      <svg
        className={['lib-treegraph', className].filter(Boolean).join(' ')}
        viewBox={`${-pad} ${-pad} ${viewW + 2 * pad} ${viewH + 2 * pad}`}
        role="img" aria-label={ariaLabel}
      >
        <g className="lib-treegraph__edges">
          {placed.filter((p) => p.parent).map((p) => {
            const { d, lx, ly } = edgePath(boxes.get(p.parent!.node.id)!, boxes.get(p.node.id)!)
            const on = lit.has(p.node.id) && lit.has(p.parent!.node.id)
            const cls = ['lib-treegraph__edge', on ? 'is-lit' : '', on && litClassName ? litClassName : '',
              dim.has(p.node.id) ? 'is-dim' : ''].filter(Boolean).join(' ')
            return (
              <g key={p.node.id} className={cls}>
                <path d={d} />
                {p.node.edge && (
                  <text className="lib-treegraph__edge-label" x={lx} y={ly} textAnchor={horizontal ? 'end' : 'start'}>
                    {p.node.edge}
                  </text>
                )}
              </g>
            )
          })}
        </g>
        <g className="lib-treegraph__nodes">
          {placed.map((p) => {
            const b = boxes.get(p.node.id)!
            const n = p.node
            const cls = ['lib-treegraph__node', n.kind ? `lib-treegraph__node--${n.kind}` : '',
              lit.has(n.id) ? 'is-lit' : '', lit.has(n.id) && litClassName ? litClassName : '',
              activeId === n.id ? 'is-active' : '', dim.has(n.id) ? 'is-dim' : '',
              onNodeClick ? 'is-clickable' : ''].filter(Boolean).join(' ')
            return (
              <g key={n.id} className={cls} transform={`translate(${b.x},${b.y})`}
                onClick={onNodeClick ? () => onNodeClick(n) : undefined}>
                <title>{n.sublabel ? `${n.label} (${n.sublabel})` : n.label}</title>
                <rect width={b.w} height={b.h} rx={6} />
                <text className="lib-treegraph__label" x={b.w / 2} y={BOX_H / 2 + 4} textAnchor="middle">{n.label}</text>
                {n.sublabel && (
                  <text className="lib-treegraph__sublabel" x={b.w / 2} y={BOX_H + 4} textAnchor="middle">{n.sublabel}</text>
                )}
              </g>
            )
          })}
        </g>
      </svg>
    )
  }

  // Auto-arranging state graph: compute node envelope, primary + smart DAG cross-edges, exact tight viewBox + margin
  const graphData = useMemo(() => {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity
    for (const b of boxes.values()) {
      if (b.x < minX) minX = b.x
      if (b.x + b.w > maxX) maxX = b.x + b.w
      if (b.y < minY) minY = b.y
      if (b.y + b.h > maxY) maxY = b.y + b.h
    }
    const nodeBounds = { minX, maxX, minY, maxY }

    const primaryEdges = placed.filter((p) => p.parent).map((p) => {
      const fromId = p.parent!.node.id
      const toId = p.node.id
      const geom = buildAutoEdge(boxes.get(fromId)!, boxes.get(toId)!, horizontal, false, 0, 0, nodeBounds, p.node.edge)
      minX = Math.min(minX, geom.minX)
      maxX = Math.max(maxX, geom.maxX)
      minY = Math.min(minY, geom.minY)
      maxY = Math.max(maxY, geom.maxY)
      return { placed: p, fromId, toId, geom }
    })

    // Sort extra edges by span and fan out edges sharing the same target node cleanly
    const validExtras = (extraEdges ?? [])
      .filter((e) => boxes.has(e.from) && boxes.has(e.to))
      .map((e) => {
        const fb = boxes.get(e.from)!
        const tb = boxes.get(e.to)!
        const span = Math.hypot((tb.x + tb.w / 2) - (fb.x + fb.w / 2), (tb.y + tb.h / 2) - (fb.y + fb.h / 2))
        return { edge: e, span }
      })
      .sort((a, b) => a.span - b.span)

    const targetCounts = new Map<string, number>()
    const resolvedExtras = validExtras.map(({ edge }, idx) => {
      const seen = targetCounts.get(edge.to) ?? 0
      targetCounts.set(edge.to, seen + 1)
      const fanOffset = seen === 0 ? 1 : (seen % 2 === 1 ? -Math.ceil(seen / 2) : Math.ceil(seen / 2) + 1)
      const geom = buildAutoEdge(
        boxes.get(edge.from)!,
        boxes.get(edge.to)!,
        horizontal,
        true,
        idx,
        fanOffset,
        nodeBounds,
        edge.label,
      )
      minX = Math.min(minX, geom.minX)
      maxX = Math.max(maxX, geom.maxX)
      minY = Math.min(minY, geom.minY)
      maxY = Math.max(maxY, geom.maxY)
      return { edge, geom, idx }
    })

    return {
      primaryEdges,
      resolvedExtras,
      vbX: minX - margin,
      vbY: minY - margin,
      vbW: (maxX - minX) + margin * 2,
      vbH: (maxY - minY) + margin * 2,
    }
  }, [placed, boxes, extraEdges, horizontal, margin])

  const hoverConnectedNodes = useMemo(() => {
    if (!hoveredNodeId) return null
    const set = new Set<string>([hoveredNodeId])
    for (const e of graphData.primaryEdges) {
      if (e.fromId === hoveredNodeId || e.toId === hoveredNodeId) {
        set.add(e.fromId)
        set.add(e.toId)
      }
    }
    for (const { edge } of graphData.resolvedExtras) {
      if (edge.from === hoveredNodeId || edge.to === hoveredNodeId) {
        set.add(edge.from)
        set.add(edge.to)
      }
    }
    return set
  }, [hoveredNodeId, graphData])

  // Compute rendered scale: never shrink below effectiveMinScale when viewport mode is active
  const fitScale = useMemo(() => {
    const availW = Math.max(320, viewportW - 24)
    const availH = Math.max(260, viewportHeight - 24)
    return Math.min(availW / graphData.vbW, availH / graphData.vbH, 1.15)
  }, [viewportW, viewportHeight, graphData.vbW, graphData.vbH])

  const currentScale = zoomOverride ?? (useViewport ? Math.max(effectiveMinScale, Math.min(1.05, fitScale)) : 1.0)
  const renderW = Math.round(graphData.vbW * currentScale)
  const renderH = Math.round(graphData.vbH * currentScale)

  const centerOnNode = useCallback((targetId?: string) => {
    const el = viewportRef.current
    if (!el) return
    const targetBox = (targetId && boxes.get(targetId)) || boxes.get(root.id)
    if (!targetBox) return
    const cx = (targetBox.x + targetBox.w / 2 - graphData.vbX) * currentScale
    const cy = (targetBox.y + targetBox.h / 2 - graphData.vbY) * currentScale
    el.scrollTo({
      left: Math.max(0, cx - el.clientWidth / 2),
      top: Math.max(0, cy - el.clientHeight / 2),
      behavior: 'smooth',
    })
  }, [boxes, root.id, graphData.vbX, graphData.vbY, currentScale])

  // Auto-center active node once on mount or orientation change in viewport mode
  const centeredOnceRef = useRef<string>('')
  useEffect(() => {
    if (!useViewport) return
    const key = `${orientation}:${root.id}:${activeId ?? ''}`
    if (centeredOnceRef.current === key) return
    centeredOnceRef.current = key
    const el = viewportRef.current
    if (!el) return
    const targetBox = (activeId && boxes.get(activeId)) || boxes.get(root.id)
    if (!targetBox) return
    const cx = (targetBox.x + targetBox.w / 2 - graphData.vbX) * currentScale
    const cy = (targetBox.y + targetBox.h / 2 - graphData.vbY) * currentScale
    el.scrollLeft = Math.max(0, cx - el.clientWidth / 2)
    el.scrollTop = Math.max(0, cy - el.clientHeight / 2)
  }, [useViewport, orientation, root.id, activeId, boxes, graphData.vbX, graphData.vbY, currentScale])

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!useViewport || e.button !== 0) return
    const target = e.target as HTMLElement | SVGElement
    if (target.closest('.lib-treegraph__node, .lib-treegraph-controls')) return
    const el = viewportRef.current
    if (!el) return
    dragRef.current = { active: true, x: e.clientX, y: e.clientY, sl: el.scrollLeft, st: el.scrollTop, moved: false }
    setIsDragging(true)
  }

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return
    const el = viewportRef.current
    if (!el) return
    const dx = e.clientX - dragRef.current.x
    const dy = e.clientY - dragRef.current.y
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) dragRef.current.moved = true
    el.scrollLeft = dragRef.current.sl - dx
    el.scrollTop = dragRef.current.st - dy
  }

  const handleMouseUp = () => {
    if (dragRef.current.active) {
      dragRef.current.active = false
      setIsDragging(false)
    }
  }

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!useViewport || !(e.ctrlKey || e.metaKey)) return
    e.preventDefault()
    const factor = e.deltaY < 0 ? 1.12 : 0.89
    setZoomOverride((prev) => {
      const base = prev ?? currentScale
      return Math.max(0.45, Math.min(1.85, Number((base * factor).toFixed(2))))
    })
  }

  const denseCrossEdges = graphData.resolvedExtras.length > 3

  const svgNode = (
    <svg
      className={['lib-treegraph', 'lib-treegraph--auto', useViewport ? 'lib-treegraph--in-viewport' : '', className].filter(Boolean).join(' ')}
      viewBox={`${graphData.vbX} ${graphData.vbY} ${graphData.vbW} ${graphData.vbH}`}
      width={useViewport ? renderW : undefined}
      height={useViewport ? renderH : undefined}
      style={useViewport
        ? { width: `${renderW}px`, height: `${renderH}px`, maxWidth: 'none', maxHeight: 'none' }
        : { maxWidth: `${Math.round(graphData.vbW * 1.15)}px`, maxHeight: `${Math.min(620, Math.max(220, Math.round(graphData.vbH * 1.15)))}px` }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <marker id={`arrow-${uid}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="lib-treegraph__arrow" />
        </marker>
        <marker id={`arrow-lit-${uid}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="lib-treegraph__arrow lib-treegraph__arrow--lit" />
        </marker>
        <marker id={`arrow-cross-${uid}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="lib-treegraph__arrow lib-treegraph__arrow--cross" />
        </marker>
      </defs>

      {/* Extra return/cross-branch edges */}
      <g className="lib-treegraph__extra-edges">
        {graphData.resolvedExtras.map(({ edge, geom, idx }) => {
          const edgeKey = edge.id ?? `extra:${edge.from}->${edge.to}:${idx}`
          const isActiveOutgoing = activeId === edge.from
          const isHoverMatch = hoveredNodeId !== null && (edge.from === hoveredNodeId || edge.to === hoveredNodeId)
          const isEdgeHovered = hoveredEdgeKey === edgeKey
          const isLit = Boolean(edge.lit) || isHoverMatch || isEdgeHovered
          const isDimmed = (hoveredNodeId !== null && !isHoverMatch) || (hoveredEdgeKey !== null && !isEdgeHovered)
          const showPill = Boolean(edge.label) && (!denseCrossEdges || isHoverMatch || isEdgeHovered || Boolean(edge.lit))
          const cls = [
            'lib-treegraph__edge',
            'lib-treegraph__edge--cross',
            edge.kind ? `lib-treegraph__edge--${edge.kind}` : '',
            isLit ? 'is-lit' : '',
            isActiveOutgoing ? 'is-flowing' : '',
            isDimmed ? 'is-dim' : '',
            onEdgeClick ? 'is-clickable' : '',
          ].filter(Boolean).join(' ')
          const pw = edge.label ? pillWidth(edge.label) : 0
          return (
            <g
              key={edgeKey}
              className={cls}
              onMouseEnter={() => setHoveredEdgeKey(edgeKey)}
              onMouseLeave={() => setHoveredEdgeKey(null)}
              onClick={onEdgeClick ? () => onEdgeClick({ from: edge.from, to: edge.to, label: edge.label }) : undefined}
            >
              <title>{edge.tooltip || edge.label || `${edge.from} -> ${edge.to}`}</title>
              <path className="lib-treegraph__edge-hit" d={geom.d} />
              <path
                className="lib-treegraph__edge-line"
                d={geom.d}
                markerEnd={`url(#${isLit ? `arrow-lit-${uid}` : `arrow-cross-${uid}`})`}
              />
              {showPill && edge.label && (
                <g className="lib-treegraph__pill" transform={`translate(${geom.lx},${geom.ly})`}>
                  <rect x={-pw / 2} y={-10} width={pw} height={20} rx={10} />
                  <text className="lib-treegraph__edge-label" x={0} y={3.5} textAnchor="middle">
                    {edge.label}
                  </text>
                </g>
              )}
            </g>
          )
        })}
      </g>

      {/* Primary forward edges */}
      <g className="lib-treegraph__edges">
        {graphData.primaryEdges.map(({ placed: p, fromId, toId, geom }) => {
          const edgeKey = `tree:${fromId}->${toId}`
          const isActiveOutgoing = activeId === fromId
          const isHoverMatch = hoveredNodeId !== null && (fromId === hoveredNodeId || toId === hoveredNodeId)
          const isEdgeHovered = hoveredEdgeKey === edgeKey
          const on = (lit.has(toId) && lit.has(fromId)) || isHoverMatch || isEdgeHovered
          const isDimmed = dim.has(toId)
            || (hoveredNodeId !== null && !isHoverMatch)
            || (hoveredEdgeKey !== null && !isEdgeHovered)
          const cls = [
            'lib-treegraph__edge',
            on ? 'is-lit' : '',
            on && litClassName ? litClassName : '',
            isActiveOutgoing ? 'is-flowing' : '',
            isDimmed ? 'is-dim' : '',
            onEdgeClick ? 'is-clickable' : '',
          ].filter(Boolean).join(' ')
          const pw = p.node.edge ? pillWidth(p.node.edge) : 0
          return (
            <g
              key={toId}
              className={cls}
              onMouseEnter={() => setHoveredEdgeKey(edgeKey)}
              onMouseLeave={() => setHoveredEdgeKey(null)}
              onClick={onEdgeClick ? () => onEdgeClick({ from: fromId, to: toId, label: p.node.edge }) : undefined}
            >
              <title>{p.node.edge ? `${p.parent!.node.label} -> ${p.node.label}: ${p.node.edge}` : `${p.parent!.node.label} -> ${p.node.label}`}</title>
              <path className="lib-treegraph__edge-hit" d={geom.d} />
              <path
                className="lib-treegraph__edge-line"
                d={geom.d}
                markerEnd={`url(#${on ? `arrow-lit-${uid}` : `arrow-${uid}`})`}
              />
              {p.node.edge && (
                <g className="lib-treegraph__pill" transform={`translate(${geom.lx},${geom.ly})`}>
                  <rect x={-pw / 2} y={-10} width={pw} height={20} rx={10} />
                  <text className="lib-treegraph__edge-label" x={0} y={3.5} textAnchor="middle">
                    {p.node.edge}
                  </text>
                </g>
              )}
            </g>
          )
        })}
      </g>

      {/* Nodes */}
      <g className="lib-treegraph__nodes">
        {placed.map((p) => {
          const b = boxes.get(p.node.id)!
          const n = p.node
          const disp = displayLabels.get(n.id) ?? { label: n.label, sublabel: n.sublabel }
          const isHovered = hoveredNodeId === n.id
          const isDimmed = dim.has(n.id) || (hoverConnectedNodes !== null && !hoverConnectedNodes.has(n.id))
          const cls = [
            'lib-treegraph__node',
            n.kind ? `lib-treegraph__node--${n.kind}` : '',
            lit.has(n.id) ? 'is-lit' : '',
            lit.has(n.id) && litClassName ? litClassName : '',
            activeId === n.id ? 'is-active' : '',
            isHovered ? 'is-hovered' : '',
            isDimmed ? 'is-dim' : '',
            onNodeClick ? 'is-clickable' : '',
          ].filter(Boolean).join(' ')
          const titleY = disp.sublabel ? 25 : b.h / 2 + 5
          return (
            <g
              key={n.id}
              className={cls}
              transform={`translate(${b.x},${b.y})`}
              onMouseEnter={() => setHoveredNodeId(n.id)}
              onMouseLeave={() => setHoveredNodeId(null)}
              onClick={onNodeClick ? () => onNodeClick(n) : undefined}
            >
              <title>{n.sublabel ? `${n.label} — ${n.sublabel}` : n.label}</title>
              <rect className="lib-treegraph__card" width={b.w} height={b.h} rx={10} />
              <rect className="lib-treegraph__accent" x={12} y={0} width={Math.max(24, b.w - 24)} height={3} rx={1.5} />
              <text className="lib-treegraph__label" x={b.w / 2} y={titleY} textAnchor="middle">
                {disp.label}
              </text>
              {disp.sublabel && (
                <text className="lib-treegraph__sublabel" x={b.w / 2} y={44} textAnchor="middle">
                  {disp.sublabel}
                </text>
              )}
            </g>
          )
        })}
      </g>
    </svg>
  )

  if (!useViewport) return svgNode

  return (
    <div className="lib-treegraph-shell">
      <div className="lib-treegraph-controls" aria-label="Graph zoom controls">
        <button
          type="button"
          className="lib-treegraph-ctrl"
          title="Zoom out"
          onClick={() => setZoomOverride(Math.max(0.45, Number((currentScale - 0.15).toFixed(2))))}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="5" y1="12" x2="19" y2="12" /></svg>
        </button>
        <button
          type="button"
          className="lib-treegraph-ctrl lib-treegraph-ctrl--pct"
          title="Reset to 100% readable size"
          onClick={() => setZoomOverride(1.0)}
        >
          {Math.round(currentScale * 100)}%
        </button>
        <button
          type="button"
          className="lib-treegraph-ctrl"
          title="Zoom in"
          onClick={() => setZoomOverride(Math.min(1.85, Number((currentScale + 0.15).toFixed(2))))}
        >
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
        </button>
        <button
          type="button"
          className="lib-treegraph-ctrl lib-treegraph-ctrl--text"
          title="Fit full graph into view"
          onClick={() => setZoomOverride(Math.max(0.45, Number(fitScale.toFixed(2))))}
        >
          Fit
        </button>
        {activeId && (
          <button
            type="button"
            className="lib-treegraph-ctrl lib-treegraph-ctrl--text"
            title="Center view on active node"
            onClick={() => centerOnNode(activeId)}
          >
            Center Active
          </button>
        )}
      </div>

      <div
        ref={viewportRef}
        className={['lib-treegraph-viewport', isDragging ? 'is-dragging' : ''].filter(Boolean).join(' ')}
        style={{ height: `${viewportHeight}px` }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
        onMouseLeave={handleMouseUp}
        onWheel={handleWheel}
      >
        <div className="lib-treegraph-stage">
          {svgNode}
        </div>
      </div>

      <div className="lib-treegraph-footer">
        <span>Drag background to pan · Scroll or use zoom buttons · Hover any node to trace links</span>
        <span>{placed.length} nodes</span>
      </div>
    </div>
  )
}
