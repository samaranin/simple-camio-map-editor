;(function (global) {
  'use strict';

  const geometry = (typeof require === 'function')
    ? require('./geometry.js')
    : global.CamioEditor.geometry;

  function seedZoneNodes(zones) {
    return zones.map((zone) => {
      const [cx, cy] = geometry.centroid(zone.polygon);
      return {
        id: `${zone.id}-node`,
        xy: [Math.round(cx), Math.round(cy)],
        zone: zone.color,
      };
    });
  }

  // One past the highest existing "waypoint-<n>" id. Never fills gaps left by
  // a deleted waypoint - minting from a count instead would recycle an id
  // after a deletion, silently colliding two distinct nodes under one id
  // (nodeById would then return only the first, and the second is lost to
  // routing) with no validator rule to catch it. Mirrors project.nextZoneId.
  function nextWaypointId(nodes) {
    let highest = 0;
    for (const node of nodes) {
      const match = /^waypoint-(\d+)$/.exec(node.id);
      if (match) highest = Math.max(highest, Number(match[1]));
    }
    return `waypoint-${highest + 1}`;
  }

  function edgeCostCm(nodeA, nodeB, pixelsPerCm) {
    const dx = nodeA.xy[0] - nodeB.xy[0];
    const dy = nodeA.xy[1] - nodeB.xy[1];
    return Math.sqrt(dx * dx + dy * dy) / pixelsPerCm;
  }

  function nodeById(graph, id) {
    return graph.nodes.find((node) => node.id === id);
  }

  /**
   * Drop a node and everything that referred to it, in place.
   *
   * Removing the node alone is never enough: an edge left naming it becomes a
   * dangling edge, and an origin left naming it leaves the map with a "you are
   * here" that resolves to nothing. Both call sites - the graph-mode Delete key
   * and the zone-delete button, which must also take the zone's seeded node
   * with it - go through this one function so the two cleanups cannot drift.
   *
   * Mutates graph.nodes, graph.edges and graph.origin rather than returning a
   * copy: state.project.graph is held by reference across the UI, so replacing
   * the object would strand every other holder on the old graph.
   */
  function removeNode(graph, id) {
    graph.nodes = graph.nodes.filter((node) => node.id !== id);
    graph.edges = graph.edges.filter(([a, b]) => a !== id && b !== id);
    if (graph.origin === id) graph.origin = null;
    return graph;
  }

  function adjacency(graph) {
    const map = new Map(graph.nodes.map((node) => [node.id, []]));
    for (const [a, b] of graph.edges) {
      if (map.has(a) && map.has(b)) {
        map.get(a).push(b);
        map.get(b).push(a);
      }
    }
    return map;
  }

  /**
   * Drop every node seeded for a zone of this colour, and return their ids.
   *
   * Called when a zone is deleted. A node left behind holds a colour no zone
   * carries any more, and palette.allocate hands that freed colour straight to
   * the next zone drawn - so two nodes would then claim one colour and a router
   * resolving it could send someone to where the deleted zone used to be.
   * Colour is the only link a seeded node keeps to its zone, so it is what the
   * match is on. The returned ids let a caller drop a selection that named one.
   */
  function removeZoneNodes(graph, color) {
    const key = color.join(',');
    const doomed = graph.nodes
      .filter((node) => node.zone && node.zone.join(',') === key)
      .map((node) => node.id);

    for (const id of doomed) removeNode(graph, id);
    return doomed;
  }

  /** Breadth-first walk. Edges are undirected, so direction never matters. */
  function reachableFrom(graph, originId) {
    const reached = new Set();
    if (!nodeById(graph, originId)) return reached;

    const neighbours = adjacency(graph);
    const queue = [originId];
    reached.add(originId);

    while (queue.length > 0) {
      const current = queue.shift();
      for (const next of neighbours.get(current) || []) {
        if (!reached.has(next)) {
          reached.add(next);
          queue.push(next);
        }
      }
    }

    return reached;
  }

  function danglingEdges(graph) {
    const ids = new Set(graph.nodes.map((node) => node.id));
    return graph.edges.filter(([a, b]) => !ids.has(a) || !ids.has(b));
  }

  const api = {
    seedZoneNodes, nextWaypointId, edgeCostCm, nodeById, removeNode,
    removeZoneNodes, reachableFrom, danglingEdges,
  };

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    (global.CamioEditor = global.CamioEditor || {}).graph = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
