# BuildKit image for docker/setup-buildx-action (driver-opts) in ci.yml and
# release.yml: the builder that runs the Dockerfile and its built-in frontend.
# Never built; the file only exists so that Dependabot (docker,
# .github/dependabot.yml) keeps tag and digest up to date, and
# .github/actions/setup-buildx reads the FROM line. It must not be under
# .github/: GitHub rejected each of Dependabot's pull requests that changed it
# there ("invalid or unauthorized changes"). Taken over from Roedy Mail
# (../mail).
FROM moby/buildkit:v0.35.2@sha256:806a47f64ca083ba5729962932a9a5221cce2caf09948e20e671161835091f0c
