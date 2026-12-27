/**
 * Tutor panel: paged intro cards, the goal checklist, hint, outro card, the action
 * and the action buttons. Level texts come from the level file (with its translation applied by
 * the caller), the rest from i18n. Level navigation lives in the top-bar tabs (see main.js), not here.
 * @module ui/tutor
 */

import { t } from '../i18n.js';
import { createLogHead } from './log.js';
import { createMaskLab } from './mask-lab.js';
import { showResult } from './result.js';

/**
 * Callbacks the tutor uses to talk to the rest of the app.
 * @typedef {Object} TutorHandlers
 * @property {function(): void} onUndo - Undo the last state-changing command.
 * @property {function(): void} onReset - Restart the level.
 * @property {function(): void} onNext - Start the next level (or the first level of the next group).
 * @property {function(): void} onSkipGroup - Start the first level of the next group (used to skip optional levels).
 * @property {function(): void} onEnding - Show the final transmission of the campaign.
 * @property {function(string, number): void} onOpenLesson - Open the Academia step a card links to; gets its level id and the page of that card.
 * @property {function(): void} onReturn - Go back from that step to the challenge the player came from.
 * @property {function(number): void} onTryMask - The player chose a mask in the mask control; gets its prefix length.
 * @property {function(): void} onAfterAction - Called after any tutor action, so the app can refocus the console.
 */

/**
 * What the victory card needs to know about the solved level.
 * @typedef {Object} OutroData
 * @property {boolean} hasNext - True when a playable next level exists.
 * @property {boolean} hasEnding - True when the solved level is the one that closes the campaign.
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
 * @returns {{setLevel: function(Object, boolean, number=): void, setSkipTab: function((string|null)): void, setReturnTitle: function((string|null)): void, setGoals: function(boolean[]): void, setStatus: function(Object): void, showOutro: function(OutroData): void, setPopup: function(boolean): void, openResult: function(): void, maskNetworks: function(): string[], relabel: function(Object, Object): void}} Tutor controller.
 */
export function createTutor(root, handlers) {
  let level = null;
  let view = 'intro';
  let page = 0;
  let hintVisible = false;
  let goalStates = [];
  let status = { canUndo: false };
  /** @type {OutroData} */
  let outro = { hasNext: false, hasEnding: false, groupComplete: false, groupTab: '', nextGroupTab: null, nextGroupState: null };
  /** True on phones: the victory card opens in its own window instead of taking the place of the goal. */
  let popup = false;
  /** True while the result of the solved level can be opened in that window. */
  let resultReady = false;
  /** Closes the result window (null when it is not open). */
  let closeWindow = null;
  /** Tab label of the group the "skip" button of optional levels leads to (null hides the button). */
  let skipTab = null;
  /** Title of the challenge the player left to read this step (null when they did not come from one). */
  let returnTitle = null;
  /** Step whose link was pressed and waits for a yes, because leaving loses changes (null when nothing waits). */
  let pendingLesson = null;
  /** Mask control of the level (null in levels without one). It is kept between redraws, so the slider stays where it was. */
  let maskLab = null;
  /** True while the player keeps the mask control unfolded in a challenge, where it is only an aid. */
  let maskAidOpen = false;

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
  goalButton.classList.add('tutor-goal-button');
  const returnButton = button('', 'btn btn-primary tutor-return', () => run(handlers.onReturn));
  actions.append(returnButton, hintButton, undoButton, resetButton, goalButton, introButton);

  /**
   * Writes the labels of the action buttons in the current language.
   * @returns {void}
   */
  function labelActions() {
    hintButton.textContent = t('tutor.hint');
    undoButton.textContent = t('tutor.undo');
    resetButton.textContent = t('tutor.reset');
    goalButton.textContent = t('tutor.goal');
    // The style shows the short name on phones, where all the buttons share one row.
    introButton.replaceChildren(el('span', 'label-full', t('tutor.intro')), el('span', 'label-short', t('tutor.introShort')));
    returnButton.hidden = returnTitle === null;
    returnButton.replaceChildren(
      el('span', 'label-full', returnTitle === null ? '' : t('tutor.returnTo', { title: returnTitle })),
      el('span', 'label-short', t('tutor.returnShort')),
    );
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
   * Makes the links of a card to an Academia step work. With changes made in an unsolved level it asks first,
   * because the level starts again on the way back.
   * @param {HTMLElement} text - Body of the card.
   * @returns {void}
   */
  function wireLessonLinks(text) {
    for (const link of text.querySelectorAll('.card-link')) {
      link.addEventListener('mousedown', (event) => event.preventDefault());
      link.addEventListener('click', () => {
        if (status.canUndo && !goalStates.every(Boolean)) {
          pendingLesson = link.dataset.level;
          render();
          body.querySelector('.card-warning').scrollIntoView({ block: 'nearest' });
        } else {
          handlers.onOpenLesson(link.dataset.level, page);
        }
        handlers.onAfterAction();
      });
    }
  }

  /**
   * Builds the question shown before leaving a level with changes.
   * @returns {HTMLElement} The question with its two buttons.
   */
  function createLeaveWarning() {
    const warning = el('div', 'card-warning');
    warning.setAttribute('role', 'alert');
    warning.append(el('p', undefined, t('tutor.leaveWarning')));
    const choices = el('div', 'card-pager');
    choices.append(
      button(t('tutor.leaveStay'), 'btn', () => {
        pendingLesson = null;
        render();
        handlers.onAfterAction();
      }),
      button(t('tutor.leaveGo'), 'btn', () => run(() => handlers.onOpenLesson(pendingLesson, page))),
    );
    warning.append(choices);
    return warning;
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
    wireLessonLinks(text);
    box.append(text);
    if (pendingLesson !== null) {
      box.append(createLeaveWarning());
    }

    const pager = el('div', 'card-pager');
    pager.append(el('span', 'card-count', `${page + 1} / ${cards.length}`));
    if (level.optional && skipTab !== null && returnTitle === null) {
      pager.append(button(t('tutor.skipTo', { tab: skipTab }), 'btn', () => run(handlers.onSkipGroup)));
    }
    if (page > 0) {
      pager.append(button(t('tutor.previous'), 'btn', () => {
        page -= 1;
        pendingLesson = null;
        render();
        handlers.onAfterAction();
      }));
    }
    const isLast = page === cards.length - 1;
    pager.append(button(t(isLast ? 'tutor.play' : 'tutor.next'), 'btn btn-primary', () => {
      pendingLesson = null;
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
   * Builds the foldable box with the mask control of a challenge. The control is in the page only while it is unfolded,
   * because the layout makes room for it (see .mask-lab in the styles).
   * @returns {HTMLElement} The box.
   */
  function createMaskAid() {
    const aid = el('details', 'mask-aid');
    aid.open = maskAidOpen;
    const summary = el('summary', undefined, t('mask.aid'));
    summary.addEventListener('mousedown', (event) => event.preventDefault());
    aid.append(summary);
    if (maskAidOpen) {
      aid.append(maskLab.root);
    }
    aid.addEventListener('toggle', () => {
      maskAidOpen = aid.open;
      if (aid.open) {
        aid.append(maskLab.root);
        aid.scrollIntoView({ block: 'nearest' });
      } else {
        maskLab.root.remove();
      }
    });
    return aid;
  }

  /**
   * Draws the goal checklist and, when requested, the hint.
   * @returns {void}
   */
  function renderGoal() {
    const box = el('div', 'card');
    box.append(el('h3', 'card-title', t('tutor.goal')));
    // Before the list, so it is in sight however long the list is.
    if (popup && resultReady) {
      box.append(button(t('tutor.seeResult'), 'btn btn-primary goal-result', openResult));
    }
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
    if (maskLab !== null && level.maskLab.verdict) {
      box.append(maskLab.root);
    } else {
      box.append(el('p', 'card-note', t('tutor.note')));
      if (maskLab !== null) {
        box.append(createMaskAid());
      }
    }
    body.append(box);
  }

  /**
   * Closes the result window, if it is open.
   * @returns {void}
   */
  function closeResult() {
    if (closeWindow !== null) {
      closeWindow();
      closeWindow = null;
    }
  }

  /**
   * Opens the victory card in its own window. Does nothing if there is no result to show or it is already open.
   * @returns {void}
   */
  function openResult() {
    if (popup && resultReady && closeWindow === null) {
      closeWindow = showResult(createOutroCard(), { label: t('tutor.result'), onEscape: closeResult });
    }
  }

  /**
   * Builds the victory card.
   * @returns {HTMLElement} The card, with its buttons.
   */
  function createOutroCard() {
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
      const source = level.hosts.find((host) => host.name === level.logSource);
      if (source !== undefined) {
        log.append(createLogHead(source));
      }
      log.append(el('p', 'card-log-title', level.logTitle ?? t('tutor.log')));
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
      closeResult();
      view = 'goal';
      render();
      handlers.onAfterAction();
    }));
    if (returnTitle !== null) {
      pager.append(button(t('tutor.returnTo', { title: returnTitle }), 'btn btn-primary', () => {
        closeResult();
        run(handlers.onReturn);
      }));
    } else if (outro.hasEnding) {
      pager.append(button(t('story.ending'), 'btn btn-primary', () => {
        closeResult();
        handlers.onEnding();
      }));
    } else if (nextOpen) {
      const nextLabel = t(training ? 'tutor.nextStep' : 'tutor.nextChallenge');
      const label = outro.groupComplete ? t('tutor.skipTo', { tab: outro.nextGroupTab }) : nextLabel;
      const action = outro.groupComplete ? handlers.onSkipGroup : handlers.onNext;
      pager.append(button(label, 'btn btn-primary', () => {
        closeResult();
        run(action);
      }));
    }
    box.append(pager);
    return box;
  }

  /**
   * Redraws the panel according to the current view.
   * @returns {void}
   */
  function render() {
    renderHead();
    // The phone layout depends on what is being read (see the style).
    root.dataset.view = view;
    body.textContent = '';
    body.scrollTop = 0;
    if (level === null) {
      return;
    }
    if (view === 'intro') {
      renderIntro();
    } else if (view === 'outro') {
      body.append(createOutroCard());
    } else {
      renderGoal();
    }
  }

  return {
    /**
     * Shows a level: resets the panel and opens the first intro card (or the goal when the intro is skipped).
     * @param {import('../engine/network.js').Level} newLevel - Level definition.
     * @param {boolean} showIntro - True to start with the intro cards, false to go straight to the goal.
     * @param {number} [startPage] - Intro card to open, from 0 (the first by default).
     * @returns {void}
     */
    setLevel(newLevel, showIntro, startPage = 0) {
      level = newLevel;
      view = showIntro ? 'intro' : 'goal';
      page = Math.min(startPage, newLevel.intro.length - 1);
      pendingLesson = null;
      hintVisible = false;
      goalStates = [];
      status = { canUndo: false };
      resultReady = false;
      maskAidOpen = false;
      // Only the Academia asks the player to choose a mask.
      maskLab = newLevel.maskLab === undefined
        ? null
        : createMaskLab(newLevel.maskLab, newLevel.maskLab.verdict ? { onTry: handlers.onTryMask } : {});
      closeResult();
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
     * Shows or hides the buttons that go back to the challenge the player came from; they stay until changed.
     * @param {string|null} newTitle - Title of that challenge, or null to hide them.
     * @returns {void}
     */
    setReturnTitle(newTitle) {
      returnTitle = newTitle;
      labelActions();
    },

    /**
     * Updates the goal ticks.
     * @param {boolean[]} states - Whether each goal currently holds.
     * @returns {void}
     */
    setGoals(states) {
      goalStates = states;
      if (!states.every(Boolean)) {
        resultReady = false;
      }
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
     * Chooses where the victory card is shown.
     * @param {boolean} value - True for a window of its own (phones), false for the tutor panel.
     * @returns {void}
     */
    setPopup(value) {
      popup = value;
      if (popup && view === 'outro') {
        view = 'goal';
      } else if (!popup) {
        closeResult();
      }
      render();
    },

    openResult,

    /**
     * Lists the networks the mask control has shown in this level, so that the keypad can offer them.
     * @returns {string[]} Network addresses without mask (none in levels without the control).
     */
    maskNetworks() {
      return maskLab === null ? [] : [...maskLab.networks];
    },

    /**
     * Shows the victory card. With the window, it only gets ready: openResult shows it, so the caller
     * can let the player see the answer of the command first.
     * @param {OutroData} data - Result of the level.
     * @returns {void}
     */
    showOutro(data) {
      outro = data;
      resultReady = true;
      if (popup) {
        view = 'goal';
        render();
        return;
      }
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
     * @param {{skipTab: (string|null), groupTab: string, nextGroupTab: (string|null), returnTitle: (string|null)}} tabs - Translated
     *   labels: target of the skip button, group of the level, group after it and challenge to go back to.
     * @returns {void}
     */
    relabel(newLevel, tabs) {
      level = newLevel;
      skipTab = tabs.skipTab;
      returnTitle = tabs.returnTitle;
      outro = { ...outro, groupTab: tabs.groupTab, nextGroupTab: tabs.nextGroupTab };
      labelActions();
      if (maskLab !== null) {
        maskLab.relabel();
      }
      const scroll = body.scrollTop;
      render();
      body.scrollTop = scroll;
    },
  };
}
