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
 * Name of an effect: a ping leaves (sonar), its reply comes back (echo), a packet is lost, a table
 * is read, a table is asked a question, a trace scans one more hop, its answer comes back, ssh calls a machine, gets in or fails, a level is solved.
 * @typedef {'sent'|'returned'|'lost'|'listed'|'queried'|'scanned'|'located'|'dialing'|'connected'|'refused'|'solved'} SoundName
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
 * Creates the audio context and its master volume.
 * @returns {{context: AudioContext, master: GainNode, waterBuffer: AudioBuffer}} The outputs.
 */
function openAudio() {
  const context = new AudioContext();
  const master = context.createGain();
  master.connect(context.destination);
  return { context, master, waterBuffer: buildWater(context) };
}

/**
 * Notes that share a reverberation and can be silenced together.
 * @typedef {{output: GainNode, water: ConvolverNode}} Channel
 */

/** Channel of the last packet sent (null until there is one). */
let signal = null;

/**
 * Opens a channel with its own reverberation.
 * @returns {Channel} The channel.
 */
function openChannel() {
  const output = audio.context.createGain();
  output.connect(audio.master);
  const water = audio.context.createConvolver();
  water.buffer = audio.waterBuffer;
  water.connect(output);
  return { output, water };
}

/**
 * Silences the sound of the last packet, reverberation included, with a fade too short to notice.
 * @returns {void}
 */
function cutSignal() {
  if (signal !== null) {
    signal.output.gain.setTargetAtTime(0, audio.context.currentTime, 0.04);
    signal = null;
  }
}

/**
 * Plays one note: it starts at once, may hold and fades away.
 * @param {{from: number, to?: number, length: number, hold?: number, volume: number, delay?: number, type?: OscillatorType,
 *   water?: number, channel?: Channel}} note - Start and end pitch in Hz; length, hold at full volume and delay in seconds;
 *   volume (0 to 1); wave shape; how much goes to the reverberation of the channel; and the channel (without one, the note
 *   goes straight to the master volume, with no reverberation).
 * @returns {void}
 */
function playNote({ from, to = from, length, hold = 0, volume, delay = 0, type = 'sine', water = 0, channel = null }) {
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
  wave.connect(envelope).connect(channel === null ? master : channel.output);
  if (channel !== null && water > 0) {
    const send = context.createGain();
    send.gain.value = water;
    envelope.connect(send).connect(channel.water);
  }
  wave.start(start);
  wave.stop(end);
}

/** What each effect plays. */
const EFFECTS = {
  sent() {
    cutSignal();
    signal = openChannel();
    // Two tones a few hertz apart: they beat against each other, which gives the ping its metallic shimmer.
    playNote({ from: 742, to: 730, length: 1.3, hold: 0.12, volume: 0.45, water: 3, channel: signal });
    playNote({ from: 747, to: 733, length: 1.3, hold: 0.12, volume: 0.35, water: 3, channel: signal });
    playNote({ from: 1484, to: 1460, length: 0.35, volume: 0.08, water: 2, channel: signal });
  },
  returned() {
    // The echo: the same ping, weaker and from further away.
    const channel = signal || openChannel();
    playNote({ from: 738, to: 728, length: 0.9, hold: 0.08, volume: 0.2, water: 3.5, channel });
    playNote({ from: 742, to: 731, length: 0.9, hold: 0.08, volume: 0.16, water: 3.5, channel });
  },
  lost() {
    // No echo: the sonar stops dead, with a short low note that small speakers can still play.
    cutSignal();
    playNote({ from: 300, to: 150, length: 0.3, volume: 0.6, type: 'triangle' });
  },
  listed() {
    // An electronic readout: seven dry blips in less than half a second, the last one higher.
    [1500, 1500, 1900, 1500, 1700, 1500, 2250].forEach((pitch, index) => {
      playNote({ from: pitch, length: 0.035, volume: 0.2, type: 'square', delay: index * 0.055 });
    });
  },
  queried() {
    // A question and its answer: a chirp that rises, a short wait and two quick high tones.
    playNote({ from: 700, to: 1250, length: 0.13, hold: 0.05, volume: 0.25, type: 'square' });
    playNote({ from: 1800, length: 0.05, hold: 0.015, volume: 0.2, type: 'square', delay: 0.27 });
    playNote({ from: 2400, length: 0.09, hold: 0.03, volume: 0.2, type: 'square', delay: 0.34 });
  },
  scanned() {
    cutSignal();
    // One pass of an electronic scanner: a dry tick, then a beam that sweeps up and back down.
    playNote({ from: 2600, length: 0.03, volume: 0.15, type: 'square' });
    playNote({ from: 450, to: 1500, length: 0.2, hold: 0.14, volume: 0.13, type: 'sawtooth', delay: 0.03 });
    playNote({ from: 1500, to: 450, length: 0.2, hold: 0.06, volume: 0.13, type: 'sawtooth', delay: 0.2 });
  },
  located() {
    // The scanner locks on its target: two equal high tones.
    playNote({ from: 1950, length: 0.07, hold: 0.03, volume: 0.22, type: 'square' });
    playNote({ from: 1950, length: 0.13, hold: 0.07, volume: 0.22, type: 'square', delay: 0.11 });
  },
  dialing() {
    cutSignal();
    signal = openChannel();
    // Two machines greeting each other: quick sliding chirps, low and high in turn.
    [[620, 900], [1240, 1500], [700, 560], [1500, 1180], [620, 1240], [1700, 1700]].forEach(([from, to], index) => {
      playNote({ from, to, length: 0.075, hold: 0.02, volume: 0.2, type: 'square', delay: index * 0.085, channel: signal });
    });
  },
  connected() {
    cutSignal();
    // The line opens: a rising sweep that lands on a clear high tone.
    playNote({ from: 420, to: 1680, length: 0.2, hold: 0.1, volume: 0.25, type: 'triangle' });
    playNote({ from: 1680, length: 0.4, hold: 0.06, volume: 0.35, type: 'triangle', delay: 0.17 });
  },
  refused() {
    cutSignal();
    // Access denied: two equal pulses, short and dry. A falling pitch would sound comical.
    playNote({ from: 370, length: 0.06, hold: 0.035, volume: 0.28, type: 'square' });
    playNote({ from: 370, length: 0.06, hold: 0.035, volume: 0.28, type: 'square', delay: 0.095 });
  },
  solved() {
    const channel = openChannel();
    playNote({ from: 660, length: 0.35, volume: 0.4, type: 'triangle' });
    playNote({ from: 880, length: 0.35, volume: 0.4, type: 'triangle', delay: 0.13 });
    playNote({ from: 1320, length: 0.9, volume: 0.4, type: 'triangle', delay: 0.26, water: 0.6, channel });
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
