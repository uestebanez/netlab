/**
 * Sound effects, made on the spot with the Web Audio API: there are no audio files. They start switched on;
 * the choice is remembered. A browser without audio just stays silent.
 * @module sounds
 */

const SOUND_KEY = 'netlab.sound.v1';
const VOLUME = 0.3;
/** How long the reverberation of the sonar takes to die out. */
const WATER_SECONDS = 3.5;

/**
 * Name of an effect: a ping or ip route get leaves (sonar), its reply comes back (echo), a packet is lost, a level is solved.
 * @typedef {'sent'|'returned'|'lost'|'solved'} SoundName
 */

let enabled = loadEnabled();
/** Audio context and its outputs; created with the first sound, because browsers ask for a user action first. */
let audio = null;

/**
 * Reads the stored choice.
 * @returns {boolean} False only when the player switched the sound off.
 */
function loadEnabled() {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * Builds the response of a large body of water: noise that fades slowly and gets duller as it does.
 * @param {AudioContext} context - Audio context.
 * @returns {AudioBuffer} Impulse response for the reverberation.
 */
function buildWater(context) {
  const rate = context.sampleRate;
  const length = Math.round(rate * WATER_SECONDS);
  const buffer = context.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel += 1) {
    const samples = buffer.getChannelData(channel);
    let smooth = 0;
    for (let i = 0; i < length; i += 1) {
      const progress = i / length;
      // The smoothing grows with time: far echoes lose their high tones first.
      const openness = 0.35 * (1 - progress) + 0.03;
      smooth += (Math.random() * 2 - 1 - smooth) * openness;
      samples[i] = smooth * (1 - progress) ** 2.5;
    }
  }
  return buffer;
}

/**
 * Creates the audio context, with a master volume and the reverberation of the sonar.
 * @returns {{context: AudioContext, master: GainNode, water: ConvolverNode}} The outputs.
 */
function openAudio() {
  const context = new AudioContext();
  const master = context.createGain();
  master.connect(context.destination);
  const water = context.createConvolver();
  water.buffer = buildWater(context);
  water.connect(master);
  return { context, master, water };
}

/**
 * Plays one note: it starts at once, may hold and fades away.
 * @param {{from: number, to?: number, length: number, hold?: number, volume: number, delay?: number, type?: OscillatorType,
 *   water?: number}} note - Start and end pitch in Hz; length, hold at full volume and delay in seconds; volume (0 to 1), wave
 *   shape and how much goes to the reverberation.
 * @returns {void}
 */
function playNote({ from, to = from, length, hold = 0, volume, delay = 0, type = 'sine', water = 0 }) {
  const { context, master } = audio;
  const start = context.currentTime + delay;
  const end = start + length;
  const wave = context.createOscillator();
  wave.type = type;
  wave.frequency.setValueAtTime(from, start);
  wave.frequency.exponentialRampToValueAtTime(to, end);
  const envelope = context.createGain();
  envelope.gain.setValueAtTime(0.0001, start);
  envelope.gain.exponentialRampToValueAtTime(volume, start + 0.015);
  envelope.gain.setValueAtTime(volume, start + 0.015 + hold);
  envelope.gain.exponentialRampToValueAtTime(0.0001, end);
  wave.connect(envelope).connect(master);
  if (water > 0) {
    const send = context.createGain();
    send.gain.value = water;
    envelope.connect(send).connect(audio.water);
  }
  wave.start(start);
  wave.stop(end);
}

/** What each effect plays. */
const EFFECTS = {
  sent() {
    // Two tones a few hertz apart: they beat against each other, which gives the ping its metallic shimmer.
    playNote({ from: 742, to: 730, length: 1.3, hold: 0.12, volume: 0.45, water: 3 });
    playNote({ from: 747, to: 733, length: 1.3, hold: 0.12, volume: 0.35, water: 3 });
    playNote({ from: 1484, to: 1460, length: 0.35, volume: 0.08, water: 2 });
  },
  returned() {
    // The same ping from far away: almost only its reverberation.
    playNote({ from: 738, to: 728, length: 0.7, hold: 0.06, volume: 0.1, water: 4.5 });
    playNote({ from: 742, to: 731, length: 0.7, hold: 0.06, volume: 0.08, water: 4.5 });
  },
  lost() {
    playNote({ from: 170, to: 70, length: 0.55, volume: 0.9, type: 'triangle' });
  },
  solved() {
    playNote({ from: 660, length: 0.35, volume: 0.4, type: 'triangle' });
    playNote({ from: 880, length: 0.35, volume: 0.4, type: 'triangle', delay: 0.13 });
    playNote({ from: 1320, length: 0.9, volume: 0.4, type: 'triangle', delay: 0.26, water: 0.6 });
  },
};

/**
 * Tells whether the sound is on.
 * @returns {boolean} True when the effects are heard.
 */
export function isSoundOn() {
  return enabled;
}

/**
 * Switches the sound on or off and remembers it. Switching it off also cuts what is playing.
 * @param {boolean} on - Whether the effects must be heard.
 * @returns {void}
 */
export function setSoundOn(on) {
  enabled = on;
  try {
    localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
  } catch {
    // Without storage the choice lasts until the page is closed.
  }
  if (audio !== null) {
    audio.master.gain.value = on ? VOLUME : 0;
  }
}

/**
 * Plays an effect, if the sound is on.
 * @param {SoundName} name - Effect to play.
 * @returns {void}
 */
export function playSound(name) {
  if (!enabled) {
    return;
  }
  try {
    if (audio === null) {
      audio = openAudio();
      audio.master.gain.value = VOLUME;
    }
    if (audio.context.state === 'suspended') {
      audio.context.resume().catch(() => {});
    }
    EFFECTS[name]();
  } catch {
    // The game works the same without sound.
  }
}
