/**
 * What the list of licenses (`licenses.ts`) would miss without a word by hand: third-party parts of the hub's binary
 * and image that no lockfile names, so neither the module graph nor `cargo about` finds them. Only what is really in
 * there. The texts in `license-texts/` are copies of the projects' own files, not to be edited; they belong to Rust
 * 1.101.0 and Zig 0.17.0, a new version of either may bring others.
 */
export interface FixedPart {
  name: string;
  /** SPDX expression. */
  license: string;
  /** Where its source is. */
  url: string;
  /** Files in `license-texts/`. */
  texts: string[];
}

export const FIXED_PARTS: FixedPart[] = [
  // Every Rust program carries the parts of it that it uses. With it come the functions the compiler calls, translated
  // from LLVM's (compiler-builtins), and tables from the Unicode Character Database.
  {
    name: 'Rust standard library',
    license: '(MIT OR Apache-2.0) AND MIT AND Apache-2.0 WITH LLVM-exception AND Unicode-3.0',
    url: 'https://github.com/rust-lang/rust',
    texts: ['rust-compiler-builtins.txt', 'rust-unicode.txt'],
  },
  // The C library: the binary is linked statically, so that it runs in an image without one.
  { name: 'musl', license: 'MIT', url: 'https://musl.libc.org', texts: ['musl.txt'] },
  // Rust's standard library walks the stack with it for a backtrace; linked statically like the C library.
  {
    name: 'LLVM libunwind',
    license: 'Apache-2.0 WITH LLVM-exception',
    url: 'https://github.com/llvm/llvm-project',
    texts: ['llvm-libunwind.txt'],
  },
  // Links the binary and puts its own versions of some functions of the C library and the compiler into it.
  { name: 'Zig runtime', license: 'MIT', url: 'https://codeberg.org/ziglang/zig', texts: ['zig.txt'] },
  // In the image only: the certificates of Alpine's package `ca-certificates`, by which the hub trusts other servers.
  {
    name: 'Mozilla CA certificates',
    license: 'MPL-2.0',
    url: 'https://gitlab.alpinelinux.org/alpine/ca-certificates',
    texts: ['mpl-2.0.txt'],
  },
];

/** Texts for crates beside those from their own license files, as files in `license-texts/`. */
export const CRATE_TEXTS: Record<string, string[]> = {
  // Code by others under the same license as ring's: their notices are only at the top of its source files.
  ring: ['ring.txt'],
};

/** Crates without a license file, and the crate from the same project that has it. */
export const LICENSED_BY: Record<string, string> = {
  // The binding is Microsoft's own, the license is in the crate with the C sources.
  mimalloc: 'libmimalloc-sys',
};
