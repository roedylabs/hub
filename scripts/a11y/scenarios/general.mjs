// Settings › General: behaviour and developer mode.
export default ({ mock }) => [{ id: 'general', path: '/hub/account/general', opts: mock({ signedIn: true }) }];
