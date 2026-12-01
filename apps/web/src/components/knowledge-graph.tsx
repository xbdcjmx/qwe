"use client";

import { useMemo } from "react";
import {
  Background,
  Controls,
  MarkerType,
  MiniMap,
  ReactFlow,
  type Edge,
  type Node,
} from "@xyflow/react";
import "@xyflow/react/dist/style.css";

import type { GraphEdgeView, KnowledgeGraph } from "@/lib/types";

interface KnowledgeGraphViewProps {
  graph: KnowledgeGraph;
  selected: string | null;
  onSelect: (concept: string) => void;
}

const RELATION_ORDER = [
  "prerequisite_of",
  "derives_from",
  "contrasts_with",
  "analogy_to",
  "applies_to",
] as const;

const RELATION_STYLES: Record<string, { color: string; label: string }> = {
  prerequisite_of: { color: "#2447B8", label: "前置基础" },
  derives_from: { color: "#2F7D62", label: "推导延伸" },
  contrasts_with: { color: "#D9642C", label: "对比辨析" },
  analogy_to: { color: "#18307F", label: "类比关联" },
  applies_to: { color: "#403D35", label: "实际应用" },
};

const LEGACY_COLOR = "#8F8B7E";

/** 处理edgestyle。 */
function edgeStyle(edge: GraphEdgeView): { stroke: string; dashed: boolean; legacy: boolean } {
  if (edge.legacy === true) return { stroke: LEGACY_COLOR, dashed: true, legacy: true };
  const known = RELATION_STYLES[edge.relationType];
  if (!known) return { stroke: LEGACY_COLOR, dashed: true, legacy: true };
  return { stroke: known.color, dashed: false, legacy: false };
}

/** 处理layout。 */
function layout(count: number) {
  return Array.from({ length: count }, (_, index) => {
    const angle = (index / Math.max(1, count)) * Math.PI * 2;
    const radius = 190 + (index % 3) * 55;
    return {
      x: 380 + Math.cos(angle) * radius,
      y: 300 + Math.sin(angle) * radius * 0.72,
    };
  });
}

/** UI 组件：渲染知识图谱图谱view界面与交互。 */
export function KnowledgeGraphView({ graph, selected, onSelect }: KnowledgeGraphViewProps) {
  const nodes = useMemo<Node<{ label: string }>[]>(() => {
    const positions = layout(graph.nodes.length);
    return graph.nodes.map((node, index) => ({
      id: node.id,
      position: positions[index],
      data: { label: node.label },
      style: {
        width: 132,
        padding: "8px 10px",
        borderRadius: 14,
        border:
          selected === node.id
            ? "1.5px solid #2447B8"
            : "1px solid rgba(27,26,23,0.16)",
        background: selected === node.id ? "#E8ECFB" : "#FFFFFF",
        color: "#1B1A17",
        fontSize: 12,
        boxShadow: "0 8px 24px -18px rgba(23,22,20,0.4)",
      },
    }));
  }, [graph.nodes, selected]);

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge) => {
        const view = edge as GraphEdgeView;
        const style = edgeStyle(view);
        return {
          id: edge.id,
          source: edge.source,
          target: edge.target,
          label:
            edge.relationType === "co_occurs"
              ? undefined
              : RELATION_STYLES[edge.relationType]?.label ?? edge.relationType,
          animated: false,
          data: { legacy: style.legacy },
          style: {
            stroke: style.stroke,
            strokeWidth: style.legacy ? 1 : 1.4,
            strokeDasharray: style.dashed ? "5 4" : undefined,
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: style.stroke,
          },
        };
      }),
    [graph.edges],
  );

  const legacyCount = useMemo(
    () => graph.edges.filter((edge) => edgeStyle(edge as GraphEdgeView).legacy).length,
    [graph.edges],
  );

  return (
    <div
      className="w-full overflow-hidden rounded-xl border border-stroke/70 bg-surface"
      data-testid="knowledge-graph"
      data-node-count={graph.nodes.length}
      data-edge-count={graph.edges.length}
      data-legacy-count={legacyCount}
    >
      <div className="h-[380px] w-full sm:h-[520px]">
        <ReactFlow
          nodes={nodes}
          edges={edges}
          fitView
          fitViewOptions={{ padding: 0.28 }}
          proOptions={{ hideAttribution: true }}
          onNodeClick={(_, node) => onSelect(node.id)}
          nodesDraggable
          nodesConnectable={false}
          elementsSelectable
        >
          <Background gap={22} size={1} color="rgba(27,26,23,0.08)" />
          <Controls showInteractive={false} />
          <MiniMap
            className="!hidden sm:!block"
            pannable
            zoomable
            nodeColor={() => "#DDDBD2"}
            maskColor="rgba(251,249,245,0.75)"
            style={{ background: "#FFFFFF", border: "1px solid rgba(27,26,23,0.1)" }}
          />
        </ReactFlow>
      </div>
      <div
        className="flex flex-wrap items-center gap-2 border-t border-stroke/70 bg-surface/70 px-3 py-2"
        data-testid="graph-legend"
        data-legend-count={RELATION_ORDER.length + 1}
      >
        {RELATION_ORDER.map((relation) => {
          const style = RELATION_STYLES[relation];
          return (
            <span
              key={relation}
              data-relation={relation}
              data-relation-color={style.color}
              className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px]"
              style={{ borderColor: `${style.color}55`, color: style.color }}
            >
              <span className="h-1.5 w-3 rounded-full" style={{ backgroundColor: style.color }} />
              {style.label}
            </span>
          );
        })}
        <span
          data-relation="legacy"
          data-relation-color={LEGACY_COLOR}
          className="inline-flex items-center gap-1 rounded-full border border-dashed px-2 py-0.5 text-[10px]"
          style={{ borderColor: `${LEGACY_COLOR}66`, color: LEGACY_COLOR }}
          title={`${legacyCount} 条旧式关系以灰阶虚线只读展示`}
        >
          <span className="h-1.5 w-3 rounded-full border border-dashed" style={{ borderColor: LEGACY_COLOR }} />
          旧式关系（只读）
        </span>
      </div>
    </div>
  );
}