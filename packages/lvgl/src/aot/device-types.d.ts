/**
 * Device scalar type names, for the TypeScript side of an AOT build.
 *
 * FireflyTS accepts `i8` / `u8` / `i16` / `u16` / `i32` / `bool` / `str` as
 * annotations with no import: the width is a compile-time fact the device
 * compiler reads, and it truncates on every store to a narrow type. On the
 * TypeScript side there is no such thing as an 8-bit number, so each name is
 * declared here as an alias of the host type it lowers to.
 *
 * The point is that a file can annotate with the device vocabulary and still
 * type-check with plain `tsc`. Without these declarations `const n: i8 = 5`
 * is `TS2304: Cannot find name 'i8'`, which makes the editor unusable on
 * exactly the files that need the width.
 *
 * **Why a `.d.ts` and not a module.** These are ambient declarations: they
 * have to be visible without an import, because the device compiler accepts
 * the names without one. A `.ts` module would need to be imported, and the
 * import would then be a real module in the artifact.
 *
 * **Why `number` and not a branded type.** A branded type would catch a
 * `u8` passed where an `i8` is expected, but it would also reject every
 * arithmetic expression: `a + b` on two brands is not a brand. The device
 * compiler already checks the width at every store, so the alias only has to
 * keep `tsc` quiet.
 */

declare type i8 = number
declare type u8 = number
declare type i16 = number
declare type u16 = number
declare type i32 = number
declare type bool = boolean
declare type str = string
