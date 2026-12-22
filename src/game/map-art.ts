/**
 * Where a map's painted art is served from, and how the service worker caches
 * it (vite.config.ts reads MAP_ART for its cache rule). Engine-free.
 *
 * Map art is served cache-first (a few MB per map, so it isn't downloaded
 * again every game), which only works if a repainted map comes from new URLs:
 * the terrain chunks carry their map's revision, a hash of its chunks taken at
 * build time. Unversioned, a returning player was handed the old chunks on a
 * new layout (the Archipelago's 96-tile paint on its 108-tile grid).
 */

/** Painted ground: px per tile, and the size of the chunks it's split into (px). */
export const TERRAIN_PX = 48;
export const TERRAIN_CHUNK = 1024;

/**
 * Maps painted with fewer px per tile. Continent (250 tiles, CONTINENT.md) at 48 would be a picture of
 * 12,000 px a side, five times the biggest other map's memory. At 20 it's 5,000, less than the Archipelago's.
 * A chunk must end on a line of the ground's lattice (a third of a tile: three/terrain.ts), or paint smears there.
 */
const OWN: Record<string, { px: number; chunk: number }> = { continent: { px: 20, chunk: 1000 } };

/** How a built-in map's ground is painted (tools/export-maps.ts tells art/terrain.py). */
export const terrainPaint = (mapId: string): { px: number; chunk: number } => OWN[mapId] ?? { px: TERRAIN_PX, chunk: TERRAIN_CHUNK };

/** How many chunks a side a built-in map's painted ground has. */
export function terrainChunks(mapId: string, mapSize: number): number {
  const { px, chunk } = terrainPaint(mapId);
  return Math.ceil((mapSize * px) / chunk);
}

/** Each map's terrain revision (vite.config.ts); not defined outside a Vite build (the tests). */
declare const __TERRAIN_REVS__: Record<string, string> | undefined;
const TERRAIN_REVS: Record<string, string> = typeof __TERRAIN_REVS__ === "undefined" ? {} : __TERRAIN_REVS__;

/** Requests for map art, revision query and all: the service worker serves them cache-first. */
export const MAP_ART = /\/assets\/maps\/.*\.webp(\?|$)/;

/**
 * How many of those files the service worker keeps (vite.config.ts), least
 * recently used first out: enough for every built-in map, so one played once
 * stays playable offline, with room for repaints (each has new URLs).
 */
export const MAP_ART_MAX = 320;

export function mapAssetBase(mapId: string): string {
  return `assets/maps/${mapId}`;
}

/** A painted terrain chunk (column c, row r) of a map, at its current revision. */
export function terrainChunkUrl(mapId: string, c: number, r: number, revs: Record<string, string> = TERRAIN_REVS): string {
  const rev = revs[mapId];
  return `${mapAssetBase(mapId)}/t_${c}_${r}.webp${rev ? `?v=${rev}` : ""}`;
}
