import React, { useMemo } from "react";
import type { Boss } from "./boss.ts";
import { GRID_H, GRID_W, spritePixels } from "./sprite.ts";

/** Today's boss as pixel art (see sprite.ts for how traits show up). */
export function BossSprite({ boss, className }: { boss: Boss; className?: string }): React.ReactElement {
  const px = useMemo(() => spritePixels(boss), [boss]);
  return (
    <svg className={className} viewBox={`-1 -1 ${GRID_W + 2} ${GRID_H + 2}`} width="120" height="100" shapeRendering="crispEdges" aria-hidden="true">
      {px.map((p, i) => (
        <rect key={i} x={p.x} y={p.y} width="1" height="1" fill={p.c} opacity={p.ghost ? 0.3 : 1} />
      ))}
    </svg>
  );
}
