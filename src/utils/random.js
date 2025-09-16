class SeededRandom {
  constructor(seed) {
    const normalized = typeof seed === 'string' ? SeededRandom._stringSeed(seed) : seed;
    this.state = normalized % 2147483647;
    if (this.state <= 0) {
      this.state += 2147483646;
    }
  }

  static _stringSeed(value) {
    let hash = 0;
    for (let i = 0; i < value.length; i += 1) {
      hash = (hash << 5) - hash + value.charCodeAt(i);
      hash |= 0;
    }
    return Math.abs(hash) + 1;
  }

  next() {
    this.state = (this.state * 16807) % 2147483647;
    return (this.state - 1) / 2147483646;
  }

  nextInt(max) {
    return Math.floor(this.next() * max);
  }

  pick(array) {
    if (!array || array.length === 0) {
      return undefined;
    }
    return array[this.nextInt(array.length)];
  }

  shuffle(array) {
    for (let i = array.length - 1; i > 0; i -= 1) {
      const j = this.nextInt(i + 1);
      [array[i], array[j]] = [array[j], array[i]];
    }
    return array;
  }
}

module.exports = { SeededRandom };
