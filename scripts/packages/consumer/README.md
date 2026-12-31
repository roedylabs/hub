# Package consumer

A throwaway SvelteKit app that `scripts/packages.sh verify` copies outside the
workspace, installs with npm from the packed tarballs of `@roedy/tokens` and
`@roedy/ui` (as a Roedy app in its own repository would get them from npm),
then type checks with the published declarations, builds (which writes the list
of its licenses, with the plugin of `@roedy/ui/vite`), renders a component,
checks the contrasts of its own colour (`@roedy/ui/testing`), goes through a
small setup (`src/routes/setup`, which the README of `@roedy/ui` shows as its
example: change both together), also with the connection lost on the way, and
imports the plain modules in Node (`@roedy/tokens`, `@roedy/ui/swipe`). It is
not part of the pnpm workspace.
