// Ported from homr (https://github.com/liebharc/homr), homr/transformer/decoder_inference.py, AGPL-3.0 with homr's
// exception. Greedy decoding: at each step the highest score of each branch, until the end token.
//
// Nota: the loop over the symbols is inside the model (models/decoder_loop.py), so a staff is one call. homr runs the
// model once for each symbol, and hands it 42 MB of keys and values of the image each time, which never change.
import type { Session, Tensor } from '../onnx.ts';
import { EOS_TOKEN } from './configs.ts';
import { type Branch, EncodedSymbol, INVERSE } from './vocabulary.ts';

/** The order of the branches in a row of the model's output. */
const BRANCHES: Branch[] = ['rhythm', 'pitch', 'lift', 'articulation', 'slur', 'position'];
/** homr's detokenize leaves these out, but its vocabularies name them BOS, EOS and PAD, so it leaves out nothing. */
const SPECIAL = new Set(['[BOS]', '[EOS]', '[PAD]']);

/** homr's detokenize of one token; homr takes the first detokenized token, which fails if it was a special one. */
function detokenize(index: number, branch: Branch): string {
  const token = INVERSE[branch].get(index);
  if (token === undefined) throw new Error(`Unknown ${branch} token ${index}`);
  if (SPECIAL.has(token)) throw new Error(`The model gave a special token for ${branch}`);
  return token;
}

export class ScoreDecoder {
  constructor(private session: Session) {}

  /** The symbols of a staff, from what the encoder made of its image. */
  async generate(context: Tensor): Promise<EncodedSymbol[]> {
    const { tokens, places } = await this.session.run({ context });
    const ids = tokens.data as BigInt64Array;
    const at = places.data as Float32Array;
    const symbols: EncodedSymbol[] = [];
    for (let i = 0; i < tokens.dims[0]; i++) {
      const row = i * BRANCHES.length;
      if (Number(ids[row]) === EOS_TOKEN) break;
      const [rhythm, pitch, lift, articulation, slur, position] = BRANCHES.map((b, k) =>
        detokenize(Number(ids[row + k]), b),
      );
      symbols.push(
        new EncodedSymbol(rhythm, pitch, lift, articulation, slur, position, {
          shape: [2],
          dtype: 'float32',
          data: at.slice(2 * i, 2 * i + 2),
        }),
      );
    }
    return symbols;
  }
}
