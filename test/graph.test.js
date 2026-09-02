'use strict';

const test = require('node:test');
const assert = require('node:assert');

const graph = require('../src/graph.js');

const ZONES = [
  { id: 'zone-1', label: 'A', color: [10, 20, 30],
    polygon: [[0, 0], [10, 0], [10, 10], [0, 10]] },
  { id: 'zone-2', label: 'B', color: [40, 50, 60],
    polygon: [[20, 20], [30, 20], [30, 30], [20, 30]] },
];

function makeGraph() {
  return {
    origin: 'a',
    nodes: [
      { id: 'a', xy: [0, 0] },
      { id: 'b', xy: [30, 40] },
      { id: 'c', xy: [60, 80] },
      { id: 'island', xy: [100, 100] },
    ],
    edges: [['a', 'b'], ['b', 'c']],
  };
}

test('seedZoneNodes places one node per zone at its centroid', () => {
  const nodes = graph.seedZoneNodes(ZONES);

  assert.strictEqual(nodes.length, 2);
  assert.deepStrictEqual(nodes[0].xy, [5, 5]);
  assert.deepStrictEqual(nodes[1].xy, [25, 25]);
});

test('a seeded node carries its zone colour and a derived id', () => {
  const [first] = graph.seedZoneNodes(ZONES);

  assert.strictEqual(first.id, 'zone-1-node');
  assert.deepStrictEqual(first.zone, [10, 20, 30]);
});

test('seeded coordinates are integers, since they index pixels', () => {
  const odd = [{ id: 'z', label: '', color: [1, 2, 3],
                 polygon: [[0, 0], [3, 0], [3, 3], [0, 3]] }];

  const [node] = graph.seedZoneNodes(odd);

  assert.ok(Number.isInteger(node.xy[0]));
  assert.ok(Number.isInteger(node.xy[1]));
});

test('nextWaypointId starts at 1 for an empty node list', () => {
  assert.strictEqual(graph.nextWaypointId([]), 'waypoint-1');
});

test('nextWaypointId does not recycle an id after a deletion', () => {
  const nodes = [{ id: 'waypoint-1' }, { id: 'waypoint-3' }];

  assert.strictEqual(graph.nextWaypointId(nodes), 'waypoint-4');
});

test('nextWaypointId ignores ids that do not match the pattern', () => {
  const nodes = [{ id: 'entrance' }, { id: 'zone-1-node' }];

  assert.strictEqual(graph.nextWaypointId(nodes), 'waypoint-1');
});

test('edge cost is the euclidean pixel distance converted to centimetres', () => {
  const a = { id: 'a', xy: [0, 0] };
  const b = { id: 'b', xy: [30, 40] };   // 50 px

  assert.strictEqual(graph.edgeCostCm(a, b, 10), 5);
});

test('removeNode drops the node and every edge that touched it', () => {
  const g = makeGraph();
  g.edges.push(['c', 'b']);   // the same pair, written the other way round

  graph.removeNode(g, 'b');

  assert.deepStrictEqual(g.nodes.map((n) => n.id), ['a', 'c', 'island']);
  assert.deepStrictEqual(g.edges, []);
});

test('removeNode clears the origin when it named the removed node', () => {
  const g = makeGraph();   // origin is 'a'

  graph.removeNode(g, 'a');

  assert.strictEqual(g.origin, null);
});

test('removeNode leaves an origin that named some other node alone', () => {
  const g = makeGraph();

  graph.removeNode(g, 'b');

  assert.strictEqual(g.origin, 'a');
});

test('removeNode never leaves a dangling edge behind', () => {
  const g = makeGraph();

  graph.removeNode(g, 'b');

  assert.deepStrictEqual(graph.danglingEdges(g), []);
});

test('removeNode on an unknown id changes nothing', () => {
  const g = makeGraph();
  const before = JSON.stringify(g);

  graph.removeNode(g, 'ghost');

  assert.strictEqual(JSON.stringify(g), before);
});

test('removeNode keeps the graph object identity, since the UI holds it', () => {
  const g = makeGraph();

  const returned = graph.removeNode(g, 'b');

  assert.strictEqual(returned, g);
});

test('removeZoneNodes takes the deleted zone node, its edges and the origin with it', () => {
  const g = {
    origin: 'zone-1-node',
    nodes: [
      { id: 'entrance', xy: [0, 0] },
      { id: 'zone-1-node', xy: [5, 5], zone: [10, 20, 30] },
      { id: 'zone-2-node', xy: [25, 25], zone: [40, 50, 60] },
    ],
    edges: [['entrance', 'zone-1-node'], ['zone-1-node', 'zone-2-node']],
  };

  const removed = graph.removeZoneNodes(g, [10, 20, 30]);

  assert.deepStrictEqual(removed, ['zone-1-node']);
  assert.deepStrictEqual(g.nodes.map((n) => n.id), ['entrance', 'zone-2-node']);
  assert.deepStrictEqual(g.edges, []);
  assert.strictEqual(g.origin, null);
});

test('removeZoneNodes leaves nodes carrying a different colour, and plain waypoints', () => {
  const g = {
    origin: 'waypoint-1',
    nodes: [
      { id: 'waypoint-1', xy: [0, 0] },
      { id: 'zone-2-node', xy: [25, 25], zone: [40, 50, 60] },
    ],
    edges: [['waypoint-1', 'zone-2-node']],
  };

  const removed = graph.removeZoneNodes(g, [10, 20, 30]);

  assert.deepStrictEqual(removed, []);
  assert.deepStrictEqual(g.nodes.map((n) => n.id), ['waypoint-1', 'zone-2-node']);
  assert.deepStrictEqual(g.edges, [['waypoint-1', 'zone-2-node']]);
  assert.strictEqual(g.origin, 'waypoint-1');
});

test('reachableFrom walks edges in both directions', () => {
  const reached = graph.reachableFrom(makeGraph(), 'a');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});

test('reachableFrom finds the same set starting from the far end', () => {
  const reached = graph.reachableFrom(makeGraph(), 'c');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});

test('an isolated node is not reachable', () => {
  const reached = graph.reachableFrom(makeGraph(), 'a');

  assert.strictEqual(reached.has('island'), false);
});

test('reachableFrom from an unknown origin is empty', () => {
  assert.strictEqual(graph.reachableFrom(makeGraph(), 'nope').size, 0);
});

test('danglingEdges finds an edge naming a node that does not exist', () => {
  const g = makeGraph();
  g.edges.push(['b', 'ghost']);

  assert.deepStrictEqual(graph.danglingEdges(g), [['b', 'ghost']]);
});

test('a sound graph has no dangling edges', () => {
  assert.deepStrictEqual(graph.danglingEdges(makeGraph()), []);
});

test('a cycle does not make reachability loop forever', () => {
  const g = makeGraph();
  g.edges.push(['c', 'a']);

  const reached = graph.reachableFrom(g, 'a');

  assert.deepStrictEqual([...reached].sort(), ['a', 'b', 'c']);
});
