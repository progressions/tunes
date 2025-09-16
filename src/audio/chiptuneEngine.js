const { Readable } = require('stream');
const EventEmitter = require('events');
let Speaker;
try {
  Speaker = require('speaker');
} catch (err) {
  Speaker = null;
}
const {
  SCALES,
  GENRES,
  DEGREE_TO_INTERVAL,
  midiForKey,
  frequencyForMidi,
  noteNameFromMidi,
} = require('../data/musicTheory');
const { SeededRandom } = require('../utils/random');
const { saveTheme } = require('../storage/loopManager');

const SAMPLE_RATE = 44100;
const CHANNELS = 1;
const BIT_DEPTH = 16;
const MAX_BUFFER_SECONDS = 60 * 10;
const LOOP_BUFFER_HISTORY = 24;
const TRANSITION_FADE_SECONDS = 0.15;
const TRANSITION_SAMPLES = Math.max(1, Math.floor(SAMPLE_RATE * TRANSITION_FADE_SECONDS));
const MIX_SMOOTHING_ALPHA = 0.22;

const DEFAULT_STATE = {
  tempo: 120,
  key: 'C',
  scale: 'major',
  genre: 'rock',
  loopLength: 8,
  swing: false,
  timeSignature: '4/4',
  harmonyMode: 'progression',
};

const DUTY_CYCLES = [0.125, 0.25, 0.5, 0.75];

function parseTimeSignature(text) {
  const [numerator, denominator] = text.split('/').map(Number);
  return {
    numerator: Number.isFinite(numerator) ? numerator : 4,
    denominator: Number.isFinite(denominator) ? denominator : 4,
  };
}

function getChordIntervals(symbol) {
  if (symbol === 'iiø') {
    return [0, 3, 6, 10];
  }
  if (symbol === 'V/vi') {
    return [0, 4, 7];
  }
  const isMinor = symbol.toLowerCase() === symbol || symbol.startsWith('i');
  const base = isMinor ? [0, 3, 7] : [0, 4, 7];
  if (symbol.includes('7')) {
    base.push(10);
  }
  return base;
}

function resolveChord(degree, state) {
  const interval = DEGREE_TO_INTERVAL[degree] ?? DEGREE_TO_INTERVAL[degree.replace(/7|ø/g, '')] ?? 0;
  const baseMidi = midiForKey(state.key);
  const rootMidi = baseMidi + interval;
  const intervals = getChordIntervals(degree);
  return intervals.map((delta) => rootMidi + delta);
}

function createSeed() {
  return `${Date.now()}-${Math.random()}`;
}

function shapeFromGenre(genre) {
  const config = GENRES[genre] || GENRES.rock;
  return {
    progression: config.chordProgressions,
    pulsePattern: config.pulsePattern,
    bassRhythm: config.bassRhythm,
    swing: config.swingIntensity,
  };
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

class NoiseSource {
  constructor() {
    this.lfsr = 1;
  }

  next() {
    const bit = ((this.lfsr >> 0) ^ (this.lfsr >> 1)) & 1;
    this.lfsr = (this.lfsr >> 1) | (bit << 14);
    return (this.lfsr & 1) * 2 - 1;
  }
}

class PatternGenerator {
  constructor(state, seeds = {}) {
    this.state = state;
    this.seeds = {
      progression: seeds.progression || createSeed(),
      pulse1: seeds.pulse1 || createSeed(),
      pulse2: seeds.pulse2 || createSeed(),
      triangle: seeds.triangle || createSeed(),
      noise: seeds.noise || createSeed(),
    };
    this.random = new SeededRandom(this.seeds.progression);
  }

  generateChordTimeline(totalMeasures) {
    const { progression } = shapeFromGenre(this.state.genre);
    const pattern = this.random.pick(progression) || ['I', 'V', 'vi', 'IV'];
    const chords = [];
    const staticDegree = pattern[0];
    for (let i = 0; i < totalMeasures; i += 1) {
      const degree = this.state.harmonyMode === 'drone' ? staticDegree : pattern[i % pattern.length];
      chords.push(resolveChord(degree, this.state));
    }
    return chords;
  }

  generateMelody(totalSteps, chords) {
    const random = new SeededRandom(this.seeds.pulse1);
    const stepsPerMeasure = PatternGenerator.stepsPerMeasure(this.state.timeSignature);
    const melody = [];
    for (let step = 0; step < totalSteps; step += 1) {
      const measureIndex = Math.floor(step / stepsPerMeasure);
      const chord = chords[measureIndex];
      const choice = random.pick(chord);
      const octaveShift = random.pick([0, 12, -12, 24]);
      const note = choice + octaveShift;
      melody.push({ midi: note, velocity: 0.6 + random.next() * 0.3, dutyCycle: random.pick(DUTY_CYCLES) });
    }
    return melody;
  }

  generateHarmony(totalSteps, chords) {
    const random = new SeededRandom(this.seeds.pulse2);
    const stepsPerMeasure = PatternGenerator.stepsPerMeasure(this.state.timeSignature);
    const holdLength = 4;
    const harmony = [];
    for (let step = 0; step < totalSteps; step += 1) {
      const measureIndex = Math.floor(step / stepsPerMeasure);
      const chord = chords[measureIndex];
      if (step % holdLength === 0) {
        const degreeIndex = random.nextInt(Math.min(3, chord.length));
        const note = chord[degreeIndex];
        harmony.push({ midi: note, velocity: 0.5 + random.next() * 0.2, dutyCycle: random.pick(DUTY_CYCLES) });
      } else {
        harmony.push({ midi: null, velocity: 0 });
      }
    }
    return harmony;
  }

  generateBass(totalSteps, chords) {
    const random = new SeededRandom(this.seeds.triangle);
    const rhythm = shapeFromGenre(this.state.genre).bassRhythm;
    const stepsPerMeasure = PatternGenerator.stepsPerMeasure(this.state.timeSignature);
    const bass = [];
    for (let step = 0; step < totalSteps; step += 1) {
      const rhythmValue = rhythm[step % rhythm.length];
      if (!rhythmValue) {
        bass.push({ midi: null, velocity: 0 });
        continue;
      }
      const measureIndex = Math.floor(step / stepsPerMeasure);
      const chord = chords[measureIndex];
      const root = chord[0] - 24;
      const octave = random.pick([0, 12]);
      bass.push({ midi: root - octave, velocity: 0.8 });
    }
    return bass;
  }

  generateNoise(totalSteps) {
    const random = new SeededRandom(this.seeds.noise);
    const rhythm = shapeFromGenre(this.state.genre).pulsePattern;
    const noise = [];
    for (let step = 0; step < totalSteps; step += 1) {
      const active = rhythm[step % rhythm.length];
      noise.push({ active: Boolean(active), amplitude: 0.3 + random.next() * 0.3, period: random.pick([1, 2, 4, 8, 16]) });
    }
    return noise;
  }

  generate() {
    const measures = this.state.loopLength;
    const stepsPerMeasure = PatternGenerator.stepsPerMeasure(this.state.timeSignature);
    const totalSteps = measures * stepsPerMeasure;
    const chords = this.generateChordTimeline(measures);

    return {
      seeds: this.seeds,
      chords,
      pulse1: this.generateMelody(totalSteps, chords),
      pulse2: this.generateHarmony(totalSteps, chords),
      triangle: this.generateBass(totalSteps, chords),
      noise: this.generateNoise(totalSteps),
      totalSteps,
      stepsPerMeasure,
    };
  }

  static stepsPerMeasure(signature) {
    const { numerator } = parseTimeSignature(signature);
    return numerator * 4;
  }
}

class ChannelPlayback {
  constructor(pattern, sampleRate) {
    this.pattern = pattern;
    this.sampleRate = sampleRate;
    this.stepIndex = 0;
    this.phase = 0;
    this.currentFrequency = 0;
    this.velocity = 0;
    this.dutyCycle = 0.5;
  }

  setStep(step) {
    this.stepIndex = step;
    const state = this.pattern[step];
    if (!state || state.midi == null) {
      this.velocity = 0;
      return;
    }
    this.currentFrequency = frequencyForMidi(state.midi);
    this.velocity = state.velocity ?? 0.5;
    this.dutyCycle = state.dutyCycle || 0.5;
    this.phase = 0;
  }

  sample() {
    return 0;
  }
}

class PulsePlayback extends ChannelPlayback {
  sample() {
    if (!this.velocity || !this.currentFrequency) {
      return 0;
    }
    const phaseIncrement = this.currentFrequency / this.sampleRate;
    this.phase = (this.phase + phaseIncrement) % 1;
    return (this.phase < this.dutyCycle ? 1 : -1) * this.velocity;
  }
}

class TrianglePlayback extends ChannelPlayback {
  sample() {
    if (!this.velocity || !this.currentFrequency) {
      return 0;
    }
    const phaseIncrement = this.currentFrequency / this.sampleRate;
    this.phase = (this.phase + phaseIncrement) % 1;
    const value = 4 * Math.abs(this.phase - 0.5) - 1;
    return value * this.velocity;
  }
}

class NoisePlayback {
  constructor(pattern) {
    this.pattern = pattern;
    this.stepIndex = 0;
    this.velocity = 0;
    this.period = 1;
    this.noise = new NoiseSource();
    this.counter = 0;
  }

  setStep(step) {
    this.stepIndex = step;
    const state = this.pattern[step];
    if (!state || !state.active) {
      this.velocity = 0;
      return;
    }
    this.velocity = state.amplitude;
    this.period = state.period;
    this.counter = 0;
  }

  sample() {
    if (!this.velocity) {
      return 0;
    }
    this.counter = (this.counter + 1) % this.period;
    if (this.counter === 0) {
      this.current = this.noise.next();
    }
    return (this.current || 0) * this.velocity;
  }
}

class LoopBuffer {
  constructor(maxSamples) {
    this.maxSamples = maxSamples;
    this.buffer = new Int16Array(maxSamples);
    this.writeIndex = 0;
    this.totalWritten = 0;
  }

  push(samples) {
    for (let i = 0; i < samples.length; i += 1) {
      this.buffer[this.writeIndex] = samples[i];
      this.writeIndex = (this.writeIndex + 1) % this.maxSamples;
      this.totalWritten += 1;
    }
  }

  pushSample(sample) {
    this.buffer[this.writeIndex] = sample;
    this.writeIndex = (this.writeIndex + 1) % this.maxSamples;
    this.totalWritten += 1;
  }

  snapshot(length) {
    const take = Math.min(length, Math.min(this.totalWritten, this.maxSamples));
    const result = new Int16Array(take);
    const start = (this.writeIndex - take + this.maxSamples) % this.maxSamples;
    for (let i = 0; i < take; i += 1) {
      const idx = (start + i) % this.maxSamples;
      result[i] = this.buffer[idx];
    }
    return result;
  }
}

class ChiptuneReadable extends Readable {
  constructor(engine) {
    super();
    this.engine = engine;
    this.samplesPerStep = engine.samplesPerStep;
    this.samplesPerLoop = engine.samplesPerLoop;
    this.loopBuffer = new Int16Array(engine.samplesPerLoop);
    this.loopSampleIndex = 0;
    this.loopCaptureReady = false;
  }

  _read(size) {
    const frameCount = size / 2;
    const chunk = Buffer.allocUnsafe(size);
    for (let i = 0; i < frameCount; i += 1) {
      const sample = this.engine.nextSample();
      chunk.writeInt16LE(sample, i * 2);
      this.engine.recordSample(sample);
      if (this.loopCaptureReady) {
        if (this.loopBuffer.length !== this.engine.samplesPerLoop) {
          this.loopBuffer = new Int16Array(this.engine.samplesPerLoop);
        }
        this.loopBuffer[this.loopSampleIndex] = sample;
        this.loopSampleIndex += 1;
        if (this.loopSampleIndex >= this.loopBuffer.length) {
          this.loopCaptureReady = false;
          this.loopSampleIndex = 0;
          this.engine.commitLoopBuffer(this.loopBuffer);
        }
      }
    }
    this.push(chunk);
  }

  captureLoop() {
    if (this.loopBuffer.length !== this.engine.samplesPerLoop) {
      this.loopBuffer = new Int16Array(this.engine.samplesPerLoop);
    }
    this.loopCaptureReady = true;
    this.loopSampleIndex = 0;
  }
}

class ChiptuneEngine extends EventEmitter {
  constructor(initialState = {}) {
    super();
    this.state = { ...DEFAULT_STATE, ...initialState };
    this.targetState = { ...this.state };
    this.pattern = null;
    this.seeds = null;
    this.stepIndex = 0;
    this.samplesIntoStep = 0;
    this.sampleRate = SAMPLE_RATE;
    this.samplesPerStep = this.computeSamplesPerStep();
    this.samplesPerLoop = this.samplesPerStep * PatternGenerator.stepsPerMeasure(this.state.timeSignature) * this.state.loopLength;
    this.loopBuffer = new LoopBuffer(this.sampleRate * MAX_BUFFER_SECONDS);
    this.loopHistory = [];
    this.playback = null;
    this.active = false;
    this.readable = null;
    this.speaker = null;
    this.stepSamplesTarget = this.samplesPerStep;
    this.currentPlayback = null;
    this.pendingPlayback = null;
    this.transition = null;
    this.filterState = { lastSample: 0 };
    this.ensurePattern(true);
  }

  computeSamplesPerStep(state = this.state) {
    const { tempo } = state;
    const secondsPerBeat = 60 / tempo;
    return Math.round((this.sampleRate * secondsPerBeat) / 4);
  }

  ensurePattern(initial = false) {
    const playback = this.createPlayback(this.state, this.seeds || {});
    this.applyPlayback(playback, { initial });
  }

  createPlayback(state, seeds = {}) {
    const generator = new PatternGenerator(state, seeds);
    const data = generator.generate();
    const playback = {
      state: { ...state },
      seeds: data.seeds,
      pattern: data,
      stepIndex: 0,
      samplesIntoStep: 0,
      samplesPerStep: this.computeSamplesPerStep(state),
      stepSamplesTarget: 0,
      pulse1: new PulsePlayback(data.pulse1, this.sampleRate),
      pulse2: new PulsePlayback(data.pulse2, this.sampleRate),
      triangle: new TrianglePlayback(data.triangle, this.sampleRate),
      noise: new NoisePlayback(data.noise),
    };
    this.setPlaybackStep(playback, 0, false);
    return playback;
  }

  applyPlayback(playback, { initial = false } = {}) {
    this.currentPlayback = playback;
    this.pendingPlayback = null;
    this.transition = null;
    this.state = { ...playback.state };
    this.targetState = { ...playback.state };
    this.pattern = playback.pattern;
    this.seeds = playback.seeds;
    this.stepIndex = playback.stepIndex;
    this.samplesIntoStep = playback.samplesIntoStep;
    this.samplesPerStep = playback.samplesPerStep;
    this.samplesPerLoop = playback.samplesPerStep * playback.pattern.totalSteps;
    this.pulse1 = playback.pulse1;
    this.pulse2 = playback.pulse2;
    this.triangle = playback.triangle;
    this.noise = playback.noise;
    this.stepSamplesTarget = playback.stepSamplesTarget;
    this.resetFilter();
    if (!initial) {
      this.emit('pattern', {
        state: this.state,
        seeds: this.seeds,
        pattern: this.pattern,
      });
      this.emit('state', this.getState());
    }
  }

  setPlaybackStep(playback, step, emit = true) {
    if (!playback) {
      return;
    }
    playback.stepIndex = step % playback.pattern.totalSteps;
    playback.pulse1.setStep(playback.stepIndex);
    playback.pulse2.setStep(playback.stepIndex);
    playback.triangle.setStep(playback.stepIndex);
    playback.noise.setStep(playback.stepIndex);
    playback.stepSamplesTarget = this.computeStepLength(playback);
    playback.levels = this.computeLevels(playback);
    if (emit && playback === this.currentPlayback) {
      this.stepIndex = playback.stepIndex;
      this.stepSamplesTarget = playback.stepSamplesTarget;
      this.emit('step', {
        step: playback.stepIndex,
        totalSteps: playback.pattern.totalSteps,
        levels: playback.levels,
      });
    }
  }

  computeLevels(playback) {
    const getPulseLevel = (pattern, index) => {
      const state = pattern[index];
      if (!state || state.midi == null) {
        return 0;
      }
      return clamp(state.velocity ?? 0.5, 0, 1);
    };
    const getTriangleLevel = (pattern, index) => {
      const state = pattern[index];
      if (!state || state.midi == null) {
        return 0;
      }
      return clamp((state.velocity ?? 0.7) * 0.8, 0, 1);
    };
    const getNoiseLevel = (pattern, index) => {
      const state = pattern[index];
      if (!state || !state.active) {
        return 0;
      }
      return clamp(state.amplitude ?? 0.5, 0, 1);
    };
    return {
      pulse1: getPulseLevel(playback.pattern.pulse1 || [], playback.stepIndex),
      pulse2: getPulseLevel(playback.pattern.pulse2 || [], playback.stepIndex),
      triangle: getTriangleLevel(playback.pattern.triangle || [], playback.stepIndex),
      noise: getNoiseLevel(playback.pattern.noise || [], playback.stepIndex),
    };
  }

  samplePlayback(playback) {
    if (!playback) {
      return { sample: 0, wrapped: false };
    }
    const p1 = playback.pulse1.sample() * 0.65;
    const p2 = playback.pulse2.sample() * 0.55;
    const tri = playback.triangle.sample() * 0.9;
    const noise = playback.noise.sample() * 0.35;
    const mixed = clamp(p1 + p2 + tri + noise, -1, 1);
    playback.samplesIntoStep += 1;
    let wrapped = false;
    if (playback.samplesIntoStep >= playback.stepSamplesTarget) {
      playback.samplesIntoStep = 0;
      const nextStep = playback.stepIndex + 1;
      if (nextStep % playback.pattern.totalSteps === 0) {
        wrapped = true;
      }
      this.setPlaybackStep(playback, nextStep, playback === this.currentPlayback);
    }
    if (playback === this.currentPlayback) {
      this.samplesIntoStep = playback.samplesIntoStep;
    }
    return { sample: mixed, wrapped };
  }

  finishTransition() {
    if (!this.pendingPlayback) {
      this.transition = null;
      return;
    }
    const nextPlayback = this.pendingPlayback;
    this.pendingPlayback = null;
    this.transition = null;
    this.currentPlayback = nextPlayback;
    this.state = { ...nextPlayback.state };
    this.targetState = { ...nextPlayback.state };
    this.pattern = nextPlayback.pattern;
    this.seeds = nextPlayback.seeds;
    this.stepIndex = nextPlayback.stepIndex;
    this.samplesIntoStep = nextPlayback.samplesIntoStep;
    this.samplesPerStep = nextPlayback.samplesPerStep;
    this.samplesPerLoop = nextPlayback.samplesPerStep * nextPlayback.pattern.totalSteps;
    this.pulse1 = nextPlayback.pulse1;
    this.pulse2 = nextPlayback.pulse2;
    this.triangle = nextPlayback.triangle;
    this.noise = nextPlayback.noise;
    this.stepSamplesTarget = nextPlayback.stepSamplesTarget;
    this.resetFilter();
    this.emit('pattern', {
      state: this.state,
      seeds: this.seeds,
      pattern: this.pattern,
    });
    this.emit('state', this.getState());
  }

  start() {
    if (this.active) {
      return;
    }
    this.active = true;
    this.readable = new ChiptuneReadable(this);
    if (Speaker) {
      this.speaker = new Speaker({
        channels: CHANNELS,
        bitDepth: BIT_DEPTH,
        sampleRate: this.sampleRate,
      });
      this.readable.pipe(this.speaker);
    } else {
      // Without Speaker we simply drain the stream to avoid back pressure.
      this.readable.on('data', () => {});
    }
    this.readable.captureLoop();
    this.emit('start');
  }

  stop() {
    if (!this.active) {
      return;
    }
    this.active = false;
    if (this.readable) {
      this.readable.unpipe();
      this.readable.destroy();
      this.readable = null;
    }
    if (this.speaker) {
      this.speaker.end();
      this.speaker = null;
    }
    this.resetFilter();
    this.emit('stop');
  }

  nextSample() {
    const current = this.samplePlayback(this.currentPlayback);
    let blended = current.sample;
    if (this.transition && this.pendingPlayback) {
      const next = this.samplePlayback(this.pendingPlayback);
      const ratio = this.transition.remaining / this.transition.total;
      blended = current.sample * ratio + next.sample * (1 - ratio);
      this.transition.remaining -= 1;
      if (this.transition.remaining <= 0) {
        this.finishTransition();
      }
    }
    const smoothed = this.applyFilter(blended);
    const sample = clamp(smoothed, -1, 1) * 32767;
    if (current.wrapped && this.readable) {
      this.readable.captureLoop();
    }
    return Math.round(sample);
  }

  recordSample(sample) {
    this.loopBuffer.pushSample(sample);
  }

  commitLoopBuffer(buffer) {
    const samples = new Int16Array(buffer);
    const playbackState = this.currentPlayback ? this.currentPlayback.state : this.state;
    const playbackSeeds = this.currentPlayback ? this.currentPlayback.seeds : this.seeds;
    const entry = {
      id: `${Date.now()}-${this.loopHistory.length}`,
      createdAt: new Date().toISOString(),
      state: { ...playbackState },
      seeds: { ...playbackSeeds },
      samples,
      sampleRate: this.sampleRate,
      duration: samples.length / this.sampleRate,
    };
    this.loopHistory.unshift(entry);
    if (this.loopHistory.length > LOOP_BUFFER_HISTORY) {
      this.loopHistory.pop();
    }
    this.emit('loopGenerated', entry);
  }

  exportTheme(loopId, name) {
    const target = this.loopHistory.find((loop) => loop.id === loopId);
    if (!target) {
      throw new Error('Loop not found');
    }
    saveTheme({
      name,
      length: target.duration,
      samples: target.samples,
      sampleRate: target.sampleRate,
      sourceLoop: target.state,
    });
  }

  setState(updates = {}, options = {}) {
    const immediate = Boolean(options.immediate);
    const previousTarget = this.targetState || this.state;
    const newState = { ...previousTarget, ...updates };
    const noChange = Object.keys(updates).length === 0 || Object.keys(updates).every((key) => previousTarget[key] === newState[key]);
    const previousSeeds = this.currentPlayback ? this.currentPlayback.seeds : null;
    const seedSource = options.seeds || this.seeds || {};
    const seedsChanged = Boolean(options.seeds) || (previousSeeds && seedSource && seedSource !== previousSeeds);
    if (noChange && !options.force && !seedsChanged) {
      return;
    }
    this.targetState = newState;
    if (immediate || !this.currentPlayback) {
      const playback = this.createPlayback(newState, seedSource);
      this.applyPlayback(playback, { initial: false });
      return;
    }
    this.pendingPlayback = this.createPlayback(newState, seedSource);
    this.transition = {
      remaining: TRANSITION_SAMPLES,
      total: TRANSITION_SAMPLES,
    };
    this.emit('pattern', {
      state: this.pendingPlayback.state,
      seeds: this.pendingPlayback.seeds,
      pattern: this.pendingPlayback.pattern,
    });
    this.emit('state', this.getState());
  }

  getState() {
    return { ...this.targetState };
  }

  getStatus() {
    return {
      state: this.getState(),
      currentState: { ...this.state },
      seeds: this.seeds,
      loopHistory: this.loopHistory,
      sampleRate: this.sampleRate,
      levels: this.currentPlayback ? this.currentPlayback.levels : null,
    };
  }

  computeStepLength(playback) {
    const base = playback ? playback.samplesPerStep : this.samplesPerStep;
    if (!playback || !playback.state.swing) {
      return base;
    }
    const genreSwing = shapeFromGenre(playback.state.genre).swing || 0;
    const intensity = clamp(genreSwing, 0, 0.75);
    const modifier = playback.stepIndex % 2 === 0 ? 1 + intensity : 1 - intensity;
    return Math.max(1, Math.round(base * modifier));
  }

  currentLoopSnapshot(name) {
    const playback = this.currentPlayback;
    const state = playback ? playback.state : this.getState();
    const generatedName = `${state.genre}_${state.tempo}bpm_${state.key}`;
    return {
      name,
      generatedName,
      state,
      seeds: playback ? playback.seeds : this.seeds,
      patterns: playback ? playback.pattern : this.pattern,
    };
  }

  resetFilter() {
    if (this.filterState) {
      this.filterState.lastSample = 0;
    }
  }

  applyFilter(sample) {
    if (!this.filterState) {
      return sample;
    }
    const alpha = MIX_SMOOTHING_ALPHA;
    const output = alpha * sample + (1 - alpha) * this.filterState.lastSample;
    this.filterState.lastSample = output;
    return output;
  }
}

module.exports = {
  ChiptuneEngine,
  SAMPLE_RATE,
  BIT_DEPTH,
};
