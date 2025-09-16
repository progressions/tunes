const SCALES = {
  major: [0, 2, 4, 5, 7, 9, 11],
  minor: [0, 2, 3, 5, 7, 8, 10],
  blues: [0, 3, 5, 6, 7, 10],
};

const BASE_NOTES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

const KEY_TO_MIDI = {
  C: 60,
  'C#': 61,
  Db: 61,
  D: 62,
  'D#': 63,
  Eb: 63,
  E: 64,
  F: 65,
  'F#': 66,
  Gb: 66,
  G: 67,
  'G#': 68,
  Ab: 68,
  A: 69,
  'A#': 70,
  Bb: 70,
  B: 71,
};

const GENRES = {
  soft: {
    tempoRange: [60, 100],
    chordProgressions: [
      ['I', 'iii', 'vi', 'IV'],
      ['I', 'IV', 'ii', 'V'],
      ['ii', 'V', 'I', 'vi'],
    ],
    pulsePattern: [1, 0, 0, 1],
    bassRhythm: [1, 0, 1, 0],
    swingIntensity: 0.2,
  },
  rock: {
    tempoRange: [100, 140],
    chordProgressions: [
      ['I', 'V', 'vi', 'IV'],
      ['I', 'bVII', 'IV', 'V'],
      ['vi', 'IV', 'I', 'V'],
    ],
    pulsePattern: [1, 1, 1, 1],
    bassRhythm: [1, 0, 1, 0],
    swingIntensity: 0,
  },
  bossa: {
    tempoRange: [80, 120],
    chordProgressions: [
      ['I', 'vi', 'ii', 'V'],
      ['I', 'II7', 'V/vi', 'vi'],
      ['i', 'iv', 'iiø', 'V7'],
    ],
    pulsePattern: [1, 0, 1, 0, 1, 0, 1, 0],
    bassRhythm: [1, 0, 0, 1, 0, 1, 0, 0],
    swingIntensity: 0.35,
  },
};

const DEGREE_TO_INTERVAL = {
  I: 0,
  'I6': 0,
  ii: 2,
  'iiø': 2,
  iii: 4,
  IV: 5,
  V: 7,
  'V7': 7,
  'V/vi': 9,
  vi: 9,
  vii: 11,
  i: 0,
  iv: 5,
  v: 7,
  bVII: 10,
  II7: 2,
};

function normalizeKey(key) {
  if (KEY_TO_MIDI[key]) {
    return key;
  }
  const upper = key.toUpperCase();
  return KEY_TO_MIDI[upper] ? upper : 'C';
}

function midiForKey(key, octaveOffset = 0) {
  const normalized = normalizeKey(key);
  const base = KEY_TO_MIDI[normalized];
  return base + octaveOffset * 12;
}

function frequencyForMidi(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

function noteNameFromMidi(midi) {
  const note = BASE_NOTES[midi % 12];
  const octave = Math.floor(midi / 12) - 1;
  return `${note}${octave}`;
}

module.exports = {
  SCALES,
  GENRES,
  DEGREE_TO_INTERVAL,
  midiForKey,
  frequencyForMidi,
  noteNameFromMidi,
};
