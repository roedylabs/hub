#!/usr/bin/env bash
# Releases in two steps; run via `just` (taken over from Roedy Mail, ../mail).
# The hub and the npm packages each have a version and releases of their own:
# a release of one leaves the files, tags and changelog of the other alone.
#
#   just release 0.2.0       Branch chore/release-0.2.0 from origin/main, version in
#                            package.json (the source), Cargo.toml and Cargo.lock,
#                            CHANGELOG.md (git-cliff), commit, push and PR. A
#                            maintainer merges.
#   just release-tag 0.2.0   After the merge: checks version and CHANGELOG on
#                            origin/main, sets the annotated tag v0.2.0 on the
#                            release commit and pushes it. That starts release.yml,
#                            which publishes the image, then the crates
#                            (scripts/packages.sh).
#
#   just release-packages 0.1.1       The same for @roedy/tokens and @roedy/ui: branch
#                                     chore/release-packages-0.1.1, version in
#                                     packages/*/package.json, packages/CHANGELOG.md.
#   just release-packages-tag 0.1.1   The tag packages-v0.1.1, which starts
#                                     release-packages.yml: it publishes both on npm.
#
# This way the release commit also goes through PR and CI; the pre-push hook
# keeps no exception. Versions stay 0.x for now; pre-releases such as
# 0.2.0-rc.1 appear without "latest". The files start with a version that was
# never released: the first release may take that very version or a pre-release
# of it, but nothing lower.
#
# ROEDY_COMMIT_TRAILERS (optional): lines appended to the commit message,
# e.g. Co-Authored-By.
set -euo pipefail

die() {
  echo "Error: $*" >&2
  exit 1
}

usage="usage: scripts/release.sh prepare|tag hub|packages <version>, e.g. prepare hub 0.2.0"
cmd=${1:-}
what=${2:-}
version=${3:-}
[[ $cmd == prepare || $cmd == tag ]] || die "$usage"
[[ $what == hub || $what == packages ]] || die "$usage"
[[ $version =~ ^0\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z]+(\.[0-9A-Za-z]+)*)?$ ]] ||
  die "version '$version' invalid – expected 0.x.y or 0.x.y-rc.1, without 'v'"

# What the two releases differ in; the steps below are the same for both.
# `files` are the files a release changes (Git pathspecs), `content` is where
# what it publishes comes from.
case $what in
hub)
  name="v$version"
  tag="v$version"
  branch="chore/release-$version"
  tag_recipe="release-tag"
  workflow="release.yml"
  changelog="CHANGELOG.md"
  cliff="cliff.toml"
  files=(package.json Cargo.toml Cargo.lock "$changelog")
  content="."
  versions="\`package.json\`, \`Cargo.toml\` and \`Cargo.lock\`"
  publishes="builds, checks and publishes \`ghcr.io/roedylabs/hub:$version\`, then \`roedy-hub-contract\` and \`roedy-jmap\` on crates.io"
  ;;
packages)
  name="packages v$version"
  tag="packages-v$version"
  branch="chore/release-packages-$version"
  tag_recipe="release-packages-tag"
  workflow="release-packages.yml"
  changelog="packages/CHANGELOG.md"
  cliff="cliff.packages.toml"
  files=('packages/*/package.json' "$changelog")
  content="packages"
  versions="\`packages/*/package.json\`"
  publishes="checks \`@roedy/tokens\` and \`@roedy/ui\` and publishes them on npm"
  ;;
esac
# Both changelogs skip "chore(release)" (cliff.toml, cliff.packages.toml).
title="chore(release): $name"

cd "$(git rev-parse --show-toplevel)"

# The files that carry the version at a commit, the source first: <commit>
version_files() {
  case $what in
  hub) printf '%s\n' package.json Cargo.toml ;;
  packages) git ls-tree -d --name-only "$1" packages/ | sed 's|$|/package.json|' ;;
  esac
}
# Version in the text of such a file (stdin), or the text with another version:
# <file name> [<version>]
version_in() {
  node -e '
    const [file, version] = process.argv.slice(1);
    const text = require("fs").readFileSync(0, "utf8");
    // The top level of package.json, [workspace.package] of Cargo.toml.
    const line = file.endsWith(".toml")
      ? /^(\[workspace\.package\]\n(?:(?!\[).*\n)*?version = ")(.*)(")$/m
      : /^( {2}"version": ")(.*)(",)$/m;
    const found = line.exec(text);
    if (!found) throw new Error("no version in " + file);
    process.stdout.write(version ? text.replace(line, (_, before, old, after) => before + version + after) : found[2]);
  ' "$@"
}
# Version in such a file at a commit: <commit> <file>
version_at() { git show "$1:$2" | version_in "$2"; }
# Exit code 0 if the changelog at a commit has a section for a version: <commit> <version>
# Without -q grep reads everything; otherwise `git show` aborts with SIGPIPE (pipefail).
has_section() {
  git show "$1:$changelog" 2>/dev/null | grep "^## \[${2//./\\.}\]" >/dev/null
}
# Exit code 0 if $1 is greater than $2 per SemVer 2.0 (0.2.0-rc.1 < 0.2.0).
semver_gt() {
  node -e '
    const [a, b] = process.argv.slice(1).map((v) => {
      const i = v.indexOf("-");
      return { core: (i < 0 ? v : v.slice(0, i)).split(".").map(Number), pre: i < 0 ? [] : v.slice(i + 1).split(".") };
    });
    const id = (x, y) => {
      const nx = /^\d+$/.test(x), ny = /^\d+$/.test(y);
      if (nx && ny) return Number(x) - Number(y);
      if (nx !== ny) return nx ? -1 : 1;
      return x < y ? -1 : x > y ? 1 : 0;
    };
    let c = 0;
    for (let k = 0; k < 3 && !c; k++) c = a.core[k] - b.core[k];
    if (!c && (!a.pre.length || !b.pre.length)) c = !a.pre.length - !b.pre.length;
    for (let k = 0; !c && k < Math.min(a.pre.length, b.pre.length); k++) c = id(a.pre[k], b.pre[k]);
    if (!c) c = a.pre.length - b.pre.length;
    process.exit(c > 0 ? 0 : 1);
  ' "$1" "$2"
}

# `prepare` opens the PR with the GitHub CLI after pushing the branch; check it
# first, so that a missing or signed-out gh does not leave a pushed branch
# without a PR.
if [[ $cmd == prepare ]]; then
  command -v gh >/dev/null || die "the GitHub CLI (gh) is required: https://cli.github.com"
  gh auth status >/dev/null 2>&1 || die "gh is not signed in: run 'gh auth login' first"
fi

if ! git diff --quiet || ! git diff --cached --quiet; then
  die "working tree has uncommitted changes"
fi
# The rollback of `prepare` removes the release files it may have created
# (`git reset --hard`); an untracked one from before would be lost with them.
untracked=$(git ls-files --others --exclude-standard -- "${files[@]}")
[[ -z $untracked ]] || die "untracked release files would be overwritten: $untracked – move them away first"
git fetch --quiet origin main --tags
! git rev-parse -q --verify "refs/tags/$tag" >/dev/null || die "tag $tag already exists"

case $cmd in
prepare)
  current=$(version_at origin/main "$(version_files origin/main | sed -n 1p)")
  if has_section origin/main "$current"; then
    [[ $current != "$version" ]] || die "origin/main already has version $version – continue with 'just $tag_recipe $version'"
    # Otherwise "latest" (default in deploy/compose.yml; the npm tag) would
    # move to an older version.
    semver_gt "$version" "$current" || die "version $version is not greater than $current on origin/main"
  else
    # Without a section in the changelog the version was never released: it is
    # the one the files start with.
    [[ ${version%%-*} == "$current" ]] || semver_gt "$version" "$current" ||
      die "version $version is lower than $current, which the files start with"
  fi
  original=$(git symbolic-ref --quiet --short HEAD || git rev-parse HEAD)
  # --no-track: the release branch needs no upstream configuration
  git switch --quiet --no-track -c "$branch" origin/main
  # If a step up to the commit fails, discard branch and changes.
  rollback() {
    local status=$?
    [[ $status -eq 0 ]] && return
    echo "Aborted – discarding $branch and switching back to $original" >&2
    git add -- "${files[@]}" 2>/dev/null || true
    git reset --quiet --hard
    git switch --quiet "$original"
    git branch --quiet -D "$branch"
    exit "$status"
  }
  trap rollback EXIT

  for file in $(version_files HEAD); do
    text=$(git show "HEAD:$file" | version_in "$file" "$version")
    printf '%s\n' "$text" >"$file"
  done
  if [[ $what == hub ]]; then
    # Only our own crates in the lockfile; offline if the registry cache suffices.
    cargo update --workspace --offline --quiet 2>/dev/null || cargo update --workspace --quiet
  fi

  notes=$(pnpm exec git-cliff --config "$cliff" --unreleased --tag "$tag" --strip all) ||
    die "git-cliff failed (did you run pnpm install?)"
  if [[ -f $changelog ]]; then
    # Prepend only the new section, so hand-edited earlier entries stay as they are.
    pnpm exec git-cliff --config "$cliff" --unreleased --tag "$tag" --prepend "$changelog" || die "git-cliff failed"
  else
    # First release: the whole file, with the header from the configuration.
    pnpm exec git-cliff --config "$cliff" --unreleased --tag "$tag" --output "$changelog" || die "git-cliff failed"
  fi
  # git-cliff appends blank lines; `git diff --check` (pre-commit) allows none.
  node -e '
    const fs = require("fs");
    const file = process.argv[1];
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").trimEnd() + "\n");
  ' "$changelog"

  git add -- "${files[@]}"
  plain=${versions//\`/}
  message="$title

Version $version in $plain,
$changelog with git-cliff. After the merge
\`just $tag_recipe $version\` sets the tag on main, which starts
$workflow."
  if [[ -n ${ROEDY_COMMIT_TRAILERS:-} ]]; then
    message+=$'\n\n'"$ROEDY_COMMIT_TRAILERS"
  fi
  git commit --quiet -m "$message"
  trap - EXIT
  git push --quiet origin "$branch"

  body="Release **$tag**: version in $versions, \`$changelog\` from the commits since the last tag (git-cliff).

After the merge: \`just $tag_recipe $version\` sets the tag on the release commit on \`main\`; \`$workflow\` $publishes.

## Changes

$notes"
  gh pr create --base main --head "$branch" --title "$title" --body "$body"
  ;;

tag)
  # The squash merge appends "(#<PR>)" to the title.
  release=$(git log origin/main -1 --format=%H --extended-regexp \
    --grep="^chore\(release\): ${name//./\\.}( \(#[0-9]+\))?$")
  [[ -n $release ]] || die "no commit '$title' on origin/main – merge the release PR first"
  for file in $(version_files "$release"); do
    found=$(version_at "$release" "$file")
    [[ $found == "$version" ]] || die "release commit ${release:0:7} has version $found in $file, not $version"
  done
  has_section "$release" "$version" || die "$changelog in release commit ${release:0:7} has no section $version"
  git tag -a "$tag" -m "$tag" "$release"
  # A tag that stayed here would stop the next try ("already exists").
  git push --quiet origin "refs/tags/$tag" || {
    git tag -d "$tag" >/dev/null
    die "could not push tag $tag; it was removed here again, so 'just $tag_recipe $version' can be repeated"
  }
  echo "Tag $tag pushed on ${release:0:7}; $workflow is running: gh run list --workflow $workflow"
  later=$(git rev-list --count "$release..origin/main" -- "$content")
  if [[ $later -gt 0 ]]; then
    echo "Note: $later newer commits on main do not belong to $tag but to the next release."
  fi
  ;;
esac
