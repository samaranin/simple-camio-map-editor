// Generate an ordinary project with an embedded image, even offline.
CamioEditor.demo = function () {
  const canvas = document.createElement('canvas');
  canvas.width = 960;
  canvas.height = 620;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, 960, 620);
  ctx.fillStyle = '#35546b';
  ctx.font = 'bold 25px system-ui';
  ctx.fillText('Центр послуг   /   Перший поверх', 48, 58);
  const rooms = [
    [50, 96, 370, 170],
    [540, 96, 370, 170],
    [50, 355, 370, 190],
    [540, 355, 370, 190],
  ];
  for (const [a, b, w, h] of rooms) {
    ctx.strokeStyle = '#557084';
    ctx.lineWidth = 5;
    ctx.strokeRect(a, b, w, h);
    ctx.fillStyle = '#eef3f5';
    ctx.fillRect(a + 8, b + 8, w - 16, h - 16);
  }
  ctx.fillStyle = '#35546b';
  ctx.fillText('↑  Вхід', 442, 585);
  const project = CamioEditor.project.create({
    name: 'Центр послуг',
    imageDataUrl: canvas.toDataURL(),
    width: canvas.width,
    height: canvas.height,
  });
  project.zones = rooms.map(([a, b, w, h], i) => ({
    id: 'zone-' + (i + 1),
    label: ['Рецепція', 'Консультації', 'Каса', 'Паспортні послуги'][i],
    color: [
      [63, 177, 156],
      [103, 147, 223],
      [224, 155, 66],
      [165, 128, 213],
    ][i],
    polygon: [
      [a, b],
      [a + w, b],
      [a + w, b + h],
      [a, b + h],
    ],
  }));
  project.calibration = {
    line: [
      [50, 96],
      [420, 96],
    ],
    centimetres: 18.5,
    pixelsPerCm: 20,
  };
  const g = project.graph;
  g.nodes = CamioEditor.graph.seedZoneNodes(project.zones);
  g.nodes.push(
    { id: 'waypoint-1', xy: [480, 550] },
    { id: 'waypoint-2', xy: [480, 310] },
  );
  g.origin = 'waypoint-1';
  g.edges = [
    [4, 5],
    [5, 0],
    [5, 1],
    [5, 2],
    [5, 3],
  ].map((pair) => pair.map((i) => g.nodes[i].id));
  return project;
};
