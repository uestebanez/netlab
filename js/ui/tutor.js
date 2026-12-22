/**
 * Tutor panel: paged intro cards, the goal checklist, hint, outro card, the action
 * and the action buttons. Level texts come from the level file (with its translation applied by
 * the caller), the rest from i18n. Level navigation lives in the top-bar tabs (see main.js), not here.
 * @module ui/tutor
 */

import { t } from '../i18n.js';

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
 * @returns {{setLevel: function(Object, boolean): void, setSkipTab: function((string|null)): void, setGoals: function(boolean[]): void, setStatus: function(Object): void, showOutro: function(OutroData): void, relabel: function(Object, Object): void}} Tutor controller.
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
  /** Pending task of the story: stuck while the goals are not met, done as soon as they are. */
  const task = el('div', 'tutor-task');
  task.setAttribute('role', 'status');
  const body = el('div', 'tutor-body');
  const actions = el('div', 'tutor-actions');
  root.append(head, task, body, actions);

  const hintButton = button('', 'btn', () => {
    hintVisible = !hintVisible;
    if (view !== 'goal') {
      view = 'goal';
    }
    render();
    handlers.onAfterAction();
  });
  const undoButton = button('', 'btn', () => run(handlers.onUndo));
  const resetButton = button('', 'btn', () => run(handlers.onReset));
  const goalButton = button('', 'btn', () => {
    view = 'goal';
    render();
    handlers.onAfterAction();
  });
  const introButton = button('', 'btn', () => {
    view = 'intro';
    page = 0;
    render();
    handlers.onAfterAction();
  });
  actions.append(hintButton, undoButton, resetButton, goalButton, introButton);

  /**
   * Writes the labels of the action buttons in the current language.
   * @returns {void}
   */
  function labelActions() {
    hintButton.textContent = t('tutor.hint');
    undoButton.textContent = t('tutor.undo');
    resetButton.textContent = t('tutor.reset');
    goalButton.textContent = t('tutor.goal');
    introButton.textContent = t('tutor.intro');
  }
  labelActions();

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
    renderTask();
  }

  /**
   * Redraws the pending task strip (hidden in levels without one).
   * @returns {void}
   */
  function renderTask() {
    const data = level === null ? undefined : level.task;
    const done = goalStates.length > 0 && goalStates.every(Boolean);
    task.hidden = data === undefined;
    task.classList.toggle('done', done);
    task.textContent = '';
    if (data !== undefined) {
      task.append(el('span', 'tutor-task-text', done ? data.done[0] : `${data.text}…`));
      task.append(el('span', 'tutor-task-state', done ? '✓' : data.waiting));
    }
  }

  /**
   * Builds the short progress line shown in the head, e.g. "Goal 1 of 2 ✓".
   * Constraint goals ("Without breaking this") are left out: they hold from the start.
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
    return `${t('tutor.progress', { met, total })}${total > 0 && met === total ? ' ✓' : ''}`;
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
      pager.append(button(t('tutor.skipTo', { tab: skipTab }), 'btn', () => run(handlers.onSkipGroup)));
    }
    if (page > 0) {
      pager.append(button(t('tutor.previous'), 'btn', () => {
        page -= 1;
        render();
        handlers.onAfterAction();
      }));
    }
    const isLast = page === cards.length - 1;
    pager.append(button(t(isLast ? 'tutor.play' : 'tutor.next'), 'btn btn-primary', () => {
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
    box.append(el('h3', 'card-title', t('tutor.goal')));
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
      box.append(el('h4', 'goal-subtitle', t('tutor.constraints')));
      box.append(constraints);
    }
    if (hintVisible) {
      const hint = el('div', 'hint');
      hint.append(el('strong', undefined, t('tutor.hintPrefix')));
      hint.append(document.createTextNode(level.hint));
      box.append(hint);
    }
    box.append(el('p', 'card-note', t('tutor.note')));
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
    box.append(el('h3', 'card-title', t(training ? 'tutor.stepDone' : 'tutor.challengeDone')));
    if (level.task) {
      // What the player wanted to do happens now, line by line (the CSS staggers them).
      const result = el('ul', 'task-result');
      level.task.done.forEach((line, i) => {
        const item = el('li', undefined, line);
        item.style.setProperty('--step', String(i));
        result.append(item);
      });
      box.append(result);
    }
    const text = el('div', 'card-body');
    text.innerHTML = level.outro;
    if (!level.task) {
      box.append(text);
    }
    if (level.log) {
      const log = el('div', 'card-log');
      const logTitle = el('h4', 'card-log-title', level.logTitle ?? t('tutor.log'));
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
    if (level.task) {
      // With a task, the story comes first and the lesson closes the card.
      box.append(text);
    }
    // A completed group may end on a level that is not its last one, so "go to the next group"
    // must jump to that group rather than to the next level in index order.
    const nextOpen = outro.groupComplete ? outro.nextGroupState === 'open' : outro.hasNext;
    if (outro.groupComplete) {
      box.append(el('p', 'card-stats', training ? t('tutor.trainingDone') : t('tutor.groupDone', { tab: outro.groupTab })));
      if (outro.nextGroupState === 'soon') {
        box.append(el('p', 'card-note', t('tutor.nextGroupSoon')));
      }
    }
    const pager = el('div', 'card-pager');
    pager.append(button(t('tutor.keepTrying'), 'btn', () => {
      view = 'goal';
      render();
      handlers.onAfterAction();
    }));
    if (nextOpen) {
      const nextLabel = t(training ? 'tutor.nextStep' : 'tutor.nextChallenge');
      const label = outro.groupComplete ? t('tutor.skipTo', { tab: outro.nextGroupTab }) : nextLabel;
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
     * @param {string|null} tab - Tab label of the group the button leads to (e.g. "Level 1"), or null to hide the button.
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

    /**
     * Rewrites the panel in the current language, keeping the card on screen (intro page, goal with or
     * without the hint, or outro) and its scroll position.
     * @param {import('../engine/network.js').Level|null} newLevel - The same level with its texts in the
     *   current language, or null when no level is loaded.
     * @param {{skipTab: (string|null), groupTab: string, nextGroupTab: (string|null)}} tabs - Translated tab
     *   labels: target of the skip button, group of the level and group after it.
     * @returns {void}
     */
    relabel(newLevel, tabs) {
      level = newLevel;
      skipTab = tabs.skipTab;
      outro = { ...outro, groupTab: tabs.groupTab, nextGroupTab: tabs.nextGroupTab };
      labelActions();
      const scroll = body.scrollTop;
      render();
      body.scrollTop = scroll;
    },
  };
}
