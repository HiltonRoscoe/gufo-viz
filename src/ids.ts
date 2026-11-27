// Deterministic id generator producing 20-char lowercase alphanumeric ids,
// mirroring the style tonto-cli emits. Determinism keeps diffs stable across
// runs for the same input.

const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789';
const ID_LENGTH = 20;

export class IdGenerator {
  private counter = 0;

  next(): string {
    let n = this.counter++;
    let id = '';
    for (let i = 0; i < ID_LENGTH; i++) {
      id = ALPHABET[n % ALPHABET.length] + id;
      n = Math.floor(n / ALPHABET.length);
    }
    return id;
  }
}
