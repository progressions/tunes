const os = require('os');

const palette = {
  background: '#1a1a2e',
  border: '#16213e',
  panelBg: '#0f3460',
  title: '#ffeaa7',
  subtitle: '#fab1a0',
  text: '#dddddd',
  muted: '#81ecec',
  paramLabel: '#fab1a0',
  paramValue: '#74b9ff',
  paramActive: '#00b894',
  paramChanged: '#fdcb6e',
  recording: '#00b894',
  warning: '#e17055',
  success: '#55a3ff',
  inactive: '#636e72',
  keyHighlight: '#00b894',
  keyBracket: '#a29bfe',
  keyDesc: '#dddddd',
  flowGradient: ['#1e3799', '#006ba6', '#0abde3', '#5f27cd', '#8e44ad', '#c44569', '#ff6b9d'],
};

const genreColorMods = {
  rock: { accentColor: '#ff3838', mix: 0.25 },
  bossa: { accentColor: '#ffa726', mix: 0.18 },
  soft: { accentColor: '#74b9ff', mix: 0.15 },
};

function hexToRgb(hex) {
  const clean = hex.replace('#', '');
  const bigint = parseInt(clean, 16);
  return {
    r: (bigint >> 16) & 255,
    g: (bigint >> 8) & 255,
    b: bigint & 255,
  };
}

function rgbToHex({ r, g, b }) {
  const toHex = (v) => v.toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function blend(colorA, colorB, ratio) {
  const a = hexToRgb(colorA);
  const b = hexToRgb(colorB);
  const mix = (valueA, valueB) => Math.round(valueA + (valueB - valueA) * ratio);
  return rgbToHex({ r: mix(a.r, b.r), g: mix(a.g, b.g), b: mix(a.b, b.b) });
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function getColorDepth() {
  if (!process.stdout || !process.stdout.getColorDepth) {
    return 8;
  }
  return process.stdout.getColorDepth();
}

function supportsTrueColor() {
  return getColorDepth() >= 24;
}

function supports256() {
  return getColorDepth() >= 8;
}

function ansi256(color) {
  const { r, g, b } = hexToRgb(color);
  const convert = (value) => {
    if (value < 48) return 0;
    if (value < 114) return 1;
    return Math.round((value - 35) / 40);
  };
  const red = convert(r);
  const green = convert(g);
  const blue = convert(b);
  return 16 + 36 * red + 6 * green + blue;
}

function ansi16(color) {
  const { r, g, b } = hexToRgb(color);
  const brightness = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
  if (brightness < 0.2) return 30;
  if (brightness < 0.4) return 34;
  if (brightness < 0.6) return 35;
  if (brightness < 0.8) return 36;
  return 37;
}

function colorize(color, text, type = 'fg') {
  if (!text) {
    return '';
  }
  if (!process.stdout || !process.stdout.isTTY) {
    return text;
  }
  const reset = '\u001b[0m';
  const prefix = type === 'bg' ? '\u001b[48' : '\u001b[38';
  if (supportsTrueColor()) {
    const { r, g, b } = hexToRgb(color);
    return `\u001b[${type === 'bg' ? 48 : 38};2;${r};${g};${b}m${text}${reset}`;
  }
  if (supports256()) {
    const code = ansi256(color);
    return `${prefix};5;${code}m${text}${reset}`;
  }
  const code16 = ansi16(color);
  return `${prefix};5;${code16}m${text}${reset}`;
}

function gradient(colors, length) {
  if (length <= 0) {
    return [];
  }
  const stops = colors.length - 1;
  const result = [];
  for (let i = 0; i < length; i += 1) {
    const t = stops === 0 ? 0 : (i / Math.max(1, length - 1)) * stops;
    const index = Math.floor(t);
    const localT = t - index;
    const start = colors[index];
    const end = colors[Math.min(colors.length - 1, index + 1)];
    result.push(blend(start, end, localT));
  }
  return result;
}

function applyGradient(text, colorsArray) {
  if (!process.stdout || !process.stdout.isTTY) {
    return text;
  }
  const chars = [...text];
  const colored = chars.map((char, index) => colorize(colorsArray[index] || colorsArray[colorsArray.length - 1], char));
  return colored.join('');
}

function genreGradient(baseGradient, genre) {
  const mod = genreColorMods[genre];
  if (!mod) {
    return baseGradient;
  }
  return baseGradient.map((color) => blend(color, mod.accentColor, mod.mix));
}

function centerText(text, width) {
  const trimmed = text.length > width ? text.slice(0, width) : text;
  const padding = Math.max(0, width - trimmed.length);
  const left = Math.floor(padding / 2);
  const right = padding - left;
  return `${' '.repeat(left)}${trimmed}${' '.repeat(right)}`;
}

function padText(text, width, align = 'left') {
  if (text.length >= width) {
    return text.slice(0, width);
  }
  const padding = width - text.length;
  if (align === 'right') {
    return `${' '.repeat(padding)}${text}`;
  }
  if (align === 'center') {
    return centerText(text, width);
  }
  return `${text}${' '.repeat(padding)}`;
}

const ANSI_REGEX = /\u001b\[[0-9;]*m/g;

function stripAnsi(str) {
  return (str || '').replace(ANSI_REGEX, '');
}

function visibleLength(str) {
  return stripAnsi(str).length;
}

function padAnsi(text, width, align = 'left') {
  const length = visibleLength(text);
  if (length >= width) {
    return text;
  }
  const padding = width - length;
  if (align === 'right') {
    return `${' '.repeat(padding)}${text}`;
  }
  if (align === 'center') {
    const left = Math.floor(padding / 2);
    const right = padding - left;
    return `${' '.repeat(left)}${text}${' '.repeat(right)}`;
  }
  return `${text}${' '.repeat(padding)}`;
}

module.exports = {
  palette,
  genreColorMods,
  colorize,
  gradient,
  applyGradient,
  genreGradient,
  centerText,
  padText,
  blend,
  clamp,
  stripAnsi,
  visibleLength,
  padAnsi,
};
