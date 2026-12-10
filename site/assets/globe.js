import { mapRows, mapWidth } from "./globe-map.js";

const half = 0.5;
const degreesPerHalfTurn = 180;
const radians = Math.PI / degreesPerHalfTurn;
const turn = Math.PI * 2;
const tiltDegrees = 22;
const tilt = tiltDegrees * radians;
const initialLongitude = 16;
const centre = initialLongitude * radians;
const cosTilt = Math.cos(tilt);
const sinTilt = Math.sin(tilt);
const gridSpacing = 30;
const meridianStep = gridSpacing * radians;
const gridLineDegrees = 1.2;
const gridLineWidth = gridLineDegrees * radians;
const lightOffset = 0.3;
const shadowLimit = 0.48;
const limbLimit = 0.22;

function nearGrid(angle, tolerance) {
  return Math.abs(angle - Math.round(angle / meridianStep) * meridianStep) < tolerance;
}

// Invert the orthographic projection once. Each frame only shifts longitude under the grid.
function projection(columns, rows) {
  const cells = Array.from({ length: rows * columns }, (unused, index) => {
    const screenX = (2 * (index % columns) + 1 - columns) / columns;
    const screenY = (rows - 1 - 2 * Math.floor(index / columns)) / rows;
    const depth = 1 - screenX * screenX - screenY * screenY;
    if (depth < 0) return null;
    const facing = Math.sqrt(depth);
    const latitude = Math.asin(screenY * cosTilt + facing * sinTilt);
    return {
      row: Math.min(mapRows.length - 1, Math.floor((half - latitude / Math.PI) * mapRows.length)),
      offset: Math.atan2(screenX, facing * cosTilt - screenY * sinTilt),
      shadow: facing - screenX * lightOffset < shadowLimit,
      parallel: nearGrid(latitude, gridLineWidth),
      limb: facing < limbLimit,
    };
  });

  return { columns, rows, cells };
}

const regularColumns = 63;
const regularRows = 37;
const compactColumns = 37;
const compactRows = 23;
const projections = {
  regular: projection(regularColumns, regularRows),
  compact: projection(compactColumns, compactRows),
};

function unitVector(lat, lon) {
  const latitude = lat * radians;
  const longitude = lon * radians;
  return [
    Math.cos(latitude) * Math.cos(longitude),
    Math.cos(latitude) * Math.sin(longitude),
    Math.sin(latitude),
  ];
}

// oxlint-disable-next-line no-magic-numbers -- Coordinates of the airports in the Atlas sample.
const airports = { lisbon: [38.77, -9.13], oslo: [60.19, 11.1], haneda: [35.55, 139.78] };
const lisbon = unitVector(...airports.lisbon);

function routeTo(destination) {
  // Normalised chords lie on the great circle between the two airports.
  const steps = 80;
  return Array.from({ length: steps + 1 }, (unused, step) => {
    const fraction = step / steps;
    const point = lisbon.map(
      (value, axis) => value * (1 - fraction) + destination[axis] * fraction,
    );
    const length = Math.hypot(...point);
    return point.map((value) => value / length);
  });
}

const routes = [routeTo(unitVector(...airports.oslo)), routeTo(unitVector(...airports.haneda))];

function drawRoutes(layer, longitude, { columns, rows }) {
  const east = Math.sin(longitude);
  const north = Math.cos(longitude);
  for (const route of routes) {
    for (const [step, [worldX, worldY, worldZ]] of route.entries()) {
      const along = worldX * north + worldY * east;
      if (along * cosTilt + worldZ * sinTilt <= 0) continue;
      const screenX = Math.round(((worldY * north - worldX * east + 1) * columns - 1) / 2);
      const screenY = Math.round(((1 - worldZ * cosTilt + along * sinTilt) * rows - 1) / 2);
      if (screenX < 0 || screenX >= columns || screenY < 0 || screenY >= rows) continue;
      const index = screenY * columns + screenX;
      if (step === 0 || step === route.length - 1) layer[index] = "@";
      else if (layer[index] !== "@") layer[index] = "+";
    }
  }
}

export function globeFrame(angle = 0, density = "regular") {
  const grid = projections[density];
  const { columns, rows, cells } = grid;
  const longitude = centre + angle;
  const land = Array(cells.length).fill(" ");
  const shade = [...land];
  const sea = [...land];
  const route = [...land];
  drawRoutes(route, longitude, grid);

  for (const [index, cell] of cells.entries()) {
    if (!cell || route[index] !== " ") continue;
    const lon = cell.offset + longitude;
    const wrapped = (lon / turn + half) % 1;
    const column = Math.floor((wrapped < 0 ? wrapped + 1 : wrapped) * mapWidth);
    const glyph = mapRows[cell.row][column];
    if (glyph && glyph !== " ") {
      (cell.shadow ? shade : land)[index] = glyph;
    } else if (cell.limb || cell.parallel || nearGrid(lon, gridLineWidth)) {
      sea[index] = ".";
    }
  }
  return [sea, shade, land, route].map((layer) =>
    Array.from({ length: rows }, (unused, screenY) =>
      layer
        .slice(screenY * columns, (screenY + 1) * columns)
        .join("")
        .trimEnd(),
    ).join("\n"),
  );
}
