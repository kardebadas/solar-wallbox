import { CATEGORIES } from './settings/categories.tsx';
import { Icon } from './ui.tsx';

export const MONITOR: [hash: string, name: string, icon: string][] = [
  ['#now', 'Now', 'M13 2 4 14h6l-1 8 9-12h-6z'],
  ['#forecast', 'Forecast', 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2'],
  ['#history', 'History', 'M4 20V12M10 20V4M16 20V9M22 20H2'],
  ['#simulation', 'Simulation', 'M7 4v16l13-8z'],
];
const SETTINGS_ICON = 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4v6M8 14v6';

function Item({ hash, name, icon, current, only }: {
  hash: string; name: string; icon: string; current: string; only?: 'wide-only' | 'narrow-only';
}) {
  // The Settings tab stands for every category page.
  const here = only === 'narrow-only' ? current.startsWith(hash) : current === hash;
  return (
    <a href={hash} className={only} aria-current={here ? 'page' : undefined}>
      <Icon path={icon} />
      {name}
    </a>
  );
}

/** Bottom tabs on a phone, a sidebar on a wide screen: the styles show what each needs. */
export function Nav({ current }: { current: string }) {
  return (
    <nav aria-label="Main">
      <p className="nav-group">Monitor</p>
      {MONITOR.map(([hash, name, icon]) => <Item key={hash} hash={hash} name={name} icon={icon} current={current} />)}
      <Item hash="#settings" name="Settings" icon={SETTINGS_ICON} current={current} only="narrow-only" />
      <p className="nav-group">Settings</p>
      {CATEGORIES.map(({ id, title, icon }) => (
        <Item key={id} hash={`#settings/${id}`} name={title} icon={icon} current={current} only="wide-only" />
      ))}
    </nav>
  );
}
