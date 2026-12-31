/** `licenses.json` as a build writes it, with one package of the web app and one of the server. */
export const LICENSES = {
  version: 1,
  packages: [
    { name: 'little-helper', version: '0.4.2', license: 'MIT', origin: 'web', texts: [0] },
    { name: 'net-core', version: '3.0.1', license: 'Apache-2.0', origin: 'server', texts: [1] },
  ],
  texts: ['MIT License …', 'Apache License 2.0 …'],
};
