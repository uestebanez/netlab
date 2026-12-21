/**
 * Tutor panel: paged intro cards, the goal checklist, hint, outro card, the action
 * and the action buttons. All texts come from the level file (Spanish). Level navigation lives
 * in the top-bar tabs (see main.js), not here.
 * @module ui/tutor
 */

/**
 * Callbacks the tutor uses to talk to the rest of the app.
 * @typedef {Object} TutorHandlers
 * @property {function(): void} onUndo - Undo the last state-changing command.
 * @property {function(): void} onReset - Restart the level.
 * @property {function(): void} onNext - Start the next level (or the first level of the next group).
 * @property {function(): void} onSkipGroup - Start the first level of the next group (used to skip optional levels).
 * @property {function(): void} onAfterAction - Called after any tutor action, so the app can refocus the console.
 */

/**
 * What the victory card needs to know about the solved level.
 * @typedef {Object} OutroData
 * @property {boolean} hasNext - True when a playable next level exists.
 * @property {boolean} groupComplete - True when this solve finished the last unsolved level of its group.
 * @property {string} groupTab - Tab label of the group of the solved level.
 * @property {string|null} nextGroupTab - Tab label of the next group, or null when there is none.
 * @property {import('../game.js').GroupState|null} nextGroupState - State of the next group, or null when there is none.
 */

/**
 * Creates an element with a class and optional text.
 * @param {string} tag - Element name.
 * @param {string} [className] - CSS class.
 * @param {string} [text] - Text content.
 * @returns {HTMLElement} The element.
 */
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) {
    node.className = className;
  }
  if (text !== undefined) {
    node.textContent = text;
  }
  return node;
}

/**
 * Creates a button that does not steal the keyboard focus from the console when clicked.
 * @param {string} label - Button text.
 * @param {string} className - CSS class.
 * @param {function(): void} onClick - Click handler.
 * @returns {HTMLButtonElement} The button.
 */
function button(label, className, onClick) {
  const node = document.createElement('button');
  node.type = 'button';
  node.className = className;
  node.textContent = label;
  node.addEventListener('mousedown', (event) => event.preventDefault());
  node.addEventListener('click', onClick);
  return node;
}

/**
 * Creates the tutor panel inside a container.
 * @param {HTMLElement} root - Container element.
 * @param {TutorHandlers} handlers - Callbacks into the app.
 * @returns {{setLevel: function(Object, boolean): void, setSkipTab: function((string|null)): void, setGoals: function(boolean[]): void, setStatus: function(Object): void, showOutro: function(OutroData): void}} Tutor controller.
 */
export function createTutor(root, handlers) {
  let level = null;
  let view = 'intro';
  let page = 0;
  let hintVisible = false;
  let goalStates = [];
  let status = { canUndo: false };
  /** @type {OutroData} */
  let outro = { hasNext: false, groupComplete: false, groupTab: '', nextGroupTab: null, nextGroupState: null };
  /** Tab label of the group the "skip" button of optional levels leads to (null hides the button). */
  let skipTab = null;

  /** Narrow screens (phones): the panel can fold down to its head line. Same breakpoint as the CSS. */
  const narrowScreen = window.matchMedia('(max-width: 800px)');
  let collapsed = false;

  root.classList.add('tutor');
  root.textContent = '';
  const head = el('div', 'tutor-head');
  const toggle = el('span', 'tutor-toggle');
  toggle.setAttribute('aria-hidden', 'true');
  const title = el('h2', 'tutor-title');
  const meta = el('span', 'tutor-meta');
  head.append(toggle, title, meta);
  head.addEventListener('mousedown', (event) => event.preventDefault());
  head.addEventListener('click', () => {
    if (narrowScreen.matches) {
      setCollapsed(!collapsed);
      handlers.onAfterAction();
    }
  });
  const body = el('div', 'tutor-body');
  const actions = el('div', 'tutor-actions');
  root.append(head, body, actions);

  const undoButton = button('Deshacer', 'btn', () => run(handlers.onUndo));
  actions.append(
    button('Pista', 'btn', () => {
      hintVisible = !hintVisible;
      if (view !== 'goal') {
        view = 'goal';
      }
      render();
      handlers.onAfterAction();
    }),
    undoButton,
    button('Reiniciar', 'btn', () => run(handlers.onReset)),
    button('Objetivo', 'btn', () => {
      view = 'goal';
      render();
      handlers.onAfterAction();
    }),
    button('Introducción', 'btn', () => {
      view = 'intro';
      page = 0;
      render();
      handlers.onAfterAction();
    }),
  );

  /**
   * Runs a handler and then lets the app refocus the console.
   * @param {function(): void} fn - Handler to run.
   * @returns {void}
   */
  function run(fn) {
    fn();
    handlers.onAfterAction();
  }

  /**
   * Redraws the header (title) and the undo button state.
   * @returns {void}
   */
  function renderHead() {
    title.textContent = level ? level.title : '';
    meta.textContent = goalSummary();
    toggle.textContent = collapsed ? '▸' : '▾';
    head.setAttribute('aria-expanded', String(!collapsed));
    undoButton.disabled = !status.canUndo;
  }

  /**
   * Builds the short progress line shown in the head, e.g. "Objetivo 1 de 2 ✓".
   * Constraint goals ("Sin romper esto") are left out: they hold from the start.
   * @returns {string} Summary text (empty when no level is loaded).
   */
  function goalSummary() {
    if (level === null) {
      return '';
    }
    let total = 0;
    let met = 0;
    level.goals.forEach((goal, i) => {
      if (!goal.constraint) {
        total += 1;
        if (goalStates[i]) {
          met += 1;
        }
      }
    });
    return `Objetivo ${met} de ${total}${total > 0 && met === total ? ' ✓' : ''}`;
  }

  /**
   * Folds or unfolds the panel (only visible on narrow screens, where the CSS hides the body when folded).
   * @param {boolean} value - True to fold the panel down to its head line.
   * @returns {void}
   */
  function setCollapsed(value) {
    collapsed = value;
    root.classList.toggle('collapsed', collapsed);
    renderHead();
  }

  /**
   * Draws one intro card with its pager.
   * @returns {void}
   */
  function renderIntro() {
    const cards = level.intro;
    const card = cards[page];
    const box = el('div', 'card');
    box.append(el('h3', 'card-title', card.title));
    const text = el('div', 'card-body');
    text.innerHTML = card.body;
    box.append(text);

    const pager = el('div', 'card-pager');
    pager.append(el('span', 'card-count', `${page + 1} / ${cards.length}`));
    if (level.optional && skipTab !== null) {
      pager.append(button(`Ir al ${skipTab}`, 'btn', () => run(handlers.onSkipGroup)));
    }
    if (page > 0) {
      pager.append(button('Anterior', 'btn', () => {
        page -= 1;
        render();
        handlers.onAfterAction();
      }));
    }
    const isLast = page === cards.length - 1;
    pager.append(button(isLast ? '¡A jugar!' : 'Siguiente', 'btn btn-primary', () => {
      if (isLast) {
        view = 'goal';
      } else {
        page += 1;
      }
      render();
      handlers.onAfterAction();
    }));
    box.append(pager);
    body.append(box);
  }

  /**
   * Draws the goal checklist and, when requested, the hint.
   * @returns {void}
   */
  function renderGoal() {
    const box = el('div', 'card');
    box.append(el('h3', 'card-title', 'Objetivo'));
    const list = el('ul', 'goal-list');
    const constraints = el('ul', 'goal-list');
    level.goalText.forEach((text, i) => {
      const met = Boolean(goalStates[i]);
      if (level.goals[i] && level.goals[i].constraint) {
        const item = el('li', met ? 'goal constraint met' : 'goal constraint broken');
        item.append(el('span', 'goal-tick', met ? '✓' : '✗'), el('span', 'goal-text', text));
        constraints.append(item);
      } else {
        const item = el('li', met ? 'goal met' : 'goal');
        item.append(el('span', 'goal-tick', met ? '✓' : '○'), el('span', 'goal-text', text));
        list.append(item);
      }
    });
    box.append(list);
    if (constraints.children.length > 0) {
      box.append(el('h4', 'goal-subtitle', 'Sin romper esto'));
      box.append(constraints);
    }
    if (hintVisible) {
      const hint = el('div', 'hint');
      hint.append(el('strong', undefined, 'Pista: '));
      hint.append(document.createTextNode(level.hint));
      box.append(hint);
    }
    box.append(el('p', 'card-note', 'Escribe comandos en la consola; el objetivo se comprueba tras cada uno.'));
    body.append(box);
  }

  /**
   * Draws the victory card.
   * @returns {void}
   */
  function renderOutro() {
    // Training levels (the "Academia" group) are lessons, not challenges: plainer wording, no story.
    const training = Boolean(level.optional);
    const box = el('div', 'card card-win');
    box.append(el('h3', 'card-title', training ? 'Paso completado' : '¡Reto superado!'));
    const text = el('div', 'card-body');
    text.innerHTML = level.outro;
    box.append(text);
    if (level.log) {
      const log = el('div', 'card-log');
      const logTitle = el('h4', 'card-log-title', 'Registro recuperado');
      if (level.logSource) {
        // Host names keep their real (lower) case, unlike the upper-case title.
        logTitle.append(document.createTextNode(' · '), el('span', 'card-log-source', level.logSource));
      }
      log.append(logTitle);
      const entry = el('p', 'card-log-text');
      entry.innerHTML = level.log;
      log.append(entry);
      box.append(log);
    }
    // A completed group may end on a level that is not its last one, so "go to the next group"
    // must jump to that group rather than to the next level in index order.
    const nextOpen = outro.groupComplete ? outro.nextGroupState === 'open' : outro.hasNext;
    if (outro.groupComplete) {
      box.append(el('p', 'card-stats', training ? 'Entrenamiento completado.' : `¡Has completado ${outro.groupTab}!`));
      if (outro.nextGroupState === 'soon') {
        box.append(el('p', 'card-note', 'El siguiente nivel llegará pronto.'));
      }
    }
    const pager = el('div', 'card-pager');
    pager.append(button('Seguir probando', 'btn', () => {
      view = 'goal';
      render();
      handlers.onAfterAction();
    }));
    if (nextOpen) {
      const nextLabel = training ? 'Siguiente paso' : 'Siguiente reto';
      const label = outro.groupComplete ? `Ir al ${outro.nextGroupTab}` : nextLabel;
      const action = outro.groupComplete ? handlers.onSkipGroup : handlers.onNext;
      pager.append(button(label, 'btn btn-primary', () => run(action)));
    }
    box.append(pager);
    body.append(box);
  }

  /**
   * Redraws the panel according to the current view.
   * @returns {void}
   */
  function render() {
    renderHead();
    body.textContent = '';
    body.scrollTop = 0;
    if (level === null) {
      return;
    }
    if (view === 'intro') {
      renderIntro();
    } else if (view === 'outro') {
      renderOutro();
    } else {
      renderGoal();
    }
  }

  return {
    /**
     * Shows a level: resets the panel and opens the first intro card (or the goal when the intro is skipped).
     * @param {import('../engine/network.js').Level} newLevel - Level definition.
     * @param {boolean} showIntro - True to start with the intro cards, false to go straight to the goal.
     * @returns {void}
     */
    setLevel(newLevel, showIntro) {
      level = newLevel;
      view = showIntro ? 'intro' : 'goal';
      page = 0;
      hintVisible = false;
      goalStates = [];
      status = { canUndo: false };
      if (showIntro) {
        collapsed = false;
        root.classList.remove('collapsed');
      }
      render();
    },

    /**
     * Sets the label of the intro button that skips an optional group; it stays until changed.
     * @param {string|null} tab - Tab label of the group the button leads to (e.g. "Nivel 1"), or null to hide the button.
     * @returns {void}
     */
    setSkipTab(tab) {
      skipTab = tab;
    },

    /**
     * Updates the goal ticks.
     * @param {boolean[]} states - Whether each goal currently holds.
     * @returns {void}
     */
    setGoals(states) {
      goalStates = states;
      if (view === 'outro' && !states.every(Boolean)) {
        view = 'goal';
      }
      if (view === 'goal') {
        render();
      } else {
        renderHead();
      }
    },

    /**
     * Updates the undo button.
     * @param {{canUndo: boolean}} newStatus - Current status.
     * @returns {void}
     */
    setStatus(newStatus) {
      status = newStatus;
      renderHead();
    },

    /**
     * Shows the victory card.
     * @param {OutroData} data - Result of the level.
     * @returns {void}
     */
    showOutro(data) {
      outro = data;
      view = 'outro';
      collapsed = false;
      root.classList.remove('collapsed');
      render();
    },
  };
}
