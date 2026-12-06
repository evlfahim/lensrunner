/**
 * Per-channel (R/G/B) wavelength model.
 *
 * White light is split into three color channels for tracing. Each channel
 * gets its own index of refraction via a Cauchy-style dispersion relation,
 * so blue bends more than red and color-keyed receivers become a real
 * mechanic (a prism genuinely separates the channels).
 */

/** The three color channels, in spectral order (longest wavelength first). */
export type Channel = "R" | "G" | "B";

/** All channels in canonical order. */
export const CHANNELS: readonly Channel[] = ["R", "G", "B"];

/**
 * Cauchy dispersion coefficient B in µm² (typical crown-glass scale).
 * n(λ) = A + B / λ², with A chosen so n(λ_d) equals the material's base index.
 */
export const CAUCHY_B_UM2 = 0.005;

/** Cauchy reference wavelength (sodium d-line) in µm. */
export const CAUCHY_REF_UM = 0.5893;

/** Approximate wavelengths (µm) of the three channels. */
export const CHANNEL_WAVELENGTH_UM: Record<Channel, number> = {
  R: 0.6563, // C-line, deep red
  G: 0.5461, // g-line, green
  B: 0.4861, // F-line, blue
};

/**
 * Index of refraction for `channel` in a material whose index at the Cauchy
 * reference wavelength is `baseIndex`. Blue comes out highest, red lowest,
 * so dispersion separates channels predictably.
 */
export function channelIndexOf(baseIndex: number, channel: Channel): number {
  const invRefSq = 1 / (CAUCHY_REF_UM * CAUCHY_REF_UM);
  const invLambdaSq = 1 / (CHANNEL_WAVELENGTH_UM[channel] * CHANNEL_WAVELENGTH_UM[channel]);
  return baseIndex + CAUCHY_B_UM2 * (invLambdaSq - invRefSq);
}

/**
 * Parse an emitter/receiver `channels` param ("RGB", "R", "G", "B") into a
 * list of channels in canonical order. Returns all channels for unknown
 * values (defensive: schema validation already rejects bad input).
 */
export function parseChannels(value: unknown): Channel[] {
  if (typeof value !== "string") return [...CHANNELS];
  const out: Channel[] = [];
  for (const ch of CHANNELS) {
    if (value.includes(ch)) out.push(ch);
  }
  return out.length > 0 ? out : [...CHANNELS];
}
