/**
 * Network diagram on phones: folds the panel, crops the empty margins of the drawing so it fits
 * whole in the width, and enlarges it to be read by moving it around. It only changes how the
 * drawing is seen; ui/topology.js draws it.
 * @module ui/drawing-view
 */

import { t } from '../i18n.js';

/** Free space left around the cropped drawing, in drawing units. The marks of lost packets use it. */
const MARGIN = 10;
/** Screen pixels per drawing unit when enlarged. */
const ENLARGED_SCALE = 1.05;

/**
 * Creates the phone controls of the diagram inside its panel.
 * @param {HTMLElement} panel - Panel that holds the diagram and receives the buttons.
 * @param {HTMLElement} drawing - Element inside the panel where ui/topology.js puts the SVG.
 * @returns {{setCompact: function(boolean): void, refit: function(): void, relabel: function(): void}} View controller.
 */
export function createDrawingView(panel, drawing) {
  let compact = false;
  let folded = false;
  let enlarged = false;
  /** Size of the whole drawing as ui/topology.js wrote it, put back when the compact view ends. */
  let fullViewBox = null;
  /** Where the mouse grabbed the enlarged drawing and its scroll position then (null when it is not held). */
  let drag = null;

  drawing.classList.add('topo-drawing');
  const foldButton = createButton('topo-fold', () => {
    folded = !folded;
    update();
  });
  const zoomButton = createButton('topo-zoom', () => {
    enlarged = !enlarged;
    update();
    if (enlarged) {
      showConsoleHost();
    }
  });
  panel.prepend(foldButton, zoomButton);

  // A finger already moves the enlarged drawing; this does the same for a mouse.
  drawing.addEventListener('pointerdown', (event) => {
    if (compact && enlarged && event.pointerType === 'mouse') {
      drag = { x: event.clientX, y: event.clientY, left: drawing.scrollLeft, top: drawing.scrollTop };
      drawing.setPointerCapture(event.pointerId);
    }
  });
  drawing.addEventListener('pointermove', (event) => {
    if (drag !== null) {
      drawing.scrollTo(drag.left + drag.x - event.clientX, drag.top + drag.y - event.clientY);
    }
  });
  drawing.addEventListener('lostpointercapture', () => {
    drag = null;
  });

  /**
   * Creates a button that does not take the focus when pressed.
   * @param {string} className - CSS class.
   * @param {function(): void} onClick - Click handler.
   * @returns {HTMLButtonElement} The button, still without text.
   */
  function createButton(className, onClick) {
    const node = document.createElement('button');
    node.type = 'button';
    node.className = className;
    node.addEventListener('mousedown', (event) => event.preventDefault());
    node.addEventListener('click', onClick);
    return node;
  }

  /**
   * Finds the part of the drawing that has something in it, without the marks of the packets.
   * @param {SVGSVGElement} svg - The drawing.
   * @returns {{x: number, y: number, width: number, height: number}} Box in drawing units, with its margin.
   */
  function contentBox(svg) {
    const boxes = [...svg.querySelectorAll(':scope > g:not(.layer-overlay)')]
      .map((layer) => layer.getBBox())
      .filter((box) => box.width > 0 || box.height > 0);
    const left = Math.min(...boxes.map((box) => box.x)) - MARGIN;
    const top = Math.min(...boxes.map((box) => box.y)) - MARGIN;
    const right = Math.max(...boxes.map((box) => box.x + box.width)) + MARGIN;
    const bottom = Math.max(...boxes.map((box) => box.y + box.height)) + MARGIN;
    return { x: left, y: top, width: right - left, height: bottom - top };
  }

  /**
   * Moves under the cable each address that would be written over another one. Only the fitted view
   * needs it: its addresses are larger than the drawing was made for.
   * @param {SVGSVGElement} svg - The drawing.
   * @returns {void}
   */
  function separateAddresses(svg) {
    const labels = [...svg.querySelectorAll('.link-ip')];
    labels.forEach((label) => label.classList.remove('lowered'));
    if (!compact || folded || enlarged) {
      return;
    }
    const kept = [];
    for (const label of labels) {
      const box = label.getBBox();
      const collides = kept.some((other) => box.x < other.x + other.width && other.x < box.x + box.width
        && box.y < other.y + other.height && other.y < box.y + box.height);
      if (collides) {
        label.classList.add('lowered');
      } else {
        kept.push(box);
      }
    }
  }

  /**
   * Scrolls the enlarged drawing to the machine the terminal is on.
   * @returns {void}
   */
  function showConsoleHost() {
    const host = drawing.querySelector('.console-host');
    if (host !== null) {
      const box = host.getBoundingClientRect();
      const frame = drawing.getBoundingClientRect();
      drawing.scrollBy(box.left + box.width / 2 - frame.left - frame.width / 2, box.top + box.height / 2 - frame.top - frame.height / 2);
    }
  }

  /**
   * Applies the current state to the panel and to the drawing.
   * @returns {void}
   */
  function update() {
    const svg = drawing.querySelector('svg');
    panel.classList.toggle('folded', compact && folded);
    panel.classList.toggle('enlarged', compact && enlarged);
    zoomButton.hidden = folded;
    relabel();
    if (svg === null) {
      return;
    }
    fullViewBox ??= svg.getAttribute('viewBox');
    svg.removeAttribute('style');
    separateAddresses(svg);
    if (!compact) {
      svg.setAttribute('viewBox', fullViewBox);
    } else if (!folded) {
      // A folded panel has no size to measure: it is cropped when it unfolds.
      const box = contentBox(svg);
      svg.setAttribute('viewBox', `${box.x} ${box.y} ${box.width} ${box.height}`);
      if (enlarged) {
        svg.style.width = `${box.width * ENLARGED_SCALE}px`;
        svg.style.height = `${box.height * ENLARGED_SCALE}px`;
      } else {
        svg.style.aspectRatio = `${box.width} / ${box.height}`;
      }
    }
  }

  /**
   * Writes the labels of the buttons in the current language.
   * @returns {void}
   */
  function relabel() {
    foldButton.textContent = `${folded ? '▸' : '▾'} ${t('pane.topology')}`;
    foldButton.setAttribute('aria-expanded', String(!folded));
    zoomButton.textContent = t(enlarged ? 'topology.fit' : 'topology.enlarge');
  }

  return {
    /**
     * Turns the phone view on or off. Call it again after every new drawing.
     * @param {boolean} value - True on phones.
     * @returns {void}
     */
    setCompact(value) {
      compact = value;
      enlarged = false;
      update();
    },

    /**
     * Crops the drawing again, keeping it enlarged or not. Call it when machines appear or disappear.
     * @returns {void}
     */
    refit: update,
    relabel,
  };
}
