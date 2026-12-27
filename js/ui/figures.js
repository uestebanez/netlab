/**
 * Figures of the machines in the network drawing. The outline says what a machine is (terminal: a monitor
 * with its keyboard, router: a low, wide box with lights and two antennas, server: a tall rack); servers also carry the emblem of
 * their colony module. All the colours come from the style sheet.
 * @module ui/figures
 */

const SVG_NS = 'http://www.w3.org/2000/svg';

/**
 * Outline of a machine.
 * @typedef {'terminal'|'router'|'server'|'corporate'} Shape
 */

/** Half width and half height of each outline: links start at its edge and the name goes under (or over) it. */
const HALF_SIZES = {
  terminal: [37, 32],
  router: [42, 33],
  server: [23, 37],
  corporate: [26, 36],
};

/** Machines that are neither a router nor a server without emblem, by host name. */
const MACHINES = {
  A: { shape: 'terminal' },
  B: { shape: 'terminal' },
  'muelle-term': { shape: 'terminal' },
  'hk-nodo': { shape: 'corporate' },
  'hk-nodo-2': { shape: 'corporate' },
  'muelle-ctl': { emblem: 'dock' },
  'hab-srv': { emblem: 'habitat' },
  'lab-srv': { emblem: 'lab' },
  'mant-srv': { emblem: 'gear' },
  'taller-srv': { emblem: 'wrench' },
  'sensores-srv': { emblem: 'radar' },
  'camaras-srv': { emblem: 'camera' },
  'antena-srv': { emblem: 'antenna' },
  'baliza-srv': { emblem: 'beacon' },
  'enfermeria-srv': { emblem: 'cross' },
  'muestras-srv': { emblem: 'crystal' },
  'prosp-srv': { emblem: 'drill' },
  'invernadero-srv': { emblem: 'plant' },
  'energia-srv': { emblem: 'bolt' },
  'esclusa-srv': { emblem: 'door' },
  'clima-srv': { emblem: 'thermometer' },
  'viveres-srv': { emblem: 'can' },
  'refugio-srv': { emblem: 'shield' },
  'agua-srv': { emblem: 'drop' },
  'aire-srv': { emblem: 'wind' },
  'radio-srv': { emblem: 'radio' },
  'salida-srv': { emblem: 'exit' },
  'hospital-srv': { emblem: 'tent' },
};

/** Line drawing of each emblem, inside x -15..15 and y -37..-6 of the server outline. */
const EMBLEMS = {
  dock: 'M0 -37L7 -25V-13H-7V-25ZM-7 -20L-12 -13H-7M7 -20L12 -13H7M-3 -9V-7M3 -9V-7',
  habitat: 'M-13 -22L0 -35L13 -22M-9 -25V-8H9V-25M-3 -8V-16H3V-8',
  lab: 'M-5 -36H5M-3 -36V-25L-11 -8H11L3 -25V-36M-7 -16H7',
  gear: 'M7 -22A7 7 0 1 1 -7 -22A7 7 0 1 1 7 -22M0 -35V-30M0 -14V-9M-13 -22H-8M8 -22H13M-9 -31L-6 -28M9 -31L6 -28M-9 -13L-6 -16M9 -13L6 -16',
  wrench: 'M-10 -8L4 -23A7.500 7.500 0 0 1 13 -33L7 -28L9 -24L14 -26A7.500 7.500 0 0 1 7 -19L-7 -6Z',
  radar: 'M13 -21A13 13 0 1 1 -13 -21A13 13 0 1 1 13 -21M6 -21A6 6 0 1 1 -6 -21A6 6 0 1 1 6 -21M0 -21L9 -30',
  camera: 'M-14 -31H-6L-3 -36H5L8 -31H14V-10H-14ZM6 -20A6 6 0 1 1 -6 -20A6 6 0 1 1 6 -20',
  antenna: 'M-12 -32Q-10 -13 9 -14ZM-2 -23L9 -34M-4 -16L-9 -7H3',
  beacon: 'M-6 -7L-3 -24H3L6 -7ZM-3 -28H3M-8 -27L-14 -31M8 -27L14 -31M0 -32V-37',
  cross: 'M-4 -35H4V-25H14V-17H4V-7H-4V-17H-14V-25H-4Z',
  crystal: 'M0 -36L10 -24L0 -7L-10 -24ZM-10 -24H10M0 -36L-4 -24L0 -7L4 -24Z',
  drill: 'M-8 -36H8V-27H-8ZM-6 -27L0 -6L6 -27M-5 -21L4 -19M-3 -15L2 -13',
  plant: 'M0 -7V-24M0 -19Q-13 -19 -13 -30Q0 -30 0 -19M0 -24Q1 -36 13 -36Q13 -24 0 -24',
  bolt: 'M4 -36L-10 -20H-1L-4 -7L10 -24H1Z',
  thermometer: 'M-4 -33A4 4 0 0 1 4 -33V-19A7 7 0 1 1 -4 -19ZM0 -28V-12M8 -33H13M8 -27H13M8 -21H13',
  can: 'M-9 -32Q0 -37 9 -32V-11Q0 -6 -9 -11ZM-9 -32Q0 -27 9 -32M-9 -25Q0 -20 9 -25M-9 -18Q0 -13 9 -18',
  shield: 'M0 -37L12 -32V-21Q12 -11 0 -6Q-12 -11 -12 -21V-32ZM-4 -14V-24H4V-14',
  drop: 'M0 -37Q11 -24 11 -17A11 11 0 0 1 -11 -17Q-11 -24 0 -37ZM-6 -17A6 6 0 0 0 0 -11',
  wind: 'M-14 -27H4A5 5 0 1 0 -1 -32M-14 -20H9A5 5 0 1 1 4 -15M-14 -13H-4A4 4 0 1 1 -8 -9',
  radio: 'M-13 -24H13V-8H-13ZM-8 -24L7 -37M-2 -16A4 4 0 1 1 -10 -16A4 4 0 1 1 -2 -16M3 -19H9M3 -13H9',
  exit: 'M1 -35H-12V-8H1M-5 -21.500H13M7 -28L13 -21.500L7 -15',
  tent: 'M0 -36L12 -25L15 -8H-15L-12 -25ZM0 -25V-13M-6 -19H6',
  door: 'M-12 -36H12V-8H-12ZM0 -36V-8M-5 -23V-20M5 -23V-20',
};

/**
 * Creates an SVG path.
 * @param {string} d - Path data.
 * @param {string} className - CSS class.
 * @returns {SVGElement} The new element.
 */
function path(d, className) {
  const node = document.createElementNS(SVG_NS, 'path');
  node.setAttribute('d', d);
  node.setAttribute('class', className);
  return node;
}

/**
 * Tells the outline of a machine. A server that forwards packets keeps its own.
 * @param {{name: string, forward: boolean}} host - Host as defined in the level.
 * @returns {Shape} Outline to draw.
 */
export function shapeOf(host) {
  const machine = MACHINES[host.name];
  if (machine !== undefined) {
    return machine.shape || 'server';
  }
  return host.forward ? 'router' : 'server';
}

/**
 * Tells how much room an outline takes around its centre.
 * @param {Shape} shape - Outline.
 * @returns {number[]} Half width and half height.
 */
export function halfSize(shape) {
  return HALF_SIZES[shape];
}

/**
 * Draws a machine centred at (0, 0).
 * @param {{name: string, forward: boolean}} host - Host as defined in the level.
 * @returns {SVGElement} Group with the figure.
 */
export function drawFigure(host) {
  const shape = shapeOf(host);
  const group = document.createElementNS(SVG_NS, 'g');
  group.setAttribute('class', 'figure');
  const [halfWidth, halfHeight] = HALF_SIZES[shape];
  // Corner brackets around the machine the console is on (the style hides the others).
  const x = halfWidth + 7;
  const y = halfHeight + 6;
  const arm = 9;
  group.append(path(
    `M${-x} ${-y + arm}V${-y}H${-x + arm}M${x - arm} ${-y}H${x}V${-y + arm}M${x} ${y - arm}V${y}H${x - arm}M${-x + arm} ${y}H${-x}V${y - arm}`,
    'figure-focus',
  ));
  if (shape === 'terminal') {
    group.append(
      path('M-36 -31H28L36 -23V9H-28L-36 1Z', 'figure-body'),
      path('M-29 -24H25L29 -20V2H-25L-29 -2Z', 'figure-screen'),
      path('M-19 -17L-11 -10L-19 -3M-6 -2H6', 'figure-mark'),
      path('M-7 9L-10 17H10L7 9Z', 'figure-body'),
      path('M-31 17H31L37 31H-37Z', 'figure-body'),
      path('M-27 22H27M-30 27H30', 'figure-keys'),
    );
  } else if (shape === 'router') {
    group.append(
      path('M-25 -8L-31 -31M25 -8L31 -31', 'figure-antennas'),
      path('M-42 -8H34L42 0V30H-34L-42 22Z', 'figure-body'),
      path('M-29 6H-25M-15 6H-11M-1 6H3M13 6H17', 'figure-lights figure-traffic'),
      path('M-29 19H29', 'figure-detail'),
    );
  } else if (shape === 'corporate') {
    group.append(
      path('M0 36L-26 2V-34L-12 -22H12L26 -34V2Z', 'figure-body'),
      path('M-15 -4L0 -13L15 -4L0 5Z', 'figure-eye'),
      path('M0 -11V3', 'figure-pupil'),
    );
  } else {
    // Drawn a little larger than it is shown, to keep the numbers of the emblems round.
    const rack = document.createElementNS(SVG_NS, 'g');
    rack.setAttribute('transform', 'scale(0.86)');
    rack.append(
      // Arrows of a machine that is not a router but forwards packets (the style shows them only then).
      path('M-26 -6H-34V-13L-46 0L-34 13V6H-26ZM26 -6H34V-13L46 0L34 13V6H26Z', 'figure-body figure-wings'),
      path('M-26 -43H17L26 -34V43H-26Z', 'figure-body'),
      path('M-19 4H19V12H-19ZM-19 17H19V25H-19ZM-19 30H19V38H-19Z', 'figure-detail'),
      path('M-15 8H3M-15 21H3M-15 34H3', 'figure-detail'),
      path('M9 8H11M14 8H16M9 21H11M14 21H16M9 34H11', 'figure-lights'),
      path((EMBLEMS[(MACHINES[host.name] || {}).emblem]) || 'M-14 -34H11L14 -31V-9H-14ZM-9 -27H5M-9 -21H9M-9 -15H2', 'figure-mark'),
    );
    group.append(rack);
  }
  return group;
}
