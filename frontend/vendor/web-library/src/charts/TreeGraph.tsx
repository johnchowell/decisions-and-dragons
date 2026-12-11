import { useId, useMemo, useState } from 'react'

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
  /** Space per leaf across the depth axis, px. Default 30. */
  leafGap?: number
  /** Space between depth levels, px, added to the widest label. Default 56. */
  levelGap?: number
  /**
   * Packs leaves into sub-columns (sub-rows when vertical) so a wide, shallow tree
   * takes about 1/n of the length across (default 1: off). Inner nodes stay in the
   * first lane; a leaf takes the first lane with room, and a level opens more lanes
   * only when it must.
   */
  stagger?: number
  /** Extra class on the lit path, e.g. a tint for a second phase. */
  litClassName?: string
  /** Additional directed edges (return loops, cross-branch transitions). */
  extraEdges?: readonly TreeGraphEdge[]
  /**
   * Enables automatic state-graph layout: edge-label-aware column spacing,
   * arrowheads, midpoint pill labels, hover focus, return/cross arcs, and
   * exact bounding-box margins around all nodes and arcs.
   */
  autoLayout?: boolean
  /** Outer margin (px in SVG units) around the full graph bounding box when autoLayout=true. Default 32. */
  margin?: number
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

function pillWidth(text: string): number {
  return Math.max(40, text.length * 6.1 + 16)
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
): { minX: number; maxX: number; minY: number; maxY: number; mid: { x: number; y: number } } {
  let minX = Math.min(x0, x3)
  let maxX = Math.max(x0, x3)
  let minY = Math.min(y0, y3)
  let maxY = Math.max(y0, y3)
  for (let i = 1; i < 12; i++) {
    const pt = cubicPoint(i / 12, x0, y0, x1, y1, x2, y2, x3, y3)
    if (pt.x < minX) minX = pt.x
    if (pt.x > maxX) maxX = pt.x
    if (pt.y < minY) minY = pt.y
    if (pt.y > maxY) maxY = pt.y
  }
  const mid = cubicPoint(0.5, x0, y0, x1, y1, x2, y2, x3, y3)
  return { minX, maxX, minY, maxY, mid }
}

function buildAutoEdge(
  from: Box,
  to: Box,
  horizontal: boolean,
  isExtra: boolean,
  arcSlot: number,
  allBounds: { minY: number; maxY: number; minX: number; maxX: number },
  label?: string,
): EdgeGeom {
  const fcx = from.x + from.w / 2
  const fcy = from.y + from.h / 2
  const tcx = to.x + to.w / 2
  const tcy = to.y + to.h / 2

  let x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number

  if (isExtra) {
    // Route return & cross-state arcs cleanly outside the outer top/bottom (or left/right) envelope of all nodes
    const dir = arcSlot % 2 === 0 ? -1 : 1
    const tier = Math.floor(arcSlot / 2)
    if (horizontal) {
      x0 = fcx
      x3 = tcx
      y0 = dir < 0 ? from.y : from.y + from.h
      y3 = dir < 0 ? to.y - 4 : to.y + to.h + 4
      const clearY = dir < 0
        ? allBounds.minY - 36 - tier * 34
        : allBounds.maxY + 36 + tier * 34
      x1 = x0
      y1 = clearY
      x2 = x3
      y2 = clearY
    } else {
      y0 = fcy
      y3 = tcy
      x0 = dir < 0 ? from.x : from.x + from.w
      x3 = dir < 0 ? to.x - 4 : to.x + to.w + 4
      const clearX = dir < 0
        ? allBounds.minX - 44 - tier * 40
        : allBounds.maxX + 44 + tier * 40
      x1 = clearX
      y1 = y0
      x2 = clearX
      y2 = y3
    }
  } else if (horizontal) {
    x0 = from.x + from.w
    y0 = fcy
    x3 = to.x - 5
    y3 = tcy
    const ctrl = Math.max(36, (x3 - x0) * 0.48)
    x1 = x0 + ctrl
    y1 = y0
    x2 = x3 - ctrl
    y2 = y3
  } else {
    x0 = fcx
    y0 = from.y + from.h
    x3 = tcx
    y3 = to.y - 5
    const ctrl = Math.max(30, (y3 - y0) * 0.48)
    x1 = x0
    y1 = y0 + ctrl
    x2 = x3
    y2 = y3 - ctrl
  }

  const sampled = sampleCubicBounds(x0, y0, x1, y1, x2, y2, x3, y3)
  const pw = label ? pillWidth(label) / 2 : 0
  const ph = label ? 11 : 0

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
 * Tree / auto-arranging directed state-graph as SVG with a lit path.
 * Styled by styles/treegraph.css (`lib-treegraph__*`).
 */
export function TreeGraph({
  root, litIds, activeId, dimIds, orientation = 'horizontal', leafGap = 30, levelGap = 56, stagger = 1,
  litClassName, extraEdges, autoLayout = false, margin = 32, onNodeClick, onEdgeClick, ariaLabel, className,
}: TreeGraphProps) {
  const uid = useId().replace(/:/g, '')
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null)
  const [hoveredEdgeKey, setHoveredEdgeKey] = useState<string | null>(null)

  const layout = useMemo(() => {
    const placed: Placed[] = []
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
    const horizontal = orientation === 'horizontal'
    const levelH = BOX_H + SUB_H
    const laneSize = (d: number) => (horizontal ? levelSize[d] : levelH) + LANE_GAP

    // Auto-compute per-level gaps wide enough to fit the longest incoming edge pill cleanly
    const levelPos: number[] = []
    let acc = 0
    for (let d = 0; d < depths; d++) {
      levelPos.push(acc)
      let gapAfter = levelGap
      if (autoLayout && d + 1 < depths) {
        const nextNodes = placed.filter((p) => p.depth === d + 1)
        const maxPill = nextNodes.reduce((m, p) => Math.max(m, p.node.edge ? pillWidth(p.node.edge) : 0), 0)
        gapAfter = horizontal
          ? Math.max(levelGap, maxPill + 52)
          : Math.max(levelGap, 56)
      }
      acc += (horizontal ? levelSize[d] : levelH) + (levelLanes[d] - 1) * laneSize(d) + gapAfter
    }
    const lastGap = levelGap

    const effectiveLeafGap = autoLayout ? Math.max(leafGap, horizontal ? 62 : 44) : leafGap
    const slot = (horizontal ? effectiveLeafGap : Math.max(effectiveLeafGap, ...placed.map((p) => width(p.node) + 20))) / lanes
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
    const span = Math.max(1, leaves) * slot + (lanes > 1 ? effectiveLeafGap : 0)
    const viewW = horizontal ? acc - lastGap : span
    const viewH = horizontal ? span : acc - lastGap
    return { placed, boxes, viewW, viewH, horizontal }
  }, [root, orientation, leafGap, levelGap, stagger, autoLayout])

  const lit = useMemo(() => new Set(litIds ?? []), [litIds])
  const dim = useMemo(() => new Set(dimIds ?? []), [dimIds])
  const { placed, boxes, viewW, viewH, horizontal } = layout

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

  // Auto-arranging state graph: compute node envelope, then every primary + extra arc, then exact tight viewBox + margin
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
      const geom = buildAutoEdge(boxes.get(fromId)!, boxes.get(toId)!, horizontal, false, 0, nodeBounds, p.node.edge)
      minX = Math.min(minX, geom.minX)
      maxX = Math.max(maxX, geom.maxX)
      minY = Math.min(minY, geom.minY)
      maxY = Math.max(maxY, geom.maxY)
      return { placed: p, fromId, toId, geom }
    })

    // Sort extra edges by span (shorter spans get inner arcs, longer spans get outer arcs so arcs don't cross!)
    const validExtras = (extraEdges ?? [])
      .filter((e) => boxes.has(e.from) && boxes.has(e.to))
      .map((e) => {
        const fb = boxes.get(e.from)!
        const tb = boxes.get(e.to)!
        const span = Math.hypot((tb.x + tb.w / 2) - (fb.x + fb.w / 2), (tb.y + tb.h / 2) - (fb.y + fb.h / 2))
        return { edge: e, span }
      })
      .sort((a, b) => a.span - b.span)

    const resolvedExtras = validExtras.map(({ edge }, idx) => {
      const geom = buildAutoEdge(boxes.get(edge.from)!, boxes.get(edge.to)!, horizontal, true, idx, nodeBounds, edge.label)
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

  // Natural rendered dimensions: crisp readable scale across wide cards without blowing up 1-node trees
  const naturalW = Math.round(graphData.vbW * 1.28)
  const naturalH = Math.round(graphData.vbH * 1.28)

  return (
    <svg
      className={['lib-treegraph', 'lib-treegraph--auto', className].filter(Boolean).join(' ')}
      viewBox={`${graphData.vbX} ${graphData.vbY} ${graphData.vbW} ${graphData.vbH}`}
      style={{ maxWidth: `${naturalW}px`, maxHeight: `${Math.min(540, Math.max(180, naturalH))}px` }}
      preserveAspectRatio="xMidYMid meet"
      role="img"
      aria-label={ariaLabel}
    >
      <defs>
        <marker id={`arrow-${uid}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.5 L 9 5 L 0 8.5 z" className="lib-treegraph__arrow" />
        </marker>
        <marker id={`arrow-lit-${uid}`} viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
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
              {edge.label && (
                <g className="lib-treegraph__pill" transform={`translate(${geom.lx},${geom.ly})`}>
                  <rect x={-pw / 2} y={-9} width={pw} height={18} rx={9} />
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
                  <rect x={-pw / 2} y={-9} width={pw} height={18} rx={9} />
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
          return (
            <g
              key={n.id}
              className={cls}
              transform={`translate(${b.x},${b.y})`}
              onMouseEnter={() => setHoveredNodeId(n.id)}
              onMouseLeave={() => setHoveredNodeId(null)}
              onClick={onNodeClick ? () => onNodeClick(n) : undefined}
            >
              <title>{n.sublabel ? `${n.label} (${n.sublabel})` : n.label}</title>
              <rect width={b.w} height={b.h} rx={7} />
              <text className="lib-treegraph__label" x={b.w / 2} y={BOX_H / 2 + 4} textAnchor="middle">{n.label}</text>
              {n.sublabel && (
                <text className="lib-treegraph__sublabel" x={b.w / 2} y={BOX_H + 5} textAnchor="middle">{n.sublabel}</text>
              )}
            </g>
          )
        })}
      </g>
    </svg>
  )
}
