<script lang="ts">
  import { ErrorView, Icon, Skeleton, isIconName, ui, type AppLogo } from '@roedy/ui';
  import IconPlanet from '@tabler/icons-svelte-runes/icons/planet';
  import { DEFAULT_ACCENT } from '@roedy/tokens';

  const name = 'ti-bug';
  const logo: AppLogo = {
    key: 'consumer',
    plate: { base: '#8fb8de', ink: '#0d2438' },
    mark: [
      { layer: 'back', d: 'M20 8h20v20H20z' },
      { layer: 'front', d: 'M8 20h20v20H8z' },
    ],
  };
</script>

<p data-accent={DEFAULT_ACCENT} data-dark={ui.dark}>
  <Icon name={isIconName(name) ? name : 'ti-x'} label="Bug" />
  <Icon name={IconPlanet} />
</p>
<Skeleton set="list" note="Loading" />
<ErrorView code="404" {logo} appName="Consumer" />
