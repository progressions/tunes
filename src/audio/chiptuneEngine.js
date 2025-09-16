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
const FADE_SAMPLES = Math.max(1, Math.floor(SAMPLE_RATE * TRANSITION_FADE_SECONDS));

const DEFAULT_STATE = {
  tempo: 120,
  key: 'C',
  scale: 'major',
  genre: 'rock',
  loopLength: 8,
  swing: false,
  timeSignature: '4/4',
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
    for (let i = 0; i < totalMeasures; i += 1) {
      const degree = pattern[i % pattern.length];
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
    this.loopCaptureReady = true;
    this.loopSampleIndex = 0;
  }
}

class ChiptuneEngine extends EventEmitter {
  constructor(initialState = {}) {
    super();
    this.state = { ...DEFAULT_STATE, ...initialState };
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
    this.ensurePattern();
  }

  computeSamplesPerStep() {
    const { tempo } = this.state;
    const secondsPerBeat = 60 / tempo;
    return Math.round((this.sampleRate * secondsPerBeat) / 4);
  }

  ensurePattern() {
    const generator = new PatternGenerator(this.state, this.seeds || {});
    const data = generator.generate();
    this.pattern = data;
    this.seeds = data.seeds;
    this.samplesPerStep = this.computeSamplesPerStep();
    this.samplesPerLoop = this.samplesPerStep * data.totalSteps;
    this.stepIndex = 0;
    this.samplesIntoStep = 0;
    this.pulse1 = new PulsePlayback(data.pulse1, this.sampleRate);
    this.pulse2 = new PulsePlayback(data.pulse2, this.sampleRate);
    this.triangle = new TrianglePlayback(data.triangle, this.sampleRate);
    this.noise = new NoisePlayback(data.noise);
    this.setStep(0);
    this.emit('pattern', {
      state: this.state,
      seeds: this.seeds,
      pattern: data,
    });
  }

  setStep(step) {
    this.stepIndex = step % this.pattern.totalSteps;
    this.pulse1.setStep(this.stepIndex);
    this.pulse2.setStep(this.stepIndex);
    this.triangle.setStep(this.stepIndex);
    this.noise.setStep(this.stepIndex);
    this.stepSamplesTarget = this.computeStepLength(this.stepIndex);
    this.emit('step', {
      step: this.stepIndex,
      totalSteps: this.pattern.totalSteps,
    });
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
    this.emit('stop');
  }

  nextSample() {
    const p1 = this.pulse1.sample();
    const p2 = this.pulse2.sample();
    const tri = this.triangle.sample();
    const noise = this.noise.sample();
    const mixed = clamp(p1 + p2 + tri * 0.8 + noise * 0.5, -1, 1);
    const sample = mixed * 32767;
    this.samplesIntoStep += 1;
    if (this.samplesIntoStep >= this.stepSamplesTarget) {
      this.samplesIntoStep = 0;
      this.setStep(this.stepIndex + 1);
      if (this.stepIndex === 0 && this.readable) {
        this.readable.captureLoop();
      }
    }
    return Math.round(sample);
  }

  recordSample(sample) {
    this.loopBuffer.pushSample(sample);
  }

  commitLoopBuffer(buffer) {
    const samples = new Int16Array(buffer);
    const entry = {
      id: `${Date.now()}-${this.loopHistory.length}`,
      createdAt: new Date().toISOString(),
      state: { ...this.state },
      seeds: { ...this.seeds },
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

  setState(updates) {
    this.state = { ...this.state, ...updates };
    this.ensurePattern();
    this.emit('state', this.state);
  }

  getState() {
    return { ...this.state };
  }

  getStatus() {
    return {
      state: this.getState(),
      seeds: this.seeds,
      loopHistory: this.loopHistory,
      sampleRate: this.sampleRate,
    };
  }

  computeStepLength(stepIndex) {
    const base = this.samplesPerStep;
    if (!this.state.swing) {
      return base;
    }
    const modifier = stepIndex % 2 === 0 ? 1.3 : 0.7;
    return Math.max(1, Math.round(base * modifier));
  }

  currentLoopSnapshot(name) {
    const state = this.getState();
    const generatedName = `${state.genre}_${state.tempo}bpm_${state.key}`;
    return {
      name,
      generatedName,
      state,
      seeds: this.seeds,
      patterns: this.pattern,
    };
  }
}

module.exports = {
  ChiptuneEngine,
  SAMPLE_RATE,
  BIT_DEPTH,
};
