/**
 * Shader source tags — `glsl` and `wgsl` template-literal tags.
 *
 * Both tags do nothing but concatenate their parts into a string. Their only
 * purpose is to make the shader language visible to the editor: an IDE (and
 * any language server that knows the tag) highlights the body as GLSL or
 * WGSL instead of treating it as an anonymous template literal, and a
 * `grep` for `glsl`/`wgsl` finds every shader in the tree.
 *
 * The interpolation is plain string concatenation, so a tagged part still
 * composes with an untagged one:
 *
 * ```ts
 * const HEADER = glsl`#version 300 es
 * precision highp float;`
 *
 * export const FRAGMENT = glsl`${HEADER}
 * void main() { gl_FragColor = vec4(1.0); }`
 * ```
 *
 * The result is byte-for-byte what an untagged template literal would have
 * produced, so wrapping a shader in a tag never changes what the GPU sees.
 */

/**
 * A tag that marks its body as GLSL source.
 *
 * Concatenates the literal parts and the interpolated values into one string.
 *
 * @param strings - The literal chunks of the template
 * @param values - The interpolated values
 * @returns The concatenated shader source
 */
export function glsl(strings: TemplateStringsArray, ...values: unknown[]): string {
  return join(strings, values)
}

/**
 * A tag that marks its body as WGSL source.
 *
 * Concatenates the literal parts and the interpolated values into one string.
 *
 * @param strings - The literal chunks of the template
 * @param values - The interpolated values
 * @returns The concatenated shader source
 */
export function wgsl(strings: TemplateStringsArray, ...values: unknown[]): string {
  return join(strings, values)
}

/** Join the literal chunks and the interpolated values of a template. */
function join(strings: TemplateStringsArray, values: unknown[]): string {
  let out = strings[0]
  for (let i = 0; i < values.length; i++) {
    out += String(values[i]) + strings[i + 1]
  }
  return out
}
