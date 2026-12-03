// Settings › General: behaviour and developer mode.
export default ({ mock }) => [{ id: 'general', path: '/settings/general', opts: mock({ signedIn: true }) }];
