/*
 * What the list of licenses (`licenses.ts`) would miss without a word by hand. The texts in `license-texts/` are copies
 * of the projects' own files, not to be edited; they belong to Rust 1.101.0 and Zig 0.17.0, a new version of either may
 * bring others.
 */

/** A part of an app's server, or of its image, that others wrote and no lockfile names, so that no tool finds it. */
export interface FixedPart {
  name: string;
  /** Empty in the list if it is not given. */
  version?: string;
  /** SPDX expression. */
  license: string;
  /** Where its source is. */
  url?: string;
  /** The files with its license texts: `new URL('./mit.txt', import.meta.url)`. */
  texts: URL[];
}

/** License texts by the name of the package they are for, as files: `new URL('./mit.txt', import.meta.url)`. */
export type LicenseTexts = Record<string, URL[]>;

const copied = (file: string) => new URL(`./license-texts/${file}`, import.meta.url);

/** The usual ones. Which of them an app has depends on how its server is built; the hub has all. */
export const SERVER_PARTS = {
  /**
   * Every Rust program carries the parts of it that it uses. With it come the functions the compiler calls, translated
   * from LLVM's (`library/compiler-builtins/LICENSE.txt` of Rust), and tables from the Unicode Character Database
   * (`LICENSES/Unicode-3.0.txt`).
   */
  rust: {
    name: 'Rust standard library',
    license: '(MIT OR Apache-2.0) AND MIT AND Apache-2.0 WITH LLVM-exception AND Unicode-3.0',
    url: 'https://github.com/rust-lang/rust',
    texts: [copied('rust-compiler-builtins.txt'), copied('rust-unicode.txt')],
  },
  /**
   * The C library of a binary that is linked statically for a `-musl` target, so that it runs in an image without one
   * (`lib/libc/musl/COPYRIGHT` of Zig).
   */
  musl: { name: 'musl', license: 'MIT', url: 'https://musl.libc.org', texts: [copied('musl.txt')] },
  /**
   * Rust's standard library walks the stack with it for a backtrace; linked statically like the C library
   * (`lib/libunwind/LICENSE.TXT` of Zig).
   */
  libunwind: {
    name: 'LLVM libunwind',
    license: 'Apache-2.0 WITH LLVM-exception',
    url: 'https://github.com/llvm/llvm-project',
    texts: [copied('llvm-libunwind.txt')],
  },
  /**
   * Zig, if it links the binary (cargo-zigbuild), puts its own versions of some functions of the C library and the
   * compiler into it (`LICENSE` of Zig).
   */
  zig: { name: 'Zig runtime', license: 'MIT', url: 'https://codeberg.org/ziglang/zig', texts: [copied('zig.txt')] },
  /** In the image only: the certificates of Alpine's package `ca-certificates`, by which the app trusts other servers. */
  caCertificates: {
    name: 'Mozilla CA certificates',
    license: 'MPL-2.0',
    url: 'https://gitlab.alpinelinux.org/alpine/ca-certificates',
    texts: [copied('mpl-2.0.txt')],
  },
} satisfies Record<string, FixedPart>;

/** Texts for crates beside those from their own license files. */
export const CRATE_TEXTS: LicenseTexts = {
  // Code by others under the same license as ring's: their notices are only at the top of its source files.
  ring: [copied('ring.txt')],
};

/** Crates without a license file, and the crate from the same project that has it. */
export const LICENSED_BY: Record<string, string> = {
  // The binding is Microsoft's own, the license is in the crate with the C sources.
  mimalloc: 'libmimalloc-sys',
};
