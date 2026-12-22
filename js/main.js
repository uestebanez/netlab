/**
 * Bootstraps netlab: creates the game, the console, the topology and the tutor and wires them together.
 * @module main
 */

import { createGame } from './game.js';
import { createConsole } from './ui/console.js';
import { createTopology } from './ui/topology.js';
import { createTutor } from './ui/tutor.js';
import { showStory } from './ui/story.js';
import { showMap } from './ui/map.js';

const STORY_HIDDEN_KEY = 'netlab.storyHidden.v1';
/** Whether the story already opened by itself during this visit. */
let storyAutoShown = false;

const game = createGame();
let currentView = null;
/** Number of ssh animations still on their way; while any runs, the console highlight waits for it to arrive. */
let pendingHostMoves = 0;

/**
 * Returns the prompt of the host the console is on now ("root@A:~# ").
 * @returns {string} Prompt text.
 */
function getPrompt() {
  const name = currentView ? currentView.consoleHost : 'A';
  return `root@${name}:~# `;
}

/**
 * Runs a command typed in the console and applies its effects to the UI.
 * @param {string} line - Command line.
 * @returns {{output: string, clear: boolean}} What the console must print.
 */
function handleCommand(line) {
  const outcome = game.run(line);
  // A successful ssh: the packet travels to the new host first, then the console highlight moves there.
  const entering = outcome.effects.some((effect) => effect.type === 'session' && effect.action === 'push');
  let clear = false;
  for (const effect of outcome.effects) {
    if (effect.type === 'clear') {
      clear = true;
    } else if (effect.type === 'animate') {
      if (entering) {
        pendingHostMoves += 1;
        topology.animate(effect, { requestOnly: true }).then(() => {
          pendingHostMoves -= 1;
          topology.setConsoleHost(currentView.consoleHost);
        });
      } else {
        topology.animate(effect);
      }
    }
  }
  applyView(outcome.view);
  return { output: outcome.output, clear };
}

const topology = createTopology(document.getElementById('topology'));
const terminal = createConsole(document.getElementById('console'), { getPrompt, onCommand: handleCommand });

const tutor = createTutor(document.getElementById('tutor'), {
  onUndo() {
    applyView(game.undo());
  },
  onReset() {
    topology.clearAnimation();
    applyView(game.reset(), { resetTutor: true });
    terminal.reset(bannerFor(game.getView().level));
  },
  onNext() {
    const next = game.nextLevelId();
    if (next !== null) {
      startLevel(next);
    }
  },
  onSkipGroup() {
    const target = game.firstLevelOfNextGroup();
    if (target !== null) {
      startLevel(target);
    }
  },
  onAfterAction() {
    terminal.focus();
  },
});

/**
 * Builds the welcome line shown at the top of the console.
 * @param {import('./engine/network.js').Level} level - Current level.
 * @returns {string} Spanish note.
 */
function bannerFor(level) {
  return `netlab - consola de ${level.console}. Escribe "help" para ver los comandos disponibles.`;
}

/**
 * Pushes a game view to the tutor.
 * @param {import('./game.js').GameView} view - View returned by the game.
 * @param {{resetTutor?: boolean}} [options] - Set resetTutor to restart the tutor panel at the goal.
 * @returns {void}
 */
function applyView(view, options = {}) {
  currentView = view;
  if (pendingHostMoves === 0) {
    topology.setConsoleHost(view.consoleHost);
  }
  if (options.resetTutor) {
    tutor.setLevel(view.level, false);
  }
  tutor.setGoals(view.goalStates);
  tutor.setStatus({ canUndo: view.canUndo });
  if (view.justSolved && cachedIndex !== null) {
    tutor.showOutro(buildOutroData(cachedIndex, view));
    renderLocation(cachedIndex);
    renderTabs(cachedIndex);
  }
  terminal.refreshPrompt();
}

/**
 * Shows where the player is in the top bar: "Reto N de M" ("Paso N de M" in training levels), title and one clickable dot per level
 * of the group (the group itself is shown by the active tab).
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @returns {void}
 */
function renderLocation(index) {
  const box = document.getElementById('location');
  box.textContent = '';
  if (currentView === null) {
    return;
  }
  const levelId = currentView.level.id;
  const group = index.groups.find((g) => g.levels.some((l) => l.id === levelId));
  if (group === undefined) {
    return;
  }
  const position = group.levels.findIndex((l) => l.id === levelId);
  const solved = game.getProgress().solved;

  const unit = currentView.level.optional ? 'Paso' : 'Reto';
  const where = document.createElement('span');
  where.textContent = `${unit} ${position + 1} de ${group.levels.length}: ${currentView.level.title}`;
  const dots = document.createElement('span');
  dots.className = 'location-dots';
  group.levels.forEach((entry, i) => {
    const dot = document.createElement('button');
    dot.type = 'button';
    const classes = ['location-dot'];
    if (solved[entry.id] !== undefined) {
      classes.push('solved');
    }
    if (i === position) {
      classes.push('current');
    }
    const locked = !game.isLevelUnlocked(entry.id);
    if (locked) {
      classes.push('locked');
      dot.setAttribute('aria-disabled', 'true');
    }
    dot.className = classes.join(' ');
    dot.title = locked ? `Supera el ${unit.toLowerCase()} ${i} para desbloquearlo` : entry.title;
    dot.setAttribute('aria-label', locked ? `${unit} ${i + 1}: bloqueado` : `${unit} ${i + 1}: ${entry.title}`);
    dot.addEventListener('mousedown', (event) => event.preventDefault());
    dot.addEventListener('click', () => {
      if (i !== position && !locked) {
        startLevel(entry.id);
      }
    });
    dots.append(dot);
  });
  box.append(where, dots);
}

/**
 * Finds the position of the group that contains a level.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {string} levelId - Level id.
 * @returns {number} Position of the group in the index, or -1 when the level is not listed.
 */
function groupPositionOf(index, levelId) {
  return index.groups.findIndex((group) => group.levels.some((l) => l.id === levelId));
}

/**
 * Tells whether every level of a group is solved.
 * @param {{levels: {id: string}[]}} group - Group entry of the level index.
 * @returns {boolean} True when the group has levels and all of them are solved.
 */
function isGroupSolved(group) {
  const solved = game.getProgress().solved;
  return group.levels.length > 0 && group.levels.every((entry) => solved[entry.id] !== undefined);
}

/**
 * Label for the "skip" button of the intro of optional levels: the tab of the next group, if it is playable.
 * Must be called after the level has been loaded in the game.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {string} levelId - Id of the level being shown.
 * @returns {string|null} Tab label (e.g. "Nivel 1"), or null when there is nowhere to skip to.
 */
function skipTabFor(index, levelId) {
  const position = groupPositionOf(index, levelId);
  if (position < 0 || position + 1 >= index.groups.length || game.firstLevelOfNextGroup() === null) {
    return null;
  }
  return index.groups[position + 1].tab;
}

/**
 * Collects what the victory card needs: whether there is a next level and whether the group was just finished.
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @param {import('./game.js').GameView} view - View of the action that solved the level.
 * @returns {import('./ui/tutor.js').OutroData} Data for the tutor.
 */
function buildOutroData(index, view) {
  const position = groupPositionOf(index, view.level.id);
  const group = index.groups[position];
  const next = position >= 0 ? index.groups[position + 1] : undefined;
  return {
    hasNext: game.nextLevelId() !== null,
    groupComplete: view.firstSolve && group !== undefined && isGroupSolved(group),
    groupTab: group === undefined ? '' : group.tab,
    nextGroupTab: next === undefined ? null : next.tab,
    nextGroupState: next === undefined ? null : game.groupState(next.id),
  };
}

/**
 * Draws the level tabs in the top bar: the active group is highlighted, finished groups get a tick and
 * locked or not-yet-written groups are greyed out (and do nothing when clicked).
 * @param {import('./game.js').LevelIndex} index - Level index.
 * @returns {void}
 */
function renderTabs(index) {
  const nav = document.getElementById('tabs');
  nav.textContent = '';
  const activePosition = currentView === null ? -1 : groupPositionOf(index, currentView.level.id);
  index.groups.forEach((group, position) => {
    const state = game.groupState(group.id);
    const isActive = position === activePosition;
    const classes = ['tab'];
    const tab = document.createElement('button');
    tab.type = 'button';
    tab.addEventListener('mousedown', (event) => event.preventDefault());
    if (isActive) {
      classes.push('active');
      tab.setAttribute('aria-current', 'page');
    }
    if (state === 'open') {
      const done = isGroupSolved(group);
      if (done) {
        classes.push('done');
      }
      tab.textContent = done ? `✓ ${group.tab}` : group.tab;
      tab.title = group.title;
      tab.addEventListener('click', () => {
        const target = game.firstUnsolvedLevelOf(group.id);
        if (!isActive && target !== null) {
          startLevel(target);
        }
      });
    } else {
      classes.push('locked');
      tab.textContent = `🔒 ${group.tab}`;
      tab.setAttribute('aria-disabled', 'true');
      tab.title = state === 'soon' ? 'Próximamente' : `Supera el ${index.groups[position - 1].tab} para desbloquearlo`;
    }
    tab.className = classes.join(' ');
    nav.append(tab);
  });
}

let indexPromise = null;
/** @type {import('./game.js').LevelIndex|null} */
let cachedIndex = null;

/**
 * Loads the level index once and caches it.
 * @returns {Promise<import('./game.js').LevelIndex>} The index.
 */
function fetchIndexOnce() {
  if (indexPromise === null) {
    indexPromise = game.loadIndex().then((loaded) => {
      cachedIndex = loaded;
      return loaded;
    });
  }
  return indexPromise;
}

/**
 * Shows a fatal loading error in the tutor area.
 * @param {Error} error - What went wrong.
 * @returns {void}
 */
function showLoadError(error) {
  const box = document.getElementById('tutor');
  box.textContent = '';
  const message = document.createElement('p');
  message.className = 'load-error';
  message.textContent = `No se pudo cargar el juego (${error.message}). Abre la página desde un servidor local: ejecuta "uv run python -m http.server 8000" en la carpeta del proyecto y visita http://localhost:8000.`;
  box.append(message);
}

/**
 * Loads and starts a level.
 * @param {string} id - Level id.
 * @returns {Promise<void>} Resolves when the level is on screen.
 */
async function startLevel(id) {
  try {
    const index = await fetchIndexOnce();
    if (!game.isLevelUnlocked(id)) {
      // Levels are played in order: a locked level (e.g. the last one played, from older progress)
      // falls back to the first unsolved level of its group, or to the very first level.
      const group = index.groups.find((g) => g.levels.some((l) => l.id === id));
      const fallback = group !== undefined && game.groupState(group.id) === 'open' ? game.firstUnsolvedLevelOf(group.id) : null;
      id = fallback !== null ? fallback : index.groups[0].levels[0].id;
    }
    const view = await game.loadLevel(id);
    currentView = view;
    topology.render(view.level);
    terminal.reset(bannerFor(view.level));
    tutor.setSkipTab(skipTabFor(index, view.level.id));
    tutor.setLevel(view.level, true);
    applyView(view);
    renderLocation(index);
    renderTabs(index);
    document.title = `netlab - ${view.level.title}`;
    terminal.focus();
  } catch (error) {
    showLoadError(error);
    return;
  }
  // The story belongs to the challenges, not to the training: it opens on the first challenge level
  // reached in this visit, unless the player chose "No volver a mostrar".
  if (!currentView.level.optional && !storyAutoShown && !isStoryHidden()) {
    storyAutoShown = true;
    openStory();
  }
}

/**
 * Chooses the first level to show: the last one played, or the first of the index.
 * @returns {Promise<void>} Resolves when the level is on screen.
 */
async function boot() {
  try {
    const index = await fetchIndexOnce();
    const ids = index.groups.flatMap((group) => group.levels.map((l) => l.id));
    const last = game.lastLevelId();
    await startLevel(last !== null && ids.includes(last) ? last : ids[0]);
  } catch (error) {
    showLoadError(error);
  }
}

/**
 * Tells whether the player chose not to see the story at start-up.
 * @returns {boolean} True when "No volver a mostrar" was checked.
 */
function isStoryHidden() {
  try {
    return window.localStorage.getItem(STORY_HIDDEN_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Loads levels/story.json and shows the story overlay; saves the "No volver a mostrar" choice on close.
 * A missing or broken story file is ignored: the game works without it.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or the story could not be loaded).
 */
async function openStory() {
  let story;
  try {
    const response = await fetch('levels/story.json', { cache: 'no-cache' });
    if (!response.ok) {
      return;
    }
    story = await response.json();
  } catch {
    return;
  }
  showStory(story, {
    hidden: isStoryHidden(),
    onClose(hidden) {
      try {
        if (hidden) {
          window.localStorage.setItem(STORY_HIDDEN_KEY, '1');
        } else {
          window.localStorage.removeItem(STORY_HIDDEN_KEY);
        }
      } catch {
        // Storage blocked: the choice is simply not remembered.
      }
      terminal.focus();
    },
  });
}

/**
 * Opens the colony map of the current level group (or of the first group that has one, e.g. from the
 * training academy). Loads the map file and the group's level files, which hold the logs.
 * @returns {Promise<void>} Resolves once the overlay is on screen (or nothing could be loaded).
 */
async function openMap() {
  try {
    const index = await fetchIndexOnce();
    const levelId = currentView === null ? '' : currentView.level.id;
    const current = index.groups.find((g) => g.levels.some((l) => l.id === levelId));
    const group = current !== undefined && current.map ? current : index.groups.find((g) => g.map);
    if (group === undefined) {
      return;
    }
    const load = async (path) => {
      const response = await fetch(path, { cache: 'no-cache' });
      if (!response.ok) {
        throw new Error(`${path}: HTTP ${response.status}`);
      }
      return response.json();
    };
    const [map, ...levels] = await Promise.all([
      load(`levels/${group.map}.json`),
      ...group.levels.map((l) => load(`levels/${l.id}.json`)),
    ]);
    showMap({ map, levels, solved: game.getProgress().solved, onClose: () => terminal.focus() });
  } catch {
    // A missing map file only disables the map; the game itself keeps working.
  }
}

const mapButton = document.getElementById('map-button');
mapButton.addEventListener('mousedown', (event) => event.preventDefault());
mapButton.addEventListener('click', () => {
  openMap();
});

const storyButton = document.getElementById('story-button');
storyButton.addEventListener('mousedown', (event) => event.preventDefault());
storyButton.addEventListener('click', () => {
  openStory();
});

boot();
