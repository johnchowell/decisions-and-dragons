import { useMemo } from 'react'
import { TreeGraph, type TreeGraphNode, type TreeGraphProps } from '@web/library'
import type { CharacterTreeState, DecisionNode, StandingDecision } from '../api'

export interface DecisionTreePanelProps {
  nodes: DecisionNode[]
  decisions: StandingDecision[]
  treeState: CharacterTreeState | null
  selectedNodeId?: number | null
  onSelectNode?: (nodeId: number) => void
  orientation?: 'horizontal' | 'vertical'
}

type ExtraEdge = NonNullable<TreeGraphProps['extraEdges']>[number]

function shortEdge(labels: string[], maxLen = 24): string | undefined {
  if (labels.length === 0) return undefined
  const first = labels[0]
  const suffix = labels.length > 1 ? ` +${labels.length - 1}` : ''
  const avail = maxLen - suffix.length
  const head = first.length > avail ? `${first.slice(0, Math.max(6, avail - 2))}..` : first
  return `${head}${suffix}`
}

export function DecisionTreePanel({
  nodes,
  decisions,
  treeState,
  selectedNodeId,
  onSelectNode,
  orientation = 'horizontal',
}: DecisionTreePanelProps) {
  const { root, extraEdges } = useMemo<{
    root: TreeGraphNode | null
    extraEdges: ExtraEdge[]
  }>(() => {
    if (nodes.length === 0) return { root: null, extraEdges: [] }

    const rootNode = nodes.find((n) => n.isRoot)
      ?? nodes.find((n) => n.parentNodeId === 0)
      ?? nodes[0]

    const nodeById = new Map(nodes.map((n) => [n.id, n]))
    const childrenByParent = new Map<number, DecisionNode[]>()
    for (const n of nodes) {
      if (n.id === rootNode.id) continue
      const parentKey = nodeById.has(n.parentNodeId) ? n.parentNodeId : rootNode.id
      const list = childrenByParent.get(parentKey) ?? []
      list.push(n)
      childrenByParent.set(parentKey, list)
    }

    const treeEdgePairs = new Set<string>()
    const visited = new Set<number>()

    const build = (n: DecisionNode, parentId: number | null): TreeGraphNode => {
      visited.add(n.id)
      const scopedCount = decisions.filter((d) => d.enabled && d.nodeId === n.id).length
      const parts: string[] = [`${scopedCount} ${scopedCount === 1 ? 'opt' : 'opts'}`]
      if (n.moodOverride) parts.push(n.moodOverride)
      if (treeState && treeState.currentNodeId === n.id) parts.push('ACTIVE')

      if (parentId !== null) {
        treeEdgePairs.add(`${parentId}->${n.id}`)
      }

      const incomingLabels = parentId !== null
        ? decisions
          .filter((d) => d.enabled && d.targetNodeId === n.id && (d.nodeId === parentId || d.nodeId === 0))
          .map((d) => d.label)
        : []

      const kids = (childrenByParent.get(n.id) ?? [])
        .filter((k) => !visited.has(k.id))
        .map((k) => build(k, n.id))

      const isCombatMood = /hostile|combat|angry|alert|fight|aggravated/i.test(`${n.name} ${n.moodOverride}`)
      const isRetreatMood = /retreat|frightened|flee|cautious|hiding/i.test(`${n.name} ${n.moodOverride}`)
      const kind = n.isRoot ? 'input' : isCombatMood ? 'error' : isRetreatMood ? 'trigger' : 'decision'

      return {
        id: String(n.id),
        label: n.name,
        sublabel: parts.join(' · '),
        kind,
        edge: shortEdge(incomingLabels),
        children: kids.length > 0 ? kids : undefined,
      }
    }

    const builtRoot = build(rootNode, null)
    const orphans = nodes.filter((n) => !visited.has(n.id))
    if (orphans.length > 0) {
      builtRoot.children = [...(builtRoot.children ?? []), ...orphans.map((o) => build(o, rootNode.id))]
    }

    const extraGroups = new Map<string, { from: number; to: number; items: StandingDecision[] }>()
    for (const d of decisions) {
      if (!d.enabled || d.nodeId <= 0 || d.targetNodeId <= 0 || d.nodeId === d.targetNodeId) continue
      if (!nodeById.has(d.nodeId) || !nodeById.has(d.targetNodeId)) continue
      const pairKey = `${d.nodeId}->${d.targetNodeId}`
      if (treeEdgePairs.has(pairKey)) continue
      const existing = extraGroups.get(pairKey) ?? { from: d.nodeId, to: d.targetNodeId, items: [] }
      existing.items.push(d)
      extraGroups.set(pairKey, existing)
    }

    const extras: ExtraEdge[] = Array.from(extraGroups.values()).map((g) => {
      const fromName = nodeById.get(g.from)?.name ?? String(g.from)
      const toName = nodeById.get(g.to)?.name ?? String(g.to)
      const labels = g.items.map((d) => d.label)
      const isReturn = g.to === rootNode.id || nodeById.get(g.from)?.parentNodeId === g.to
      return {
        id: `extra:${g.from}->${g.to}`,
        from: String(g.from),
        to: String(g.to),
        label: shortEdge(labels, 22),
        tooltip: `${fromName} -> ${toName}: ${labels.join(', ')}`,
        kind: isReturn ? 'return' : 'cross',
      }
    })

    return { root: builtRoot, extraEdges: extras }
  }, [nodes, decisions, treeState])

  const litIds = useMemo(() => {
    const ids = new Set<string>()
    if (treeState) {
      for (const id of treeState.visitedNodeIds) ids.add(String(id))
      ids.add(String(treeState.currentNodeId))
    }
    if (selectedNodeId) ids.add(String(selectedNodeId))
    return Array.from(ids)
  }, [treeState, selectedNodeId])

  if (!root) {
    return <p className="dnd-muted">No state nodes yet.</p>
  }

  const activeId = String(selectedNodeId || treeState?.currentNodeId || root.id)

  return (
    <div className="dnd-tree-wrap dnd-tree-wrap--auto">
      <div className="dnd-tree-canvas">
        <TreeGraph
          root={root}
          litIds={litIds}
          activeId={activeId}
          orientation={orientation}
          leafGap={32}
          levelGap={116}
          autoLayout
          zoomable={nodes.length > 5}
          minScale={0.95}
          minNodeWidth={172}
          maxNodeWidth={250}
          viewportHeight={440}
          margin={38}
          extraEdges={extraEdges}
          onNodeClick={onSelectNode ? (node) => onSelectNode(Number(node.id)) : undefined}
          onEdgeClick={onSelectNode ? (edge) => onSelectNode(Number(edge.to)) : undefined}
          ariaLabel="NPC decision state map"
        />
      </div>
      {extraEdges.length > 0 && (
        <div className="dnd-tree-hint">
          <span>Hover a state to trace its transitions · Click any node or edge to select</span>
          <span className="dnd-tree-hint__legend">
            Solid = forward branch · Dashed = return / cross-state link ({extraEdges.length})
          </span>
        </div>
      )}
    </div>
  )
}
